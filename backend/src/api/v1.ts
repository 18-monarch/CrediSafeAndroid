import { Router } from 'express';
import { validate as isUuid } from 'uuid';
import { AuthError, createSession, refreshSession, revokeSession } from '../auth/authService.js';
import { authMiddleware, AuthRequest } from '../middleware/authMiddleware.js';
import * as tripService from '../services/tripService.js';
import * as telemetryService from '../services/telemetryService.js';
import db from '../db/knex.js';
import { getRoadContext } from '../services/roadContextService.js';
import { issueRoadLimitProof } from '../services/roadLimitProof.js';
import webPlatformRouter from './webPlatform.js';
import { buildAccountStatusPayload } from '../services/accountStatusService.js';
import { normalizeAndroidAppStatus } from '../services/androidAppStatus.js';

import { getLiveTrips, updateLiveTrip } from '../sync/liveStore.js';

const router = Router();
router.use('/web', webPlatformRouter);

// 1. Auth
router.post('/auth/session', async (req, res) => {
  try {
    const { deviceId, email, password, name } = req.body || {};
    if (!deviceId) return res.status(400).json({ error: { code: 'invalid_request', message: 'deviceId is required' } });
    const session = await createSession(deviceId as string, email as string, password as string, name as string);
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
router.get('/account/me', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const userId = req.userId!;
    const account = await db('users')
      .select('id', 'name', 'email', 'account_type', 'account_status', 'created_at')
      .where({ id: userId })
      .first();
    if (!account) {
      return res.status(404).json({
        error: { code: 'account_not_found', message: 'The signed-in CrediSafe account could not be found.' },
      });
    }

    const link = await db('web_account_links')
      .select('linked_at', 'imported_vehicle_count')
      .where({ android_user_id: userId, status: 'ACTIVE' })
      .first();

    res.set('Cache-Control', 'private, no-store');
    return res.json(buildAccountStatusPayload(account, link ?? null));
  } catch {
    return res.status(503).json({
      error: { code: 'account_status_unavailable', message: 'Account status is temporarily unavailable.' },
    });
  }
});

// Canonical Android vehicle registry. Clients retain a stable local UUID so
// retries and website imports converge on one server-side vehicle identity.
router.get('/vehicles', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const vehicles = await db('vehicles')
      .select('id', 'make', 'model', 'make_model', 'registration_number', 'vehicle_type', 'is_primary', 'verification_status')
      .where({ user_id: req.userId! })
      .orderBy('is_primary', 'desc')
      .orderBy('created_at', 'asc');
    res.set('Cache-Control', 'private, no-store');
    return res.json(vehicles.map((v: any) => ({
      id: v.id,
      make: v.make || v.make_model || '',
      model: v.model || '',
      makeModel: v.make_model || [v.make, v.model].filter(Boolean).join(' '),
      registrationNumber: v.registration_number || '',
      vehicleType: v.vehicle_type || 'other',
      isPrimary: v.is_primary === true,
      verificationStatus: v.verification_status || 'UNVERIFIED',
    })));
  } catch {
    return res.status(503).json({ error: { code: 'vehicles_unavailable', message: 'Vehicle details are temporarily unavailable.' } });
  }
});

router.post('/vehicles', authMiddleware, async (req: AuthRequest, res) => {
  const id = String(req.body?.id || '');
  const make = String(req.body?.make || '').trim().slice(0, 60);
  const model = String(req.body?.model || '').trim().slice(0, 60);
  const makeModel = String(req.body?.makeModel || [make, model].filter(Boolean).join(' ')).trim().slice(0, 120);
  const registrationNumber = String(req.body?.registrationNumber || '').trim().toUpperCase().slice(0, 20);
  const vehicleType = String(req.body?.vehicleType || 'other').toLowerCase();
  const isPrimary = req.body?.isPrimary === true;
  if (!isUuid(id) || makeModel.length < 2 || !['car', 'bike', 'scooter', 'other'].includes(vehicleType)) {
    return res.status(422).json({ error: { code: 'invalid_vehicle', message: 'Enter a valid vehicle ID, make/model and type.' } });
  }
  try {
    const existing = await db('vehicles').where({ id }).first();
    if (existing && existing.user_id !== req.userId!) {
      return res.status(409).json({ error: { code: 'vehicle_owner_conflict', message: 'This vehicle belongs to another account.' } });
    }
    const values: any = {
      make: make || makeModel,
      model,
      make_model: makeModel,
      vehicle_type: vehicleType,
      is_primary: isPrimary,
      source_platform: 'ANDROID',
      ...(registrationNumber ? { registration_number: registrationNumber } : {}),
    };
    if (existing) {
      await db('vehicles').where({ id, user_id: req.userId! }).update(values);
    } else {
      if (isPrimary) await db('vehicles').where({ user_id: req.userId! }).update({ is_primary: false });
      await db('vehicles').insert({ id, user_id: req.userId!, verification_status: 'UNVERIFIED', ...values });
    }
    const saved = await db('vehicles').where({ id, user_id: req.userId! }).first();
    res.set('Cache-Control', 'private, no-store');
    return res.status(existing ? 200 : 201).json({
      id: saved.id,
      make: saved.make || saved.make_model || '',
      model: saved.model || '',
      makeModel: saved.make_model || makeModel,
      registrationNumber: saved.registration_number || '',
      vehicleType: saved.vehicle_type || 'other',
      isPrimary: saved.is_primary === true,
      verificationStatus: saved.verification_status || 'UNVERIFIED',
    });
  } catch (err: any) {
    console.error('[vehicles] sync failed', { code: typeof err?.code === 'string' ? err.code : undefined });
    return res.status(503).json({ error: { code: 'vehicle_sync_unavailable', message: 'Vehicle details could not be synchronized. Please retry.' } });
  }
});

// 2. Trips
router.post('/trips', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const result = await tripService.createOrUpdateTrip(req.userId!, req.body);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: { code: 'server_error', message: err.message } });
  }
});

// Real-time fallback
router.post('/live/trips/:tripId/frames', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    if (!tripId) throw new Error('tripId is required');
    await updateLiveTrip(tripId, req.userId!, req.body);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'server_error', message: err.message } });
  }
});

router.post('/trips/:tripId/events', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    if (!tripId) throw new Error('tripId is required');
    await tripService.uploadEvents(tripId, req.userId!, req.body);
    res.json({ success: true, message: 'Events uploaded' });
  } catch (err: any) {
    res.status(500).json({ error: { code: 'server_error', message: err.message } });
  }
});

router.post('/trips/:tripId/telemetry', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    if (!tripId || req.body?.tripId !== tripId) {
      return res.status(400).json({ error: { code: 'trip_id_mismatch', message: 'Path and payload trip IDs must match.' } });
    }
    const result = await telemetryService.processTelemetry(req.userId!, req.body);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: { code: 'server_error', message: err.message } });
  }
});

router.post('/trips/:tripId/complete', authMiddleware, async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    if (!tripId) throw new Error('tripId is required');
    const result = await tripService.completeTrip(tripId, req.userId!);
    res.json(result);
  } catch (err: any) {
    const needsGpsSchemaUpgrade = String(err?.message || '').startsWith('GPS_FIX_TIMESTAMP_REQUIRED');
    res.status(needsGpsSchemaUpgrade ? 409 : 500).json({
      error: {
        code: needsGpsSchemaUpgrade ? 'gps_fix_timestamp_required' : 'server_error',
        message: needsGpsSchemaUpgrade
          ? 'Update CrediSafe Android to Beta 4.4 before synchronizing this journey.'
          : err.message,
      },
      ...(needsGpsSchemaUpgrade ? { minimumAppVersion: '2.7.0-beta.4.4' } : {}),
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
    const trips = await tripService.listTrips(req.userId!);
    res.json(trips);
  } catch (err: any) {
    res.status(500).json({ error: { code: 'server_error', message: err.message } });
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
