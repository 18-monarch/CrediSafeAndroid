import db from '../db/knex.js';
import { endLiveTrip } from '../sync/liveStore.js';
import { assertTripPlatformMatchesSession, type TripSourcePlatform } from './tripPlatformGuard.js';
import { validate as isUuid } from 'uuid';
import {
  XP_RULESET_V2,
  calculateLevelFromTotalXp,
  evaluateXpDecision,
} from './xpEngineService.js';
import { SAFETY_RULESET_V2, GPS_METRICS_RULESET_V2, decodeTelemetryV2, corroborateSafetyV2, deriveAuthoritativeTripMetricsV1, blockingGpsIntegrityFlags } from './safetyRulesV2.js';

export interface CreateTripRequest {
  tripId: string;
  userId?: string;
  vehicleId?: string | null;
  startedAt: number;
  endedAt?: number | null;
  distanceM: number;
  durationMs: number;
  avgSpeedKmh?: number;
  maxSpeedKmh?: number;
  gpsQuality?: number;
  sensorQuality?: number;
  safetyScore?: number | null;
  telemetryQuality: number;
  antiGamingFlags?: string[];
  engineVersion?: string | null;
  tripClassification?: string;
  eligibilityReason?: string | null;
  roadZoneType?: string;
  roadName?: string | null;
  roadPlaceId?: string | null;
  roadSpeedLimitKmh?: number | null;
  roadContextConfidence?: number;
  roadContextSource?: string;
  zoneProfileJson?: string | null;
  mobilityMode?: string;
  mobilityConfidence?: number;
  mobilityReason?: string | null;
  roadMatchRatio?: number;
}

function safeNumber(value: any, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function currentTripRulesetVersion(): string {
  return SAFETY_RULESET_V2 + '|' + GPS_METRICS_RULESET_V2 + '|' + XP_RULESET_V2.version;
}

function clamp(value: any, min: number, max: number): number {
  return Math.max(min, Math.min(max, safeNumber(value)));
}

function oneOf(value: any, allowed: readonly string[], fallback: string): string {
  const normalized = String(value || '').toUpperCase();
  return allowed.includes(normalized) ? normalized : fallback;
}


export async function createOrUpdateTrip(
  userId: string,
  data: CreateTripRequest,
  sourcePlatform: 'ANDROID' | 'IOS' = 'ANDROID',
) {
  if (!isUuid(data.tripId)) throw new Error('A valid tripId is required');
  if (!Number.isFinite(data.startedAt) || data.startedAt <= 0) throw new Error('startedAt is invalid');
  if (data.endedAt != null && (!Number.isFinite(data.endedAt) || data.endedAt < data.startedAt)) {
    throw new Error('endedAt is invalid');
  }

  const existing = await db('trips').where({ id: data.tripId }).first();
  if (existing && existing.user_id !== userId) {
    throw new Error('Unauthorized: Trip ownership mismatch');
  }
  if (existing) assertTripPlatformMatchesSession(existing.source_platform, sourcePlatform);
  if (existing?.status === 'VALIDATED' || existing?.status === 'REJECTED') {
    return { success: true, message: 'Trip already finalized' };
  }

  let verifiedVehicleId: string | null = null;
  if (data.vehicleId) {
    const vehicle = await db('vehicles').where({ id: data.vehicleId, user_id: userId }).first();
    verifiedVehicleId = vehicle?.id || null;
  }

  const tripData: any = {
    id: data.tripId,
    user_id: userId,
    source_platform: sourcePlatform,
    vehicle_id: verifiedVehicleId,
    started_at: new Date(data.startedAt).toISOString(),
    ended_at: data.endedAt ? new Date(data.endedAt).toISOString() : null,
    distance_m: clamp(data.distanceM, 0, 2_000_000),
    duration_ms: Math.trunc(clamp(data.durationMs, 0, 7 * 24 * 60 * 60 * 1000)),
    safety_score: data.safetyScore ?? null,
    telemetry_quality: clamp(data.telemetryQuality, 0, 1),
    engine_version: XP_RULESET_V2.version,
    trip_classification: oneOf(data.tripClassification, ['ELIGIBLE', 'NOISE', 'INVALID', 'SUSPICIOUS'], 'SUSPICIOUS'),
    eligibility_reason: data.eligibilityReason?.slice(0, 500) || null,
    anti_gaming_flags_json: JSON.stringify((data.antiGamingFlags || []).slice(0, 100).map(flag => String(flag).slice(0, 120))),
    road_zone_type: oneOf(data.roadZoneType, ['URBAN', 'RESIDENTIAL', 'ARTERIAL', 'HIGHWAY', 'EXPRESSWAY', 'SERVICE_ROAD', 'UNKNOWN'], 'UNKNOWN'),
    road_name: data.roadName?.slice(0, 200) || null,
    road_place_id: data.roadPlaceId?.slice(0, 100) || null,
    road_speed_limit_kmh: data.roadSpeedLimitKmh == null ? null : clamp(data.roadSpeedLimitKmh, 5, 160),
    road_context_confidence: clamp(data.roadContextConfidence, 0, 1),
    road_context_source: oneOf(data.roadContextSource, ['VALHALLA_OSM_SPEED_LIMIT', 'VALHALLA_OSM', 'NONE'], 'NONE'),
    zone_profile_json: data.zoneProfileJson && data.zoneProfileJson.length <= 4096 ? data.zoneProfileJson : '{}',
    mobility_mode: oneOf(data.mobilityMode, ['UNKNOWN', 'DRIVING', 'ROAD_VEHICLE', 'WALKING', 'RUNNING', 'BICYCLE', 'STILL', 'POSSIBLE_RAIL_TRANSIT'], 'UNKNOWN'),
    mobility_confidence: Math.max(0, Math.min(100, Math.trunc(safeNumber(data.mobilityConfidence)))),
    mobility_reason: data.mobilityReason || null,
    road_match_ratio: clamp(data.roadMatchRatio, 0, 1),
    status: 'COMPLETED',
  };

  await db.transaction(async trx => {
    if (existing) {
      await trx('trips').where({ id: data.tripId }).update(tripData);
    } else {
      await trx('trips').insert(tripData);
    }

    await trx('trip_metrics')
      .insert({
        trip_id: data.tripId,
        avg_speed_kmh: safeNumber(data.avgSpeedKmh),
        max_speed_kmh: safeNumber(data.maxSpeedKmh),
        gps_quality: safeNumber(data.gpsQuality),
        sensor_quality: safeNumber(data.sensorQuality),
      })
      .onConflict('trip_id')
      .merge();
  });

  return { success: true, message: existing ? 'Trip updated' : 'Trip created' };
}

export async function uploadEvents(
  tripId: string,
  userId: string,
  events: any[],
  sourcePlatform: TripSourcePlatform = 'ANDROID',
) {
  if (!Array.isArray(events) || events.length > 5000) throw new Error('Invalid event batch');
  const trip = await db('trips').where({ id: tripId, user_id: userId }).first();
  if (!trip) throw new Error('Trip not found or unauthorized');
  assertTripPlatformMatchesSession(trip.source_platform, sourcePlatform);

  const allowedTypes = ['OVERSPEED_MINOR', 'OVERSPEED_MAJOR', 'HARSH_BRAKING', 'HARSH_ACCELERATION', 'AGGRESSIVE_CORNERING', 'GPS_ANOMALY', 'TELEMETRY_ANOMALY'];
  const allowedSeverity = ['LOW', 'MEDIUM', 'HIGH'];
  const rows = events.map(e => {
    const timestamp = Number(e.timestampMs);
    const eventType = String(e.type || '').toUpperCase();
    const severity = String(e.severity || '').toUpperCase();
    if (!Number.isFinite(timestamp) || timestamp <= 0) throw new Error('Invalid event timestamp');
    if (!allowedTypes.includes(eventType)) throw new Error('Invalid event type');
    if (!allowedSeverity.includes(severity)) throw new Error('Invalid event severity');
    return {
      trip_id: tripId,
      timestamp_ms: Math.trunc(timestamp),
      event_type: eventType,
      severity,
      confidence: clamp(e.confidence, 0, 1),
      speed_kmh: clamp(e.speedKmh, 0, 400),
      long_acc: clamp(e.longitudinalAccel ?? e.long_acc, -30, 30),
      lat_acc: clamp(e.lateralAccel ?? e.lat_acc, -30, 30),
      detail: e.detail ? String(e.detail).slice(0, 500) : null,
    };
  });

  if (rows.length > 0) {
    await db('driving_events')
      .insert(rows)
      .onConflict(['trip_id', 'timestamp_ms', 'event_type'])
      .merge();
  }
}

export async function completeTrip(
  tripId: string,
  userId: string,
  sourcePlatform: TripSourcePlatform = 'ANDROID',
) {
  let finalizationStage = 'lock_trip';
  let result: any;
  try {
    result = await db.transaction(async trx => {
    const trip = await trx('trips')
      .where({ id: tripId, user_id: userId })
      .forUpdate()
      .first();

    if (!trip) throw new Error('Trip not found or unauthorized');
    assertTripPlatformMatchesSession(trip.source_platform, sourcePlatform);

    // Server-side kill switch: iOS evidence remains non-reward-bearing until an
    // independently calibrated iOS verification ruleset is deployed and enabled.
    // This guard protects production even if a client-side beta flag is changed.
    if (sourcePlatform === 'IOS') {
      return {
        success: true,
        status: 'SERVER_PENDING',
        tripId,
        rulesetVersion: 'IOS_VALIDATION_DISABLED',
        authoritativeXp: 0,
        authoritativePoints: 0,
        authoritativeSafetyScore: null,
        authoritativeDistanceM: null,
        authoritativeDurationMs: null,
        eligible: false,
        eligibilityReason: 'iOS evidence was received. Server-side iOS validation and rewards are not enabled until physical-device calibration and release acceptance are complete.',
        breakdown: [],
        alreadyFinalized: false,
      };
    }

    finalizationStage = 'lock_user';
    const user = await trx('users')
      .where({ id: userId })
      .forUpdate()
      .first();

    if (!user) throw new Error('User not found');

    const userTotalXp = safeNumber(user.total_xp);
    const userLevelInfo = calculateLevelFromTotalXp(userTotalXp);

    if (trip.status === 'VALIDATED' || trip.status === 'REJECTED') {
      const existingLedger = await trx('xp_ledger')
        .where({ user_id: userId, source_type: 'TRIP', source_id: tripId })
        .first();

      let breakdown: any[] = [];
      if (existingLedger?.decision_metadata) {
        try {
          const meta = typeof existingLedger.decision_metadata === 'string'
            ? JSON.parse(existingLedger.decision_metadata)
            : existingLedger.decision_metadata;
          breakdown = meta.breakdown || [];
        } catch {
          breakdown = [];
        }
      }

      return {
        success: true,
        status: trip.status === 'VALIDATED' ? 'CONFIRMED' : 'INELIGIBLE',
        tripId,
        rulesetVersion: trip.engine_version || XP_RULESET_V2.version,
        authoritativeXp: safeNumber(trip.xp),
        authoritativePoints: safeNumber(trip.reward_points),
        authoritativeSafetyScore: safeNumber(trip.safety_score),
        authoritativeDistanceM: safeNumber(trip.distance_m),
        authoritativeDurationMs: safeNumber(trip.duration_ms),
        engineVersion: trip.engine_version || XP_RULESET_V2.version,
        eligible: trip.status === 'VALIDATED',
        eligibilityReason: trip.eligibility_reason || null,
        breakdown,
        alreadyFinalized: true,

        // Progression details
        totalXp: userTotalXp,
        currentLevel: userLevelInfo.currentLevel,
        currentLevelStartingXp: userLevelInfo.currentLevelStartingXp,
        nextLevelRequiredXp: userLevelInfo.nextLevelRequiredXp,
        xpEarnedInCurrentLevel: userLevelInfo.xpEarnedInCurrentLevel,
        xpRemaining: userLevelInfo.xpRemaining,
        progressPercent: userLevelInfo.progressPercent,
      };
    }

    finalizationStage = 'load_evidence';
    const metrics = await trx('trip_metrics').where({ trip_id: tripId }).first();
    const events = await trx('driving_events').where({ trip_id: tripId });
    // No confirmed XP without a verified, persisted, chronological telemetry upload.
    // A missing upload fails safely and is retriable; never finalize a journey as
    // rejected just because mobile data was temporarily offline.
    const telemetryAsset = await trx('telemetry_assets').where({ trip_id: tripId }).first();
    finalizationStage = 'decode_telemetry';
    const evidenceSamples = decodeTelemetryV2(telemetryAsset || {});
    finalizationStage = 'derive_gps_metrics';
    const gpsMetrics = deriveAuthoritativeTripMetricsV1(trip, evidenceSamples);
    finalizationStage = 'corroborate_safety';
    const verifiedSafety = corroborateSafetyV2(trip, events, evidenceSamples);
    // No motion/orientation evidence must never be mistaken for flawless
    // driving simply because no harsh-motion events were detected.
    const insufficientEvidence =
      verifiedSafety.gpsQuality < 0.45 ||
      verifiedSafety.telemetryQuality < 0.60 ||
      verifiedSafety.motionCoverage < 0.60;
    const blockingGpsFlags = blockingGpsIntegrityFlags(gpsMetrics.integrityFlags);
    const gpsIntegrityFailed = blockingGpsFlags.length > 0;
    const evidenceReasons: string[] = [];
    if (insufficientEvidence) {
      evidenceReasons.push(
        'Insufficient evidence coverage ' +
        '(GPS ' + Math.round(verifiedSafety.gpsQuality * 100) + '%' +
        ', motion/orientation ' + Math.round(verifiedSafety.motionCoverage * 100) + '%' +
        ', telemetry ' + Math.round(verifiedSafety.telemetryQuality * 100) + '%).'
      );
    }
    if (gpsIntegrityFailed) {
      evidenceReasons.push('GPS integrity checks failed (' + blockingGpsFlags.join(', ') + ').');
    }
    const baseFlags = (() => {
      try {
        const parsed = JSON.parse(trip.anti_gaming_flags_json || '[]');
        return Array.isArray(parsed) ? parsed.map(String) : [];
      } catch {
        return [];
      }
    })();
    const checkedTrip = {
      ...trip,
      distance_m: gpsMetrics.distanceM,
      duration_ms: gpsMetrics.durationMs,
      started_at: gpsMetrics.startedAtMs ? new Date(gpsMetrics.startedAtMs).toISOString() : trip.started_at,
      ended_at: gpsMetrics.endedAtMs ? new Date(gpsMetrics.endedAtMs).toISOString() : trip.ended_at,
      telemetry_quality: verifiedSafety.telemetryQuality,
      anti_gaming_flags_json: JSON.stringify([
        ...baseFlags,
        ...gpsMetrics.integrityFlags.map(flag => 'server_gps_integrity:' + flag),
      ]),
      trip_classification: (insufficientEvidence || gpsIntegrityFailed) ? 'SUSPICIOUS' : trip.trip_classification,
      eligibility_reason: evidenceReasons.length > 0
        ? evidenceReasons.join(' ')
        : trip.eligibility_reason,
    };
    const checkedMetrics = {
      ...(metrics || {}),
      avg_speed_kmh: gpsMetrics.avgSpeedKmh,
      max_speed_kmh: gpsMetrics.maxSpeedKmh,
      gps_quality: gpsMetrics.gpsQuality,
      sensor_quality: verifiedSafety.motionCoverage,
    };
    const safetyRulesetVersion = currentTripRulesetVersion();
    const awardAt = new Date();

    // Every eligible, server-validated journey earns its full per-trip XP.
    // Global daily/weekly issuance caps are intentionally not applied: upload
    // timing must never change the XP earned for a completed journey.
    const decision = evaluateXpDecision(
      checkedTrip,
      checkedMetrics,
      events,
      verifiedSafety.score,
    );
    decision.rulesetVersion = safetyRulesetVersion;
    decision.reasonCodes.push('TELEMETRY_EVIDENCE_V2');
    decision.breakdown.push({
      code: 'safety_evidence_v2',
      points: 0,
      reason: `v2 telemetry corroboration: ${verifiedSafety.confirmedEvents} confirmed, ${verifiedSafety.uncorroboratedEvents} uncertain event(s), ${verifiedSafety.evidenceSampleCount} samples. The score is evidence-based, not client-supplied.`,
    });

    const isEligible = decision.eligible && decision.confirmedXp > 0;
    const finalStatus = isEligible ? 'VALIDATED' : 'REJECTED';

    finalizationStage = 'persist_trip_decision';
    await trx('trips').where({ id: tripId }).update({
      started_at: checkedTrip.started_at,
      ended_at: checkedTrip.ended_at,
      distance_m: gpsMetrics.distanceM,
      duration_ms: gpsMetrics.durationMs,
      status: finalStatus,
      xp: decision.confirmedXp,
      reward_points: decision.rewardPoints,
      safety_score: decision.serverSafetyScore,
      telemetry_quality: checkedTrip.telemetry_quality,
      trip_classification: checkedTrip.trip_classification,
      anti_gaming_flags_json: checkedTrip.anti_gaming_flags_json,
      eligibility_reason: decision.reason || checkedTrip.eligibility_reason || null,
      engine_version: safetyRulesetVersion,
    });

    finalizationStage = 'persist_trip_metrics';
    await trx('trip_metrics').where({ trip_id: tripId }).update({
      avg_speed_kmh: gpsMetrics.avgSpeedKmh,
      max_speed_kmh: gpsMetrics.maxSpeedKmh,
      gps_quality: gpsMetrics.gpsQuality,
      sensor_quality: verifiedSafety.motionCoverage,
    });

    let newTotalXp = userTotalXp;
    let newTotalPoints = safeNumber(user.total_points);

    if (isEligible) {
      const metadataJson = JSON.stringify({ ...decision, verifiedSafety });

      // Ignore unique-key conflicts only. Any other insertion error must abort
      // the transaction so XP, reward points and the immutable ledgers stay aligned.
      finalizationStage = 'write_xp_ledger';
      const xpRows = await trx('xp_ledger')
        .insert({
          user_id: userId,
          trip_id: tripId,
          source_type: 'TRIP',
          source_id: tripId,
          delta_xp: decision.confirmedXp,
          reason_code: decision.reasonCodes.join(','),
          ruleset_version: safetyRulesetVersion,
          decision_metadata: metadataJson,
          category: 'CONFIRMED_TRIP',
          points: decision.confirmedXp,
          reason: decision.reason,
          engine_version: safetyRulesetVersion,
          created_at: awardAt,
        })
        .onConflict()
        .ignore()
        .returning('id');

      if (xpRows.length !== 1) {
        throw new Error('An XP ledger record already exists for this unfinished trip; reconciliation is required.');
      }

      finalizationStage = 'write_reward_ledger';
      const rewardRows = await trx('reward_ledger')
        .insert({
          user_id: userId,
          trip_id: tripId,
          points: decision.rewardPoints,
          activity_type: 'trip_reward',
          created_at: awardAt,
        })
        .onConflict(['trip_id', 'activity_type'])
        .ignore()
        .returning('id');

      if (rewardRows.length !== 1) {
        throw new Error('A reward ledger record already exists for this unfinished trip; reconciliation is required.');
      }

      newTotalXp = userTotalXp + decision.confirmedXp;
      newTotalPoints = newTotalPoints + decision.rewardPoints;
    }

    const newLevelInfo = calculateLevelFromTotalXp(newTotalXp);

    finalizationStage = 'update_user_totals';
    await trx('users').where({ id: userId }).update({
      total_xp: newTotalXp,
      total_points: newTotalPoints,
      current_level: newLevelInfo.currentLevel,
      updated_at: new Date(),
    });

    finalizationStage = 'write_sync_audit';
    await trx('sync_audit').insert({
      trip_id: tripId,
      sync_status: isEligible ? 'SYNCED' : 'REJECTED',
      attempt_count: 1,
      last_error: decision.reason || null,
      synced_at: new Date(),
    });

    return {
      success: true,
      status: decision.status,
      tripId,
      rulesetVersion: safetyRulesetVersion,
      authoritativeXp: decision.confirmedXp,
      authoritativePoints: decision.rewardPoints,
      authoritativeSafetyScore: decision.serverSafetyScore,
      authoritativeDistanceM: gpsMetrics.distanceM,
      authoritativeDurationMs: gpsMetrics.durationMs,
      engineVersion: safetyRulesetVersion,
      eligible: decision.eligible,
      eligibilityReason: decision.reason || null,
      reasonCodes: decision.reasonCodes,
      breakdown: decision.breakdown,
      alreadyFinalized: false,

      // User Progression
      totalXp: newTotalXp,
      currentLevel: newLevelInfo.currentLevel,
      currentLevelStartingXp: newLevelInfo.currentLevelStartingXp,
      nextLevelRequiredXp: newLevelInfo.nextLevelRequiredXp,
      xpEarnedInCurrentLevel: newLevelInfo.xpEarnedInCurrentLevel,
      xpRemaining: newLevelInfo.xpRemaining,
      progressPercent: newLevelInfo.progressPercent,
    };
    });
  } catch (error) {
    if (error && typeof error === 'object') {
      (error as Record<string, unknown>).tripFinalizationStage = finalizationStage;
    }
    throw error;
  }

  endLiveTrip(tripId);
  return result;
}

export async function reverifyRejectedTrip(
  tripId: string,
  userId: string,
  sourcePlatform: TripSourcePlatform = 'ANDROID',
) {
  // Lock and inspect the trip before changing state. Only an older, unawarded
  // rejection may be re-evaluated under the updated GPS ruleset.
  await db.transaction(async trx => {
    const trip = await trx('trips')
      .where({ id: tripId, user_id: userId })
      .forUpdate()
      .first();
    if (!trip) throw Object.assign(new Error('Journey not found or unauthorized.'), { status: 404 });
    assertTripPlatformMatchesSession(trip.source_platform, sourcePlatform);
    if (sourcePlatform === 'IOS') {
      throw Object.assign(
        new Error('iOS journeys cannot be reverified until the iOS validation ruleset is enabled.'),
        { status: 409 },
      );
    }

    if (trip.status === 'VALIDATED') return;
    if (trip.status === 'REJECTED') {
      const alreadyCurrent = String(trip.engine_version || '').includes(GPS_METRICS_RULESET_V2);
      if (alreadyCurrent) return;

      const xpLedger = await trx('xp_ledger').where({ trip_id: tripId }).first();
      const rewardLedger = await trx('reward_ledger').where({ trip_id: tripId }).first();
      if (xpLedger || rewardLedger || safeNumber(trip.xp) > 0 || safeNumber(trip.reward_points) > 0) {
        throw Object.assign(
          new Error('This journey already has ledger entries and cannot be reprocessed.'),
          { status: 409 }
        );
      }

      await trx('trips').where({ id: tripId, user_id: userId }).update({
        status: 'COMPLETED',
        xp: null,
        reward_points: null,
        eligibility_reason: null,
      });
      return;
    }

    if (trip.status !== 'COMPLETED') {
      throw Object.assign(new Error('Only completed or previously rejected journeys can be rechecked.'), { status: 409 });
    }
  });

  return completeTrip(tripId, userId, sourcePlatform);
}


const LEGACY_REWARD_RECONCILIATION_RULESET = 'XP_REWARD_POLICY_V2';

/**
 * Re-awards journeys that were already server-validated but had XP/points
 * reduced by the retired daily/weekly XP caps. This is lazy, per-account and
 * idempotent so existing Beta 4.10 installs receive the correction through
 * their normal GET /trips sync, without an APK update.
 *
 * Lock order matches completeTrip: trip rows first, then the user row.
 * Original ledger rows stay untouched; compensating rows preserve the audit trail.
 */
async function reconcileLegacyCappedRewards(userId: string): Promise<void> {
  await db.transaction(async trx => {
    const candidates = await trx('trips as t')
      .join('xp_ledger as original', 'original.trip_id', 't.id')
      .select('t.*', 'original.decision_metadata as original_decision_metadata')
      .where('t.user_id', userId)
      .where('original.user_id', userId)
      .where('original.source_type', 'TRIP')
      .where('t.status', 'VALIDATED')
      .andWhere(query => query
        .where('original.reason_code', 'like', '%DAILY_CAP_APPLIED%')
        .orWhere('original.reason_code', 'like', '%WEEKLY_CAP_APPLIED%'))
      .whereNotExists(function () {
        this.select(trx.raw('1'))
          .from('xp_ledger as reconciliation')
          .whereRaw('reconciliation.user_id = t.user_id')
          .whereRaw('reconciliation.source_id = t.id')
          .where({
            'reconciliation.source_type': 'TRIP_RECONCILIATION',
            'reconciliation.ruleset_version': LEGACY_REWARD_RECONCILIATION_RULESET,
          });
      })
      .orderBy('t.ended_at', 'asc')
      .orderBy('t.id', 'asc')
      .forUpdate('t');

    if (candidates.length === 0) return;

    const user = await trx('users').where({ id: userId }).forUpdate().first();
    if (!user) return;

    let addedXp = 0;
    let addedPoints = 0;

    for (const trip of candidates) {
      const existingReconciliation = await trx('xp_ledger')
        .where({
          user_id: userId,
          source_type: 'TRIP_RECONCILIATION',
          source_id: trip.id,
          ruleset_version: LEGACY_REWARD_RECONCILIATION_RULESET,
        })
        .first();
      if (existingReconciliation) continue;

      let originalDecision: any = trip.original_decision_metadata;
      if (typeof originalDecision === 'string') {
        try { originalDecision = JSON.parse(originalDecision); } catch { originalDecision = null; }
      }
      const originalReasonCodes = Array.isArray(originalDecision?.reasonCodes)
        ? originalDecision.reasonCodes.map(String)
        : [];
      const wasEligible = originalDecision?.eligible === true;
      const wasCapped = originalReasonCodes.some((code: string) =>
        code === 'DAILY_CAP_APPLIED' || code === 'WEEKLY_CAP_APPLIED'
      );
      if (!wasEligible || !wasCapped) continue;

      const [metrics, events] = await Promise.all([
        trx('trip_metrics').where({ trip_id: trip.id }).first(),
        trx('driving_events').where({ trip_id: trip.id }),
      ]);

      // Re-evaluate only the stored server-finalized snapshot. This does not
      // trust client estimates and does not reopen rejected or suspicious trips.
      const decision = evaluateXpDecision(
        trip,
        metrics || {},
        events,
        safeNumber(trip.safety_score),
      );
      if (!decision.eligible || decision.confirmedXp <= 0) continue;

      const previousXp = safeNumber(trip.xp);
      const previousPoints = safeNumber(trip.reward_points);
      const correctedXp = Math.max(previousXp, decision.confirmedXp);
      const correctedPoints = Math.max(previousPoints, decision.rewardPoints);
      const xpDelta = correctedXp - previousXp;
      const pointsDelta = correctedPoints - previousPoints;

      const insertedXp = await trx('xp_ledger')
        .insert({
          user_id: userId,
          trip_id: trip.id,
          category: 'TRIP_REWARD_RECONCILIATION',
          points: xpDelta,
          reason: 'Restored the verified journey award after removal of global XP caps.',
          engine_version: LEGACY_REWARD_RECONCILIATION_RULESET,
          created_at: new Date(),
          delta_xp: xpDelta,
          reason_code: 'LEGACY_CAP_RECONCILIATION',
          source_type: 'TRIP_RECONCILIATION',
          source_id: trip.id,
          ruleset_version: LEGACY_REWARD_RECONCILIATION_RULESET,
          decision_metadata: JSON.stringify({
            ...decision,
            reconciliation: {
              fromRuleset: 'XP_RULESET_V1',
              toRuleset: XP_RULESET_V2.version,
              originalReasonCodes,
              restoredXp: xpDelta,
              restoredRewardPoints: pointsDelta,
            },
          }),
        })
        .onConflict()
        .ignore()
        .returning('id');

      if (insertedXp.length !== 1) continue;

      if (pointsDelta > 0) {
        const insertedReward = await trx('reward_ledger')
          .insert({
            user_id: userId,
            trip_id: trip.id,
            points: pointsDelta,
            activity_type: 'trip_reward_reconciliation',
            created_at: new Date(),
          })
          .onConflict(['trip_id', 'activity_type'])
          .ignore()
          .returning('id');
        if (insertedReward.length !== 1) {
          throw new Error('Reward-point reconciliation ledger could not be written atomically.');
        }
      }

      await trx('trips').where({ id: trip.id, user_id: userId }).update({
        xp: correctedXp,
        reward_points: correctedPoints,
        eligibility_reason: 'Verified and confirmed by CrediSafe server. Previously cap-limited rewards have been restored.',
      });

      addedXp += xpDelta;
      addedPoints += pointsDelta;
    }

    if (addedXp > 0 || addedPoints > 0) {
      const nextTotalXp = safeNumber(user.total_xp) + addedXp;
      const nextTotalPoints = safeNumber(user.total_points) + addedPoints;
      const level = calculateLevelFromTotalXp(nextTotalXp);
      await trx('users').where({ id: userId }).update({
        total_xp: nextTotalXp,
        total_points: nextTotalPoints,
        current_level: level.currentLevel,
        updated_at: new Date(),
      });
    }
  });
}

export async function listTrips(userId: string, limit: number = 100, offset: number = 0) {
  await reconcileLegacyCappedRewards(userId);
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit) || 100));
  const safeOffset = Math.max(0, Math.trunc(offset) || 0);
  return db('trips')
    .select('trips.*')
    // Availability metadata only; never expose compressed GPS/sensor bytes.
    .select(db.raw(
      'EXISTS (SELECT 1 FROM public.telemetry_assets AS ta WHERE ta.trip_id = trips.id) AS telemetry_available'
    ))
    .where({ 'trips.user_id': userId })
    .whereNot({ 'trips.status': 'DISCARDED_NOISE' })
    .orderBy('trips.started_at', 'desc')
    .orderBy('trips.id', 'desc')
    .limit(safeLimit)
    .offset(safeOffset);
}

export async function getTripDetails(tripId: string, userId: string) {
  await reconcileLegacyCappedRewards(userId);
  const trip = await db('trips').where({ id: tripId, user_id: userId }).first();
  if (!trip) return null;

  const events = await db('driving_events').where({ trip_id: tripId });
  const asset = await db('telemetry_assets').where({ trip_id: tripId }).first();
  const metrics = await db('trip_metrics').where({ trip_id: tripId }).first();
  const xpLedger = await db('xp_ledger').where({ trip_id: tripId }).orderBy('id');

  const user = await db('users').where({ id: userId }).first();
  const levelInfo = calculateLevelFromTotalXp(safeNumber(user?.total_xp));

  return { ...trip, metrics, events, xpLedger, telemetryAsset: asset, userLevelInfo: levelInfo };
}
