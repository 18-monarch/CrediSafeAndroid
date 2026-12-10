import { Router, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { validate as isUuid } from 'uuid';
import db from '../db/knex.js';
import { authMiddleware, type AuthRequest } from '../middleware/authMiddleware.js';
import { verifyWebBridgeSignature, verifyWebRequestSignature } from '../services/webBridgeSignature.js';

const router = Router();

// HMAC-only website access backed by the durable Neon account mapping.
// Only initial account linking uses an Android bearer token.
router.use(async (req: AuthRequest, res: Response, next) => {
  if (req.method === 'POST' && req.path === '/link') {
    return authMiddleware(req, res, next);
  }

  const subject = String(req.header('x-credisafe-web-subject') ?? '');
  const timestamp = String(req.header('x-credisafe-web-timestamp') ?? '');
  const nonce = String(req.header('x-credisafe-web-nonce') ?? '');
  const signature = String(req.header('x-credisafe-web-signature') ?? '');
  const secret = process.env.CREDISAFE_WEB_LINK_SECRET ?? '';
  const path = req.originalUrl.split('?')[0];
  const statusOnly = req.method === 'GET' && req.path === '/status';

  if (!isUuid(subject) || !isUuid(nonce) || !verifyWebRequestSignature({
    secret, subject, timestamp, nonce, method: req.method, path,
    body: req.body ?? {}, signature,
  })) {
    return fail(res, 401, 'invalid_web_request_proof', 'Website request proof is invalid or expired.');
  }

  try {
    const link = await db('web_account_links')
      .where({ supabase_user_id: subject, status: 'ACTIVE' })
      .first();
    if (!link && !statusOnly) {
      return fail(res, 409, 'website_account_not_linked', 'Connect your Android account once to enable verified website data.');
    }
    req.userId = link?.android_user_id;
    await db('web_link_nonces').insert({
      nonce,
      supabase_user_id: subject,
      android_user_id: link?.android_user_id ?? null,
      expires_at: new Date(Date.now() + 10 * 60 * 1000),
    });
    await db('web_link_nonces').where('expires_at', '<', new Date(Date.now() - 10 * 60 * 1000)).del();
    return next();
  } catch (error: any) {
    if (error?.code === '23505') return fail(res, 409, 'replayed_web_request', 'This website request has already been used.');
    console.error('[web/assertion] failed', { name: error instanceof Error ? error.name : typeof error });
    return fail(res, 503, 'web_assertion_unavailable', 'Website account authorization is temporarily unavailable.');
  }
});


function fail(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({ error: { code, message } });
}

function safeDbErrorMetadata(error: unknown): Record<string, string> {
  const source = typeof error === 'object' && error !== null
    ? error as Record<string, unknown>
    : {};
  const result: Record<string, string> = {};
  for (const key of [
    'name', 'code', 'severity', 'schema', 'table', 'column',
    'constraint', 'routine', 'position',
  ]) {
    const value = source[key];
    if (typeof value === 'string' || typeof value === 'number') {
      result[key] = String(value).slice(0, 120);
    }
  }
  return result;
}

async function readDbStep<T>(step: string, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    // Query-stage and driver metadata only. Never emit SQL values, account data,
    // request bodies, credentials, tokens, or raw driver messages.
    console.error('[web/me] database query failed', {
      step,
      ...safeDbErrorMetadata(error),
    });
    throw error;
  }
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const result = value.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max);
  return result.length ? result : null;
}

function normalizeVehicle(value: any) {
  if (!value || !isUuid(String(value.id ?? ''))) return null;
  const registrationNumber = cleanText(value.registrationNumber, 20)?.toUpperCase() ?? null;
  const makeModel = cleanText(value.makeModel, 80);
  const vehicleType = String(value.vehicleType ?? '').toLowerCase();
  if (!registrationNumber || registrationNumber.length < 4 || !/^[A-Z0-9 -]+$/.test(registrationNumber)) return null;
  if (!makeModel || makeModel.length < 2) return null;
  if (!['car', 'bike', 'scooter', 'other'].includes(vehicleType)) return null;
  return {
    externalVehicleId: String(value.id),
    registrationNumber,
    makeModel,
    vehicleType,
    isPrimary: value.isPrimary === true,
  };
}

router.get('/status', async (req: AuthRequest, res) => {
  const subject = String(req.header('x-credisafe-web-subject') ?? '');
  if (!isUuid(subject)) return fail(res, 401, 'invalid_website_subject', 'Website identity is invalid.');
  try {
    const link = await db('web_account_links')
      .select('linked_at', 'imported_vehicle_count')
      .where({ supabase_user_id: subject, status: 'ACTIVE' })
      .first();
    res.set('Cache-Control', 'private, no-store');
    return res.json({
      linked: Boolean(link),
      linkedAt: link?.linked_at ?? null,
      importedVehicleCount: Number(link?.imported_vehicle_count ?? 0),
    });
  } catch {
    return fail(res, 503, 'web_link_status_unavailable', 'Account connection status is temporarily unavailable.');
  }
});

router.delete('/link', async (req: AuthRequest, res) => {
  const subject = String(req.header('x-credisafe-web-subject') ?? '');
  if (!isUuid(subject)) return fail(res, 401, 'invalid_website_subject', 'Website identity is invalid.');
  try {
    const now = new Date();
    await db('web_account_links')
      .where({ supabase_user_id: subject, status: 'ACTIVE' })
      .update({ status: 'REVOKED', revoked_at: now, updated_at: now });
    res.set('Cache-Control', 'private, no-store');
    return res.json({ linked: false, revoked: true });
  } catch {
    return fail(res, 503, 'web_link_revoke_unavailable', 'The account connection could not be revoked right now.');
  }
});

async function requireLinkedAccount(userId: string, res: Response) {
  const link = await db('web_account_links')
    .select('supabase_user_id', 'linked_at', 'imported_vehicle_count')
    .where({ android_user_id: userId, status: 'ACTIVE' })
    .first();
  if (!link) {
    fail(res, 409, 'website_account_not_linked', 'Link this Android account to an authenticated website account first.');
    return null;
  }
  return link;
}

// A link may be created only by the website server after it has independently
// authenticated the Supabase user and the Android account owner.
router.post('/link', async (req: AuthRequest, res) => {
  const userId = req.userId!;
  const subject = String(req.header('x-credisafe-web-subject') ?? '');
  const timestamp = String(req.header('x-credisafe-web-timestamp') ?? '');
  const nonce = String(req.header('x-credisafe-web-nonce') ?? '');
  const signature = String(req.header('x-credisafe-web-signature') ?? '');
  const secret = process.env.CREDISAFE_WEB_LINK_SECRET ?? '';

  if (!isUuid(subject) || !isUuid(nonce) || !verifyWebBridgeSignature({
    secret, subject, timestamp, nonce, body: req.body, signature,
  })) {
    return fail(res, 401, 'invalid_web_link_proof', 'The website account-link proof is invalid or expired.');
  }

  const profile = req.body?.profile;
  const fullName = cleanText(profile?.fullName, 80);
  const city = cleanText(profile?.city, 80);
  const invalidName = profile?.fullName != null && String(profile.fullName).trim() !== '' && (!fullName || fullName.length < 2);
  const invalidCity = profile?.city != null && String(profile.city).trim() !== '' && (!city || city.length < 2);
  const rawVehicles = req.body?.vehicles;
  if (!profile || invalidName || invalidCity || !Array.isArray(rawVehicles) || rawVehicles.length > 20) {
    return fail(res, 422, 'invalid_import_payload', 'Profile fields or vehicle import data are invalid.');
  }

  const vehicles = rawVehicles.map(normalizeVehicle);
  if (vehicles.some(vehicle => vehicle === null)) {
    return fail(res, 422, 'invalid_vehicle_import', 'One or more vehicle records are invalid.');
  }

  try {
    const result = await db.transaction(async trx => {
      await trx('users').where({ id: userId }).forUpdate().first();

      await trx('web_link_nonces').insert({
        nonce,
        supabase_user_id: subject,
        android_user_id: userId,
        expires_at: new Date(Date.now() + 10 * 60 * 1000),
      });

      const current = await trx('web_account_links').where({ supabase_user_id: subject }).forUpdate().first();
      if (current?.status === 'ACTIVE' && current.android_user_id !== userId) {
        const error = new Error('This website account is already linked to a different Android account.');
        (error as any).status = 409;
        throw error;
      }

      const occupied = await trx('web_account_links')
        .where({ android_user_id: userId, status: 'ACTIVE' })
        .whereNot({ supabase_user_id: subject })
        .first();
      if (occupied) {
        const error = new Error('This Android account is already linked to another website account.');
        (error as any).status = 409;
        throw error;
      }

      const user = await trx('users').where({ id: userId }).first();
      if (!user) throw new Error('Android account was not found.');

      // Preserve a profile already maintained in Android. Import only fields
      // that are blank; never silently overwrite canonical profile details.
      await trx('users').where({ id: userId }).update({
        name: trx.raw("COALESCE(NULLIF(BTRIM(name), ''), ?)", [fullName]),
        city: trx.raw("COALESCE(NULLIF(BTRIM(city), ''), ?)", [city]),
        updated_at: new Date(),
      });

      const existingPrimaryVehicle = await trx('vehicles')
        .where({ user_id: userId, is_primary: true })
        .first();

      for (const vehicle of vehicles as NonNullable<(typeof vehicles)[number]>[]) {
        const existingVehicle = await trx('vehicles').where({
          user_id: userId,
          external_vehicle_id: vehicle.externalVehicleId,
        }).first();

        const vehicleValues = {
          registration_number: vehicle.registrationNumber,
          make_model: vehicle.makeModel,
          vehicle_type: vehicle.vehicleType,
          is_primary: vehicle.isPrimary && (
            !existingPrimaryVehicle ||
            existingPrimaryVehicle.external_vehicle_id === vehicle.externalVehicleId
          ),
          // User-entered website details are never represented as official verification.
          verification_status: 'UNVERIFIED',
          source_platform: 'WEBSITE_IMPORT',
        };
        if (existingVehicle) {
          await trx('vehicles').where({ id: existingVehicle.id, user_id: userId }).update(vehicleValues);
        } else {
          await trx('vehicles').insert({
            id: randomUUID(),
            user_id: userId,
            external_vehicle_id: vehicle.externalVehicleId,
            ...vehicleValues,
          });
        }
      }

      const linkValues = {
        android_user_id: userId,
        status: 'ACTIVE',
        linked_at: current?.status === 'ACTIVE' ? current.linked_at : new Date(),
        revoked_at: null,
        imported_profile_at: new Date(),
        imported_vehicle_count: vehicles.length,
        last_import_at: new Date(),
        source: 'WEBSITE_ACCOUNT_LINK',
        updated_at: new Date(),
      };
      if (current) {
        await trx('web_account_links').where({ supabase_user_id: subject }).update(linkValues);
      } else {
        await trx('web_account_links').insert({ supabase_user_id: subject, ...linkValues });
      }

      return {
        linked: true,
        importedVehicleCount: vehicles.length,
        linkedAt: linkValues.linked_at,
      };
    });

    res.set('Cache-Control', 'private, no-store');
    return res.json(result);
  } catch (error: any) {
    if (error?.code === '23505') {
      return fail(res, 409, 'account_link_conflict', 'This account or link request has already been used. Refresh and try again.');
    }
    if (error?.status === 409) return fail(res, 409, 'account_link_conflict', error.message);
    console.error('[web/link] failed', {
      name: error instanceof Error ? error.name : typeof error,
      code: typeof error?.code === 'string' ? error.code : undefined,
    });
    return fail(res, 503, 'account_link_unavailable', 'Account linking is temporarily unavailable.');
  }
});

router.get('/me', async (req: AuthRequest, res) => {
  const userId = req.userId!;
  try {
    const link = await readDbStep('account_link', () => requireLinkedAccount(userId, res));
    if (!link) return;

    const [user, appStatus, vehicles, tripRows, xpRows, rewardRows, totals] = await Promise.all([
      readDbStep('account_profile', () =>
        db('users').select('id', 'name', 'city', 'total_xp', 'total_points', 'current_level')
          .where({ id: userId }).first(),
      ),
      readDbStep('android_app_status', () =>
        db('android_app_status').where({ user_id: userId }).first(),
      ),
      readDbStep('vehicles', () =>
        db('vehicles').select(
          'id', 'registration_number', 'make_model', 'make', 'model', 'vehicle_type', 'is_primary',
          'verification_status', 'created_at',
        ).where({ user_id: userId }).orderBy('is_primary', 'desc').orderBy('created_at', 'desc'),
      ),
      readDbStep('validated_trips', () =>
        db('trips as t')
          .leftJoin('trip_metrics as tm', 'tm.trip_id', 't.id')
          .leftJoin('telemetry_assets as ta', 'ta.trip_id', 't.id')
          .select(
            't.id', 't.vehicle_id', 't.started_at', 't.ended_at', 't.distance_m', 't.duration_ms',
            't.safety_score', 't.engine_version', 't.mobility_mode',
            db.raw(`COALESCE((
              SELECT SUM(COALESCE(xl.delta_xp, xl.points))
              FROM xp_ledger AS xl
              WHERE xl.user_id = t.user_id AND xl.trip_id = t.id
            ), 0) AS xp`),
            db.raw(`COALESCE((
              SELECT SUM(rl.points)
              FROM reward_ledger AS rl
              WHERE rl.user_id = t.user_id AND rl.trip_id = t.id
            ), 0) AS reward_points`),
            'tm.avg_speed_kmh', 'tm.max_speed_kmh', 'tm.gps_quality',
            'ta.sample_count',
          )
          .where({ 't.user_id': userId, 't.status': 'VALIDATED' })
          .orderBy('t.ended_at', 'desc')
          .limit(100),
      ),
      readDbStep('xp_ledger', () =>
        db('xp_ledger').select('delta_xp', 'reason_code', 'ruleset_version', 'created_at')
          .where({ user_id: userId, source_type: 'TRIP' })
          .whereNotNull('delta_xp').orderBy('created_at', 'desc').limit(30),
      ),
      readDbStep('reward_ledger', () =>
        db('reward_ledger').select('points', 'activity_type', 'created_at')
          .where({ user_id: userId }).orderBy('created_at', 'desc').limit(30),
      ),
      readDbStep('verified_trip_totals', () =>
        db('trips').where({ user_id: userId, status: 'VALIDATED' })
          .sum({ distance_m: 'distance_m' }).count({ verified_trip_count: '*' }).first(),
      ),
    ]);

    if (!user) return fail(res, 404, 'account_not_found', 'Linked Android account was not found.');

    res.set('Cache-Control', 'private, no-store');
    return res.json({
      account: { id: user.id, name: user.name, city: user.city ?? '' },
      vehicles: vehicles.map(v => ({
        id: v.id,
        registrationNumber: v.registration_number ?? '',
        makeModel: v.make_model ?? [v.make, v.model].filter(Boolean).join(' '),
        vehicleType: v.vehicle_type ?? 'other',
        isPrimary: Boolean(v.is_primary),
        verificationStatus: v.verification_status === 'VERIFIED' ? 'verified' : 'pending',
        createdAt: v.created_at,
      })),
      verifiedProgress: {
        totalXp: Number(user.total_xp ?? 0),
        rewardPoints: Number(user.total_points ?? 0),
        currentLevel: Number(user.current_level ?? 1),
        verifiedTripCount: Number(totals?.verified_trip_count ?? 0),
        verifiedDistanceKm: Number(totals?.distance_m ?? 0) / 1000,
      },
      trips: tripRows.map(t => ({
        id: t.id,
        mode: 'gps',
        vehicleId: t.vehicle_id ?? null,
        status: 'VERIFIED',
        verificationStatus: 'verified',
        pointCount: Number(t.sample_count ?? 0),
        startedAt: t.started_at,
        endedAt: t.ended_at,
        distanceKm: Number(t.distance_m ?? 0) / 1000,
        durationSeconds: Number(t.duration_ms ?? 0) / 1000,
        averageSpeedKmh: Number(t.avg_speed_kmh ?? 0),
        maximumSpeedKmh: Number(t.max_speed_kmh ?? 0),
        gpsQuality: Number(t.gps_quality ?? 0),
        safetyScore: Number(t.safety_score ?? 0),
        xpEarned: Number(t.xp ?? 0),
        rewardPointsEarned: Number(t.reward_points ?? 0),
        rulesetVersion: t.engine_version ?? 'UNKNOWN',
        mobilityMode: t.mobility_mode ?? 'UNKNOWN',
      })),
      xpLedger: xpRows,
      rewardLedger: rewardRows,
      accountLink: { status: 'ACTIVE', linkedAt: link.linked_at },
      androidApp: appStatus ? {
        platform: 'ANDROID',
        versionName: appStatus.app_version,
        versionCode: Number(appStatus.version_code),
        distributionChannel: appStatus.distribution_channel,
        lastSeenAt: appStatus.last_seen_at,
      } : null,
      checkedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[web/me] failed', safeDbErrorMetadata(error));
    return fail(res, 503, 'account_data_unavailable', 'Verified account data is temporarily unavailable.');
  }
});

router.patch('/profile', async (req: AuthRequest, res) => {
  const userId = req.userId!;
  try {
    const link = await requireLinkedAccount(userId, res);
    if (!link) return;
    const fullName = cleanText(req.body?.fullName, 80);
    const city = cleanText(req.body?.city, 80);
    if (!fullName || fullName.length < 2 || !city || city.length < 2) {
      return fail(res, 422, 'invalid_profile', 'Enter a valid name and city.');
    }
    await db('users').where({ id: userId }).update({ name: fullName, city, updated_at: new Date() });
    res.set('Cache-Control', 'private, no-store');
    return res.json({ id: userId, fullName, city });
  } catch {
    return fail(res, 503, 'profile_update_unavailable', 'Profile update is temporarily unavailable.');
  }
});

router.post('/vehicles', async (req: AuthRequest, res) => {
  const userId = req.userId!;
  try {
    const link = await requireLinkedAccount(userId, res);
    if (!link) return;
    const vehicle = normalizeVehicle({
      id: randomUUID(),
      registrationNumber: req.body?.registrationNumber,
      makeModel: req.body?.makeModel,
      vehicleType: req.body?.vehicleType,
      isPrimary: req.body?.isPrimary,
    });
    if (!vehicle) return fail(res, 422, 'invalid_vehicle', 'Enter valid vehicle details.');
    const id = randomUUID();
    await db.transaction(async trx => {
      if (vehicle.isPrimary) await trx('vehicles').where({ user_id: userId }).update({ is_primary: false });
      await trx('vehicles').insert({
        id,
        user_id: userId,
        registration_number: vehicle.registrationNumber,
        make_model: vehicle.makeModel,
        vehicle_type: vehicle.vehicleType,
        is_primary: vehicle.isPrimary,
        verification_status: 'UNVERIFIED',
        source_platform: 'WEBSITE',
      });
    });
    res.set('Cache-Control', 'private, no-store');
    return res.status(201).json({
      id,
      registrationNumber: vehicle.registrationNumber,
      makeModel: vehicle.makeModel,
      vehicleType: vehicle.vehicleType,
      isPrimary: vehicle.isPrimary,
      verificationStatus: 'pending',
      createdAt: new Date().toISOString(),
    });
  } catch {
    return fail(res, 503, 'vehicle_create_unavailable', 'Vehicle details could not be saved. Please retry.');
  }
});

export default router;
