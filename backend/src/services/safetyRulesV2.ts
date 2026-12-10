import { gunzipSync } from 'node:zlib';
import { proofFromEventDetail, verifyRoadLimitProof } from './roadLimitProof.js';

/**
 * Rules v2 pilot: deterministic, explainable corroboration against stored
 * telemetry. A matched sample is evidence consistency, NOT proof that a
 * compromised phone could not fabricate telemetry.
 */
export const SAFETY_RULESET_V2 = 'SAFETY_RULESET_V2_PILOT';
const MAX_DECODED_BYTES = 25_000_000;
const MIN_RECORDED_SAMPLES = 10;
const EVIDENCE_WINDOW_MS = 1500;
export const GPS_METRICS_RULESET_V1 = 'GPS_METRICS_RULESET_V1';
export const GPS_METRICS_RULESET_V2 = 'GPS_METRICS_RULESET_V2';

// A short gap is diagnostic, not an automatic rejection. Rewardable time and
// distance still exclude every segment outside the continuous-fix window.
const NON_BLOCKING_GPS_INTEGRITY_FLAGS = new Set(['GPS_COVERAGE_GAP']);
export function blockingGpsIntegrityFlags(flags: string[]): string[] {
  return flags.filter(flag => !NON_BLOCKING_GPS_INTEGRITY_FLAGS.has(flag));
}

export interface TelemetrySampleV2 {
  timestampMs: number;
  /** Wall-clock time of the Android fused GPS fix, distinct from sensor sample time. */
  locationTimestampMs?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  accuracyM?: number | null;
  speedKmh?: number | null;
  longAcc?: number | null;
  latAcc?: number | null;
  rx?: number | null;
  ry?: number | null;
  rz?: number | null;
}

export interface VerifiedSafetyV2 {
  version: typeof SAFETY_RULESET_V2;
  score: number;
  gpsQuality: number;
  telemetryQuality: number;
  motionCoverage: number;
  confirmedEvents: number;
  uncorroboratedEvents: number;
  penalties: Record<string, number>;
  evidenceSampleCount: number;
}

function numeric(value: unknown): number | null {
  // Treat null/missing as unknown, not as a clean zero reading.
  if (value == null || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function decodeTelemetryV2(asset: {
  payload_bytes?: Buffer | Uint8Array | null;
  sample_count?: number;
}): TelemetrySampleV2[] {
  if (!asset?.payload_bytes) throw new Error('Verified telemetry upload required before trip completion');
  const buffer = Buffer.from(asset.payload_bytes);
  if (!buffer.length || buffer.length > 10_000_000) {
    throw new Error('Telemetry payload is missing or too large');
  }
  let samples: unknown;
  try {
    samples = JSON.parse(gunzipSync(buffer, { maxOutputLength: MAX_DECODED_BYTES }).toString('utf8'));
  } catch {
    throw new Error('Stored telemetry cannot be decoded');
  }
  if (!Array.isArray(samples) || samples.length < MIN_RECORDED_SAMPLES ||
      samples.length > 250_000 || samples.length !== Number(asset.sample_count)) {
    throw new Error('Insufficient or mismatched recorded telemetry');
  }
  let previous = -1;
  for (const raw of samples) {
    const timestamp = numeric(raw?.timestampMs);
    if (timestamp == null || timestamp < previous || timestamp <= 0) {
      throw new Error('Nonmonotonic or invalid telemetry timestamps');
    }
    previous = timestamp;
  }
  return samples as TelemetrySampleV2[];
}

function gpsFixQuality(accuracyM: number | null): number {
  if (accuracyM == null || accuracyM < 0 || accuracyM > 1000) return 0;
  if (accuracyM <= 5) return 1;
  if (accuracyM <= 10) return .95;
  if (accuracyM <= 20) return .85;
  if (accuracyM <= 40) return .65;
  if (accuracyM <= 70) return .45;
  return .2;
}


export interface AuthoritativeTripMetricsV1 {
  rulesetVersion: typeof GPS_METRICS_RULESET_V2;
  distanceM: number;
  durationMs: number;
  startedAtMs: number;
  endedAtMs: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  gpsQuality: number;
  validGpsFixCount: number;
  gpsSampleCoverage: number;
  temporalCoverage: number;
  integrityFlags: string[];
}

function haversineMeters(a: TelemetrySampleV2, b: TelemetrySampleV2): number {
  const lat1 = Number(a.latitude) * Math.PI / 180;
  const lat2 = Number(b.latitude) * Math.PI / 180;
  const dLat = lat2 - lat1;
  const dLon = (Number(b.longitude) - Number(a.longitude)) * Math.PI / 180;
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

/**
 * Derive reward-bearing distance and active duration from persisted GPS fixes.
 * Client summary fields are deliberately not inputs to this calculation.
 * GPS timestamps are captured from Location.time, not the 10 Hz sensor clock.
 */
export function deriveAuthoritativeTripMetricsV1(
  trip: { started_at?: string | Date | null; ended_at?: string | Date | null },
  samples: TelemetrySampleV2[],
): AuthoritativeTripMetricsV1 {
  const integrityFlags = new Set<string>();
  const coordinateSamples = samples.filter(sample =>
    sample.latitude != null || sample.longitude != null
  );

  if (coordinateSamples.some(sample => numeric(sample.locationTimestampMs) == null)) {
    throw new Error(
      'GPS_FIX_TIMESTAMP_REQUIRED: Update CrediSafe Android to Beta 4.4 before synchronizing this journey.'
    );
  }

  const fixMap = new Map<number, TelemetrySampleV2>();
  let accurateCoordinateSamples = 0;
  let previousLocationTimestampMs = -1;
  for (const sample of coordinateSamples) {
    const latitude = numeric(sample.latitude);
    const longitude = numeric(sample.longitude);
    const accuracy = numeric(sample.accuracyM);
    const locationTimestampMs = numeric(sample.locationTimestampMs);
    if (latitude == null || longitude == null ||
        latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 ||
        locationTimestampMs == null || locationTimestampMs <= 0) {
      integrityFlags.add('GPS_COORDINATE_OR_TIMESTAMP_INVALID');
      continue;
    }
    if (locationTimestampMs < previousLocationTimestampMs - 1_000) {
      integrityFlags.add('GPS_FIX_TIME_REGRESSION');
    }
    previousLocationTimestampMs = Math.max(previousLocationTimestampMs, locationTimestampMs);
    if (accuracy == null || accuracy < 0 || accuracy > 70) continue;
    accurateCoordinateSamples++;
    const candidate = sample;
    const existing = fixMap.get(locationTimestampMs);
    if (!existing) {
      fixMap.set(locationTimestampMs, candidate);
      continue;
    }
    const disagreement = haversineMeters(existing, candidate);
    if (disagreement > 5) {
      integrityFlags.add('GPS_FIX_TIMESTAMP_CONFLICT');
      continue;
    }
    if ((numeric(candidate.accuracyM) ?? 1_000) < (numeric(existing.accuracyM) ?? 1_000)) {
      fixMap.set(locationTimestampMs, candidate);
    }
  }

  const fixes = [...fixMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([locationTimestampMs, sample]) => ({ ...sample, locationTimestampMs }));

  // This is a GPS coverage ratio, not a GPS-vs-IMU sampling ratio. The Android
  // stream intentionally contains high-rate sensor records alongside GPS fixes.
  const gpsSampleCoverage = coordinateSamples.length
    ? accurateCoordinateSamples / coordinateSamples.length
    : 0;
  if (gpsSampleCoverage < 0.80) integrityFlags.add('GPS_SAMPLE_COVERAGE_LOW');
  if (fixes.length < 3) integrityFlags.add('GPS_FIXES_INSUFFICIENT');

  const startedAtMs = fixes[0]?.locationTimestampMs ?? 0;
  const endedAtMs = fixes[fixes.length - 1]?.locationTimestampMs ?? 0;
  const tripStartMs = trip.started_at ? new Date(trip.started_at).getTime() : NaN;
  const tripEndMs = trip.ended_at ? new Date(trip.ended_at).getTime() : NaN;
  if (!Number.isFinite(tripStartMs) || !Number.isFinite(tripEndMs) || tripEndMs < tripStartMs) {
    integrityFlags.add('TRIP_BOUNDARY_INVALID');
  } else {
    if (startedAtMs && Math.abs(startedAtMs - tripStartMs) > 30_000) {
      integrityFlags.add('GPS_TRIP_START_MISMATCH');
    }
    if (endedAtMs && Math.abs(endedAtMs - tripEndMs) > 30_000) {
      integrityFlags.add('GPS_TRIP_END_MISMATCH');
    }
  }

  let distanceM = 0;
  let coveredDurationMs = 0;
  let maxSpeedKmh = 0;
  let distanceSegments = 0;
  const MAX_FIX_GAP_MS = 15_000;
  const MAX_TOLERATED_GPS_GAP_MS = 60_000;

  for (let index = 1; index < fixes.length; index++) {
    const previous = fixes[index - 1];
    const current = fixes[index];
    const dtMs = Number(current.locationTimestampMs) - Number(previous.locationTimestampMs);
    if (!Number.isFinite(dtMs) || dtMs <= 0) {
      integrityFlags.add('GPS_FIX_TIME_NOT_MONOTONIC');
      continue;
    }
    if (dtMs > MAX_FIX_GAP_MS) {
      integrityFlags.add('GPS_COVERAGE_GAP');
      if (dtMs > MAX_TOLERATED_GPS_GAP_MS) integrityFlags.add('GPS_GAP_TOO_LONG');
      continue;
    }

    coveredDurationMs += dtMs;
    const segmentM = haversineMeters(previous, current);
    const previousAccuracy = numeric(previous.accuracyM) ?? 70;
    const currentAccuracy = numeric(current.accuracyM) ?? 70;
    const noiseFloorM = Math.max(1.5, (previousAccuracy + currentAccuracy) * 0.10);
    if (segmentM < noiseFloorM) continue;

    const segmentSpeedKmh = segmentM / (dtMs / 1000) * 3.6;
    if (!Number.isFinite(segmentSpeedKmh) || segmentSpeedKmh > 220) {
      integrityFlags.add('GPS_IMPOSSIBLE_SEGMENT');
      continue;
    }
    distanceM += segmentM;
    maxSpeedKmh = Math.max(maxSpeedKmh, segmentSpeedKmh);
    distanceSegments++;
  }

  const wallDurationMs = Math.max(0, endedAtMs - startedAtMs);
  const temporalCoverage = wallDurationMs > 0
    ? Math.min(1, coveredDurationMs / wallDurationMs)
    : 0;
  if (temporalCoverage < 0.70) integrityFlags.add('GPS_TEMPORAL_COVERAGE_LOW');
  if (distanceSegments === 0) integrityFlags.add('GPS_MOVEMENT_NOT_ESTABLISHED');

  const gpsQuality = fixes.length
    ? clamp(fixes.reduce((sum, sample) => sum + gpsFixQuality(numeric(sample.accuracyM)), 0) / fixes.length)
    : 0;
  const avgSpeedKmh = coveredDurationMs > 0
    ? distanceM / (coveredDurationMs / 1000) * 3.6
    : 0;

  return {
    rulesetVersion: GPS_METRICS_RULESET_V2,
    distanceM: Math.round(distanceM * 10) / 10,
    durationMs: Math.trunc(coveredDurationMs),
    startedAtMs,
    endedAtMs,
    avgSpeedKmh: Math.round(avgSpeedKmh * 100) / 100,
    maxSpeedKmh: Math.round(maxSpeedKmh * 100) / 100,
    gpsQuality,
    validGpsFixCount: fixes.length,
    gpsSampleCoverage: Math.round(gpsSampleCoverage * 10_000) / 10_000,
    temporalCoverage: Math.round(temporalCoverage * 10_000) / 10_000,
    integrityFlags: [...integrityFlags],
  };
}

export function corroborateSafetyV2(
  trip: {
    started_at?: string | Date | null;
    ended_at?: string | Date | null;
    road_speed_limit_kmh?: unknown;
    road_context_confidence?: unknown;
    road_context_source?: string;
    telemetry_quality?: unknown;
    user_id?: string;
  },
  events: Array<{
    timestamp_ms: number;
    event_type: string;
    confidence?: unknown;
    speed_kmh?: unknown;
    detail?: unknown;
  }>,
  samples: TelemetrySampleV2[],
): VerifiedSafetyV2 {
  if (samples.length < MIN_RECORDED_SAMPLES) throw new Error('Not enough telemetry samples');
  const start = trip.started_at ? new Date(trip.started_at).getTime() : NaN;
  const end = trip.ended_at ? new Date(trip.ended_at).getTime() : NaN;
  const first = samples[0].timestampMs;
  const last = samples[samples.length - 1].timestampMs;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start ||
      first < start - 30_000 || last > end + 30_000 ||
      last - first < 1000) {
    throw new Error('Telemetry timing does not match recorded trip');
  }

  const spanSeconds = Math.max(1, (last - first) / 1000);
  const savedHz = (samples.length - 1) / spanSeconds;
  const rateQuality = savedHz >= 8 ? 1 : savedHz >= 5 ? .85 : savedHz >= 2 ? .65 : .35;

  let gpsSum = 0, orientationCount = 0;
  for (const sample of samples) {
    gpsSum += gpsFixQuality(numeric(sample.accuracyM));
    if (numeric(sample.longAcc) != null && numeric(sample.latAcc) != null &&
        numeric(sample.rx) != null && numeric(sample.ry) != null &&
        numeric(sample.rz) != null) orientationCount++;
  }
  const gpsQuality = clamp(gpsSum / samples.length);
  const motionQuality = orientationCount / samples.length;
  const measuredQuality = clamp(.4 * gpsQuality + .4 * rateQuality + .2 * motionQuality);
  // Telemetry cannot claim better quality than the independent server estimate.
  const reportedQuality = numeric(trip.telemetry_quality);
  const telemetryQuality = Math.min(measuredQuality, clamp(reportedQuality ?? 0));

  const weights: Record<string, number> = {
    HARSH_BRAKING: 7,
    HARSH_ACCELERATION: 5,
    AGGRESSIVE_CORNERING: 6,
    OVERSPEED_MINOR: 4,
    OVERSPEED_MAJOR: 9,
  };
  const penalties: Record<string, number> = {};
  let confirmedEvents = 0;
  let uncorroboratedEvents = 0;
  const seen = new Set<string>();

  for (const event of events) {
    const type = event.event_type;
    const weight = weights[type];
    const ts = numeric(event.timestamp_ms);
    if (!weight || ts == null || ts < first - EVIDENCE_WINDOW_MS ||
        ts > last + EVIDENCE_WINDOW_MS || (numeric(event.confidence) ?? 0) < .65) {
      uncorroboratedEvents++;
      continue;
    }
    // Avoid counting the same manoeuvre more than once within the detector cooldown.
    const bucket = type + ':' + Math.floor(ts / 8000);
    if (seen.has(bucket)) continue;
    seen.add(bucket);

    const isSpeed = type.startsWith('OVERSPEED_');
    // A journey can traverse many roads. Never use the final road's limit
    // to judge a speeding event that happened earlier in the journey.
    // Only backend-issued, user-bound and time-bound road proof qualifies.
    const roadProof = isSpeed
      ? verifyRoadLimitProof(proofFromEventDetail(event.detail), trip.user_id || '', ts)
      : null;
    const trustedLimit = roadProof?.l ?? null;
    const excess = type === 'OVERSPEED_MAJOR' ? 20 : 5;
    if (isSpeed && (trustedLimit == null ||
        (numeric(event.speed_kmh) ?? 0) < trustedLimit + excess)) {
      uncorroboratedEvents++;
      continue;
    }

    let evidencePoints = 0;
    // Timestamp-ordered samples; binary search avoids N*events full scans.
    let lo = 0, hi = samples.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (samples[mid].timestampMs < ts - EVIDENCE_WINDOW_MS) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < samples.length && samples[i].timestampMs <= ts + EVIDENCE_WINDOW_MS; i++) {
      const sample = samples[i];
      const long = numeric(sample.longAcc);
      const lat = numeric(sample.latAcc);
      const speed = numeric(sample.speedKmh);
      const qualifies =
        type === 'HARSH_BRAKING' ? long != null && long <= -2.5 && speed != null && speed >= 5 :
        type === 'HARSH_ACCELERATION' ? long != null && long >= 2.7 && speed != null && speed >= 5 :
        type === 'AGGRESSIVE_CORNERING' ? lat != null && Math.abs(lat) >= 3.5 && speed != null && speed >= 25 :
        speed != null && trustedLimit != null && speed >= trustedLimit + excess;
      if (qualifies) evidencePoints++;
      if (evidencePoints >= 2) break;
    }
    if (evidencePoints < 2) {
      uncorroboratedEvents++;
      continue;
    }
    penalties[type] = (penalties[type] ?? 0) + weight;
    confirmedEvents++;
  }

  return {
    version: SAFETY_RULESET_V2,
    score: Math.max(0, 100 - Object.values(penalties).reduce((sum, n) => sum + n, 0)),
    gpsQuality,
    telemetryQuality,
    motionCoverage: motionQuality,
    confirmedEvents,
    uncorroboratedEvents,
    penalties,
    evidenceSampleCount: samples.length,
  };
}
