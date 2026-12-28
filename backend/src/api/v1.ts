import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { validate as isUuid } from 'uuid';
import { AuthError, createSession, refreshSession, revokeSession } from '../auth/authService.js';
import { authMiddleware, AuthRequest } from '../middleware/authMiddleware.js';
import * as tripService from '../services/tripService.js';
import * as telemetryService from '../services/telemetryService.js';
import * as telemetryChunkService from '../services/telemetryChunkService.js';
import db from '../db/knex.js';
import { getRoadContext } from '../services/roadContextService.js';
import { issueRoadLimitProof } from '../services/roadLimitProof.js';
import webPlatformRouter from './webPlatform.js';
import { buildAccountStatusPayload } from '../services/accountStatusService.js';
import { normalizeAndroidAppStatus } from '../services/androidAppStatus.js';
import { deleteAccount, AccountDeletionError } from '../services/accountDeletionService.js';
import { TripPlatformConflictError } from '../services/tripPlatformGuard.js';

import { getLiveTrips, updateLiveTrip } from '../sync/liveStore.js';
import { LiveTripAccessError } from '../services/tripPlatformGuard.js';

const router = Router();
router.use('/web', webPlatformRouter);

// 1. Auth
router.post('/auth/session', async (req, res) => {
  try {
    const { deviceId, email, password, name, platform } = req.body || {};
    if (!deviceId) return res.status(400).json({ error: { code: 'invalid_request', message: 'deviceId is required' } });
    const session = await createSession(deviceId as string, email as string, password as string, name as string, platform);
    res.json(session);
  } catch (err: any) {
    if (err instanceof AuthError) {
      // Safe observability: log only a fixed error code and HTTP status.
      // Never log request body, email, password, access/refresh tokens or device ID.
      console.info('[auth/session] rejected', {
        status: err.status,
        code: err.code,
      });
      return res.status(err.status).json({ error: { code: err.code, message: err.message } });
    }

    // Diagnostic metadata only. Never log request bodies, passwords, email
    // addresses, access tokens, or refresh tokens.
    console.error('[auth/session] unexpected failure', {
      name: err instanceof Error ? err.name : typeof err,
      code: typeof err?.code === 'string' ? err.code : undefined,
      constraint: typeof err?.constraint === 'string' ? err.constraint : undefined,
      table: typeof err?.table === 'string' ? err.table : undefined,
    });
    return res.status(503).json({
      error: { code: 'session_unavailable', message: 'Authentication is temporarily unavailable. Please try again shortly.' }
    });
  }
});

// 1b. Renewable sessions: tokens rotate and are bound to their device.
router.post('/auth/refresh', async (req, res) => {
  try {
    const { deviceId, refreshToken } = req.body || {};
    res.json(await refreshSession(deviceId, refreshToken));
  } catch (err: any) {
    if (err instanceof AuthError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message } });
    }
    res.status(503).json({ error: { code: 'session_unavailable', message: 'Please try again later.' } });
  }
});

router.post('/auth/logout', async (req, res) => {
  try {
    const { deviceId, refreshToken } = req.body || {};
    await revokeSession(deviceId, refreshToken);
    res.json({ success: true });
  } catch {
    res.status(503).json({ error: { code: 'session_unavailable', message: 'Please try again later.' } });
  }
});

// 1c. Versioned, allow-listed remote configuration for signed-in app clients.
// Only published values from the Operations Center are returned; no secrets are stored here.
router.get('/config', authMiddleware, async (_req: AuthRequest, res) => {
  try {
    const rows = await db('admin_config')
      .select('config_key', 'config_value', 'version', 'updated_at')
      .orderBy('config_key');
    const config = Object.fromEntries(rows.map(row => [row.config_key, row.config_value]));
    const version = rows.reduce((max, row) => Math.max(max, Number(row.version) || 0), 0);
    res.set('Cache-Control', 'private, no-store');
    res.json({
      version,
      fetchedAt: new Date().toISOString(),
      config,
    });
  } catch {
    res.status(503).json({
      error: { code: 'remote_config_unavailable', message: 'Configuration is temporarily unavailable.' },
    });
  }
});

// Record the installed Android build when the authenticated app checks its account status.
router.post('/account/app-status', authMiddleware, async (req: AuthRequest, res) => {
  if (req.platform !== 'ANDROID') {
    return res.status(403).json({
      error: { code: 'platform_not_supported', message: 'This app-status endpoint is reserved for Android clients.' },
    });
  }
  const appStatus = normalizeAndroidAppStatus(req.body);
  if (!appStatus) {
    return res.status(422).json({
      error: { code: 'invalid_app_status', message: 'A valid Android app version, version code and distribution channel are required.' },
    });
  }

  try {
    const lastSeenAt = new Date();
    await db('android_app_status')
      .insert({
        user_id: req.userId!,
        app_version: appStatus.appVersion,
        version_code: appStatus.versionCode,
        distribution_channel: appStatus.distributionChannel,
        last_seen_at: lastSeenAt,
      })
      .onConflict('user_id')
      .merge({
        app_version: appStatus.appVersion,
        version_code: appStatus.versionCode,
        distribution_channel: appStatus.distributionChannel,
        last_seen_at: lastSeenAt,
      });

    res.set('Cache-Control', 'private, no-store');
    return res.json({
      recorded: true,
      platform: 'ANDROID',
      ...appStatus,
      lastSeenAt: lastSeenAt.toISOString(),
    });
  } catch {
    return res.status(503).json({
      error: { code: 'app_status_unavailable', message: 'Android app status could not be synchronized right now.' },
    });
  }
});

// Read-only identity and explicit website-link status for the authenticated Android account.
// The user ID is always taken from the verified bearer token, never from query/body input.
// Explicit self-service account deletion. Account ownership is derived only
// from the authenticated bearer; the request body cannot select another user.
router.post('/account/delete', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const result = await deleteAccount(
      req.userId!,
      req.body?.confirmation,
      req.body?.password,
    );
    res.set('Cache-Control', 'no-store');
    return res.json(result);
  } catch (error: any) {
    if (error instanceof AccountDeletionError) {
      return res.status(error.status).json({
        error: { code: error.code, message: error.message },
      });
    }
    const requestId = randomUUID();
    console.error('[account/delete] failed', {
      requestId,
      name: error instanceof Error ? error.name : typeof error,
      code: typeof error?.code === 'string' ? error.code : undefined,
      constraint: typeof error?.constraint === 'string' ? error.constraint : undefined,
      table: typeof error?.table === 'string' ? error.table : undefined,
    });
    return res.status(503).json({
      error: {
        code: 'account_deletion_unavailable',
        message: 'Account deletion could not be completed. No account data was intentionally removed; retry later or contact support.',
      },
      requestId,
    });
  }
});

router.get('/account/me', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const userId = req.userId!;
    const account = await db('users')
      .select(
        'id', 'name', 'email', 'account_type', 'account_status', 'created_at',
        'total_xp', 'total_points', 'current_level',
      )
      .where({ id: userId })
      .first();
    if (!account) {
      return res.status(404).json({
        error: { code: 'account_not_found', message: 'The signed-in CrediSafe account could not be found.' },
      });
    }

    const [link, verifiedCount] = await Promise.all([
      db('web_account_links')
        .select('linked_at', 'imported_vehicle_count')
        .where({ android_user_id: userId, status: 'ACTIVE' })
        .first(),
      db('trips')
        .where({ user_id: userId, status: 'VALIDATED' })
        .count({ count: '*' })
        .first(),
    ]);

    res.set('Cache-Control', 'private, no-store');
    return res.json(buildAccountStatusPayload({
      ...account,
      verified_trip_count: verifiedCount?.count ?? 0,
    }, link ?? null));
  } catch {
    return res.status(503).json({
      error: { code: 'account_status_unavailable', message: 'Account status is temporarily unavailable.' },
    });
  }
});

// Canonical shared vehicle registry. Android and the linked website both read
// these records; verification remains server-owned and user-entered data is UNVERIFIED.
function vehicleResponse(row: any) {
  const makeModel = String(row.make_model ?? '').trim();
  const modelParts = makeModel.split(/\s+/).filter(Boolean);
  const make = String(row.make ?? '').trim() || modelParts.shift() || 'Vehicle';
  const model = String(row.model ?? '').trim() || (!row.make && modelParts.length ? modelParts.join(' ') : makeModel && makeModel !== make ? makeModel : '');
  return {
    id: String(row.id),
    make,
    model,
    makeModel: makeModel || [make, model].filter(Boolean).join(' '),
    registrationNumber: row.registration_number ?? '',
    vehicleType: row.vehicle_type ?? 'other',
    isPrimary: Boolean(row.is_primary),
    verificationStatus: String(row.verification_status ?? 'UNVERIFIED').toUpperCase() === 'VERIFIED' ? 'verified' : 'pending',
    sourcePlatform: row.source_platform ?? 'ANDROID',
    createdAt: row.created_at,
  };
}

router.get('/vehicles', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const rows = await db('vehicles')
      .where({ user_id: req.userId! })
      .orderBy('is_primary', 'desc')
      .orderBy('created_at', 'asc');
    res.set('Cache-Control', 'private, no-store');
    return res.json(rows.map(vehicleResponse));
  } catch (error) {
    console.error('[vehicles/list] failed', {
      name: error instanceof Error ? error.name : typeof error,
      code: typeof (error as any)?.code === 'string' ? (error as any).code : undefined,
    });
    return res.status(503).json({ error: { code: 'vehicles_unavailable', message: 'Vehicle details are temporarily unavailable.' } });
  }
});

router.post('/vehicles', authMiddleware, async (req: AuthRequest, res) => {
  const id = String(req.body?.id ?? '');
  const make = typeof req.body?.make === 'string' ? req.body.make.trim().slice(0, 80) : '';
  const model = typeof req.body?.model === 'string' ? req.body.model.trim().slice(0, 80) : '';
  const registrationNumber = typeof req.body?.registrationNumber === 'string'
    ? req.body.registrationNumber.trim().toUpperCase().slice(0, 20)
    : '';
  const vehicleType = String(req.body?.vehicleType ?? 'other').toLowerCase();
  const isPrimary = req.body?.isPrimary === true;
  if (!isUuid(id) || make.length < 2 || model.length < 1 ||
      (registrationNumber && (registrationNumber.length < 4 || !/^[A-Z0-9 -]+$/.test(registrationNumber))) ||
      !['car', 'bike', 'scooter', 'other'].includes(vehicleType)) {
    return res.status(422).json({ error: { code: 'invalid_vehicle', message: 'Enter a valid vehicle ID, make, model, registration and type.' } });
  }

  try {
    let created = false;
    await db.transaction(async trx => {
      const existing = await trx('vehicles').where({ id }).forUpdate().first();
      if (existing && existing.user_id !== req.userId) {
        const error = new Error('Vehicle ID belongs to another account.');
        (error as any).status = 409;
        (error as any).code = 'vehicle_ownership_conflict';
        throw error;
      }
      if (isPrimary) await trx('vehicles').where({ user_id: req.userId }).whereNot({ id }).update({ is_primary: false });
      const values = {
        make,
        model,
        make_model: [make, model].filter(Boolean).join(' ').slice(0, 160),
        registration_number: registrationNumber || null,
        vehicle_type: vehicleType,
        is_primary: isPrimary,
      };
      if (existing) {
        await trx('vehicles').where({ id, user_id: req.userId }).update(values);
      } else {
        created = true;
        await trx('vehicles').insert({
          id,
          user_id: req.userId!,
          ...values,
          verification_status: 'UNVERIFIED',
          source_platform: req.platform ?? 'ANDROID',
        });
      }
    });
    const saved = await db('vehicles').where({ id, user_id: req.userId! }).first();
    if (!saved) throw new Error('Vehicle write did not persist.');
    res.set('Cache-Control', 'private, no-store');
    return res.status(created ? 201 : 200).json(vehicleResponse(saved));
  } catch (error: any) {
    if (error?.status === 409) {
      return res.status(409).json({ error: { code: error.code ?? 'vehicle_conflict', message: error.message } });
    }
    console.error('[vehicles/upsert] failed', {
      name: error instanceof Error ? error.name : typeof error,
      code: typeof error?.code === 'string' ? error.code : undefined,
      constraint: typeof error?.constraint === 'string' ? error.constraint : undefined,
    });
    return res.status(503).json({ error: { code: 'vehicle_save_unavailable', message: 'Vehicle details could not be saved right now.' } });
  }
});

// 2. Trips
router.post('/trips', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const result = await tripService.createOrUpdateTrip(
      req.userId!,
      req.body,
      req.platform ?? 'ANDROID',
    );
    res.json(result);
  } catch (err: any) {
    const status = Number.isInteger(err?.status) ? err.status : 500;
    return res.status(status).json({
      error: {
        code: status === 409 ? 'trip_platform_conflict' : 'server_error',
        message: status === 409 ? 'This journey belongs to a different authenticated platform.' : err.message,
      },
    });
  }
});

// Real-time fallback
router.post('/live/trips/:tripId/frames', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    if (!tripId) throw new Error('tripId is required');
    await updateLiveTrip(tripId, req.userId!, req.body, req.platform ?? 'ANDROID');
    res.json({ success: true });
  } catch (err: any) {
    if (err instanceof LiveTripAccessError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message } });
    }
    res.status(500).json({ error: { code: 'server_error', message: err.message } });
  }
});

router.post('/trips/:tripId/events', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    if (!tripId) throw new Error('tripId is required');
    await tripService.uploadEvents(tripId, req.userId!, req.body, req.platform ?? 'ANDROID');
    res.json({ success: true, message: 'Events uploaded' });
  } catch (err: any) {
    const status = Number.isInteger(err?.status) ? err.status : 500;
    return res.status(status).json({ error: { code: status === 409 ? 'trip_platform_conflict' : 'server_error', message: err.message } });
  }
});

router.post('/trips/:tripId/telemetry', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    if (!tripId || req.body?.tripId !== tripId) {
      return res.status(400).json({ error: { code: 'trip_id_mismatch', message: 'Path and payload trip IDs must match.' } });
    }
    const result = await telemetryService.processTelemetry(req.userId!, req.body, req.platform ?? 'ANDROID');
    res.json(result);
  } catch (err: any) {
    const status = Number.isInteger(err?.status) ? err.status : 500;
    return res.status(status).json({ error: { code: status === 409 ? 'trip_platform_conflict' : 'server_error', message: err.message } });
  }
});

router.post('/trips/:tripId/telemetry/chunks', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    if (!tripId || req.body?.tripId !== tripId) {
      return res.status(400).json({ error: { code: 'trip_id_mismatch', message: 'Path and payload trip IDs must match.' } });
    }
    const result = await telemetryChunkService.processTelemetryChunk(req.userId!, req.body, req.platform ?? 'ANDROID');
    return res.status(200).json(result);
  } catch (err: any) {
    if (err instanceof TripPlatformConflictError) {
      return res.status(409).json({ error: { code: err.code, message: err.message } });
    }
    if (err instanceof telemetryChunkService.TelemetryChunkError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message } });
    }
    const requestId = randomUUID();
    console.error('[trips/telemetry/chunk] failed', {
      requestId,
      name: err instanceof Error ? err.name : typeof err,
      code: typeof err?.code === 'string' ? err.code : undefined,
      table: typeof err?.table === 'string' ? err.table : undefined,
      constraint: typeof err?.constraint === 'string' ? err.constraint : undefined,
    });
    return res.status(503).json({
      error: { code: 'telemetry_chunk_unavailable', message: 'Journey evidence could not be saved right now. Retry sync; uploaded chunks are safe to resend.' },
      requestId,
    });
  }
});

router.post('/trips/:tripId/complete', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    if (!tripId) throw new Error('tripId is required');
    const result = await tripService.completeTrip(tripId, req.userId!, req.platform ?? 'ANDROID');
    res.json(result);
  } catch (err: any) {
    const needsGpsSchemaUpgrade = String(err?.message || '').startsWith('GPS_FIX_TIMESTAMP_REQUIRED');
    const requestId = randomUUID();
    const source = typeof err === 'object' && err !== null ? err as Record<string, unknown> : {};
    const safe: Record<string, string> = {};
    for (const key of ['name', 'code', 'severity', 'schema', 'table', 'column', 'constraint', 'routine']) {
      const value = source[key];
      if (typeof value === 'string' || typeof value === 'number') safe[key] = String(value).slice(0, 120);
    }
    console.error('[trips/complete] finalization failed', {
      requestId,
      stage: typeof source.tripFinalizationStage === 'string' ? source.tripFinalizationStage : 'unknown',
      ...safe,
    });
    const status = needsGpsSchemaUpgrade ? 409 : Number.isInteger(err?.status) ? err.status : 500;
    return res.status(status).json({
      error: {
        code: needsGpsSchemaUpgrade ? 'gps_fix_timestamp_required' : status === 409 ? 'trip_platform_conflict' : 'trip_finalization_failed',
        message: needsGpsSchemaUpgrade
          ? 'This older journey is missing required GPS-fix timestamps. Keep the record and record a new journey on the current app.'
          : status === 409 ? err.message : 'The server could not save this journey verification result. The local journey is safe; retry sync after the service recovers.',
      },
      ...(needsGpsSchemaUpgrade ? { minimumAppVersion: '2.7.0-beta.4.4' } : {}),
      requestId,
    });
  }
});

router.post('/trips/:tripId/reverify', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    if (!tripId) return res.status(400).json({ error: { code: 'invalid_trip_id', message: 'tripId is required.' } });
    const result = await tripService.reverifyRejectedTrip(tripId, req.userId!, req.platform ?? 'ANDROID');
    return res.json(result);
  } catch (error: any) {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    if (status >= 500) {
      console.error('[trips/reverify] failed', {
        name: error instanceof Error ? error.name : typeof error,
        code: typeof error?.code === 'string' ? error.code : undefined,
        table: typeof error?.table === 'string' ? error.table : undefined,
        constraint: typeof error?.constraint === 'string' ? error.constraint : undefined,
      });
    }
    return res.status(status).json({
      error: {
        code: status === 409 ? 'trip_reverification_conflict' : status === 404 ? 'trip_not_found' : 'trip_reverification_failed',
        message: status >= 500 ? 'The journey could not be rechecked right now. No reward ledger was changed.' : error.message,
      },
    });
  }
});

router.get('/trips/:tripId', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    if (!tripId) throw new Error('tripId is required');
    const trip = await tripService.getTripDetails(tripId, req.userId!);
    if (!trip) return res.status(404).json({ error: { code: 'not_found', message: 'Trip not found' } });
    res.json(trip);
  } catch (err: any) {
    res.status(500).json({ error: { code: 'server_error', message: err.message } });
  }
});

router.get('/trips', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const requestedLimit = Number(req.query.limit);
    const requestedOffset = Number(req.query.offset);
    const limit = Number.isFinite(requestedLimit)
      ? Math.max(1, Math.min(100, Math.trunc(requestedLimit)))
      : 100;
    const offset = Number.isFinite(requestedOffset)
      ? Math.max(0, Math.trunc(requestedOffset))
      : 0;
    const trips = await tripService.listTrips(req.userId!, limit, offset);
    res.set('Cache-Control', 'private, no-store');
    return res.json(trips);
  } catch (err: any) {
    return res.status(500).json({ error: { code: 'server_error', message: err.message } });
  }
});


// Server-side OSM/Valhalla road context. No map-provider secret enters the APK.
router.post('/road/context', authMiddleware, async (req: AuthRequest, res) => {
  const latitude = Number(req.body?.latitude);
  const longitude = Number(req.body?.longitude);
  const previousLatitude = req.body?.previousLatitude == null ? undefined : Number(req.body.previousLatitude);
  const previousLongitude = req.body?.previousLongitude == null ? undefined : Number(req.body.previousLongitude);
  const accuracyM = req.body?.accuracyM == null ? undefined : Number(req.body.accuracyM);

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return res.status(400).json({
      error: { code: 'invalid_location', message: 'Valid latitude and longitude are required' }
    });
  }

  try {
    const context = await getRoadContext({
      latitude,
      longitude,
      previousLatitude: typeof previousLatitude === 'number' && Number.isFinite(previousLatitude) ? previousLatitude : undefined,
      previousLongitude: typeof previousLongitude === 'number' && Number.isFinite(previousLongitude) ? previousLongitude : undefined,
      accuracyM: typeof accuracyM === 'number' && Number.isFinite(accuracyM) ? accuracyM : undefined,
    });
    // Tie speed-limit evidence to the authenticated user and exact matched
    // road. The Android app carries this proof with speeding events so the
    // scoring engine never uses the *last road's* limit for an earlier event.
    const proof = context.speedLimitTrusted && context.speedLimitKmh != null &&
      context.placeId && req.userId
      ? issueRoadLimitProof({
          u: req.userId,
          w: context.placeId,
          l: context.speedLimitKmh,
          t: Date.now(),
        })
      : null;
    if (context.speedLimitTrusted && !proof) {
      return res.json({
        ...context, speedLimitTrusted: false, source: 'VALHALLA_OSM',
        roadProof: null,
      });
    }
    res.json({ ...context, roadProof: proof });
  } catch {
    res.status(502).json({
      error: { code: 'road_context_unavailable', message: 'Road context is temporarily unavailable' }
    });
  }
});

router.post('/sync/ack', authMiddleware, async (req: AuthRequest, res) => {
  res.json({ success: true });
});

// 3. Live Dashboard (Internal/Partner)
router.get('/live/dashboard', authMiddleware, async (req: AuthRequest, res) => {
  try {
    // Never expose other drivers' real-time locations to a standard account.
    const trips = getLiveTrips().filter(trip => trip.userId === req.userId);
    res.json(trips);
  } catch (err: any) {
    res.status(500).json({ error: { code: 'server_error', message: err.message } });
  }
});

export default router;
