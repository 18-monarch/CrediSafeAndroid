import crypto from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import db from '../db/knex.js';
import { assertTripPlatformMatchesSession, type TripSourcePlatform } from './tripPlatformGuard.js';

export interface TelemetryChunkUploadRequest {
  tripId: string;
  chunkIndex: number;
  chunkCount: number;
  totalSampleCount: number;
  chunkSampleCount: number;
  firstTimestamp: number;
  lastTimestamp: number;
  sha256: string;
  data: string;
}

export class TelemetryChunkError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
    this.name = 'TelemetryChunkError';
  }
}

const MAX_CHUNK_BYTES = 1_500_000;
const MAX_CHUNK_UNCOMPRESSED_BYTES = 2_000_000;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 25_000_000;
const MAX_SAMPLES = 250_000;
const MAX_CHUNKS = 300;
const MAX_SAMPLES_PER_CHUNK = 5_000;

export interface DecodedTelemetryChunk {
  index: number;
  count: number;
  totalSampleCount: number;
  sampleCount: number;
  firstTimestamp: number;
  lastTimestamp: number;
  checksum: string;
  payload: Buffer;
  samples: any[];
}

function invalid(message: string): never {
  throw new TelemetryChunkError(422, 'invalid_telemetry_chunk', message);
}

export function decodeTelemetryChunk(req: TelemetryChunkUploadRequest): DecodedTelemetryChunk {
  if (!Number.isInteger(req.chunkCount) || req.chunkCount < 1 || req.chunkCount > MAX_CHUNKS ||
      !Number.isInteger(req.chunkIndex) || req.chunkIndex < 0 || req.chunkIndex >= req.chunkCount) {
    invalid('Chunk index or count is outside the accepted range.');
  }
  if (!Number.isInteger(req.totalSampleCount) || req.totalSampleCount < 10 || req.totalSampleCount > MAX_SAMPLES) {
    invalid('Total sample count is outside the accepted range.');
  }
  if (!Number.isInteger(req.chunkSampleCount) || req.chunkSampleCount < 1 || req.chunkSampleCount > MAX_SAMPLES_PER_CHUNK) {
    invalid('Chunk sample count is outside the accepted range.');
  }
  if (!Number.isFinite(req.firstTimestamp) || !Number.isFinite(req.lastTimestamp) ||
      req.firstTimestamp <= 0 || req.lastTimestamp < req.firstTimestamp) {
    invalid('Chunk timestamp range is invalid.');
  }
  if (!/^[a-f0-9]{64}$/i.test(req.sha256 || '') || typeof req.data !== 'string' ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(req.data)) {
    invalid('Chunk checksum or data encoding is invalid.');
  }

  const payload = Buffer.from(req.data, 'base64');
  if (payload.length === 0 || payload.length > MAX_CHUNK_BYTES ||
      payload.toString('base64') !== req.data) {
    invalid('Compressed chunk is outside the accepted size or encoding.');
  }

  let raw: string;
  try {
    raw = gunzipSync(payload, { maxOutputLength: MAX_CHUNK_UNCOMPRESSED_BYTES }).toString('utf8');
  } catch {
    invalid('Compressed chunk is corrupt or expands beyond the safety limit.');
  }

  const checksum = crypto.createHash('sha256').update(raw).digest('hex');
  const supplied = req.sha256.toLowerCase();
  if (!crypto.timingSafeEqual(Buffer.from(checksum, 'hex'), Buffer.from(supplied, 'hex'))) {
    invalid('Chunk SHA-256 does not match its payload.');
  }

  let samples: any;
  try {
    samples = JSON.parse(raw);
  } catch {
    invalid('Chunk payload is not valid JSON.');
  }
  if (!Array.isArray(samples) || samples.length !== req.chunkSampleCount) {
    invalid('Chunk sample count does not match its payload.');
  }

  let previous = -1;
  for (const sample of samples) {
    const timestamp = Number(sample?.timestampMs);
    if (!Number.isFinite(timestamp) || timestamp <= 0 || timestamp < previous) {
      invalid('Sample timestamps must be finite, positive and nondecreasing.');
    }
    previous = timestamp;
  }
  const first = Number(samples[0]?.timestampMs);
  const last = Number(samples[samples.length - 1]?.timestampMs);
  if (Math.abs(first - req.firstTimestamp) > 1_000 || Math.abs(last - req.lastTimestamp) > 1_000) {
    invalid('Declared chunk timestamps do not match the payload.');
  }

  return {
    index: req.chunkIndex,
    count: req.chunkCount,
    totalSampleCount: req.totalSampleCount,
    sampleCount: req.chunkSampleCount,
    firstTimestamp: req.firstTimestamp,
    lastTimestamp: req.lastTimestamp,
    checksum,
    payload,
    samples,
  };
}

export function assembleTelemetryChunks(rows: Array<{
  chunk_index: number;
  chunk_count: number;
  total_sample_count: number;
  chunk_sample_count: number;
  first_timestamp: string | number;
  last_timestamp: string | number;
  checksum_sha256: string;
  payload_bytes: Buffer | Uint8Array;
}>) {
  if (rows.length === 0) invalid('No telemetry chunks were received.');
  const ordered = [...rows].sort((a, b) => Number(a.chunk_index) - Number(b.chunk_index));
  const chunkCount = Number(ordered[0].chunk_count);
  const expectedTotal = Number(ordered[0].total_sample_count);
  if (ordered.length !== chunkCount || ordered.some((row, index) =>
    Number(row.chunk_index) !== index ||
    Number(row.chunk_count) !== chunkCount ||
    Number(row.total_sample_count) !== expectedTotal
  )) {
    throw new TelemetryChunkError(409, 'telemetry_chunks_incomplete', 'One or more telemetry chunks are still missing.');
  }

  const samples: any[] = [];
  let previousTimestamp = -1;
  let uncompressedSize = 2;
  for (const row of ordered) {
    const payload = Buffer.from(row.payload_bytes);
    if (!payload.length || payload.length > MAX_CHUNK_BYTES) invalid('A stored telemetry chunk exceeds the safety limit.');
    let raw: string;
    try {
      raw = gunzipSync(payload, { maxOutputLength: MAX_CHUNK_UNCOMPRESSED_BYTES }).toString('utf8');
    } catch {
      invalid('A stored telemetry chunk could not be decoded.');
    }
    const checksum = crypto.createHash('sha256').update(raw).digest('hex');
    if (checksum !== String(row.checksum_sha256).toLowerCase()) invalid('A stored telemetry chunk failed its checksum.');
    let chunk: any;
    try { chunk = JSON.parse(raw); } catch { invalid('A stored telemetry chunk is not valid JSON.'); }
    if (!Array.isArray(chunk) || chunk.length !== Number(row.chunk_sample_count)) {
      invalid('A stored telemetry chunk has an inconsistent sample count.');
    }
    if (Number(chunk[0]?.timestampMs) !== Number(row.first_timestamp) ||
        Number(chunk[chunk.length - 1]?.timestampMs) !== Number(row.last_timestamp)) {
      invalid('A stored telemetry chunk has an inconsistent timestamp range.');
    }
    uncompressedSize += Buffer.byteLength(raw, 'utf8');
    if (uncompressedSize > MAX_TOTAL_UNCOMPRESSED_BYTES) invalid('The complete telemetry stream exceeds the safety limit.');
    for (const sample of chunk) {
      const timestamp = Number(sample?.timestampMs);
      if (!Number.isFinite(timestamp) || timestamp <= 0 || timestamp < previousTimestamp) {
        invalid('The complete telemetry timeline is not chronological.');
      }
      previousTimestamp = timestamp;
    }
    samples.push(...chunk);
    if (samples.length > MAX_SAMPLES) invalid('The complete telemetry stream contains too many samples.');
  }

  if (samples.length !== expectedTotal) invalid('The total telemetry sample count does not match the upload manifest.');
  const rawJson = JSON.stringify(samples);
  if (Buffer.byteLength(rawJson, 'utf8') > MAX_TOTAL_UNCOMPRESSED_BYTES) {
    invalid('The reassembled telemetry stream exceeds the safety limit.');
  }
  const compressed = gzipSync(Buffer.from(rawJson, 'utf8'));
  if (compressed.length > 10_000_000) invalid('The reassembled compressed telemetry exceeds the storage limit.');

  return {
    rawJson,
    sampleCount: samples.length,
    checksum: crypto.createHash('sha256').update(rawJson).digest('hex'),
    payload: compressed,
    firstTimestamp: Number(samples[0].timestampMs),
    lastTimestamp: Number(samples[samples.length - 1].timestampMs),
  };
}

export async function processTelemetryChunk(
  userId: string,
  request: TelemetryChunkUploadRequest,
  sourcePlatform: TripSourcePlatform = 'ANDROID',
) {
  const decoded = decodeTelemetryChunk(request);
  return db.transaction(async trx => {
    const trip = await trx('trips')
      .where({ id: request.tripId, user_id: userId })
      .forUpdate()
      .first();
    if (!trip) throw new TelemetryChunkError(404, 'trip_not_found', 'Journey not found.');
    assertTripPlatformMatchesSession(trip.source_platform, sourcePlatform);

    // Clean abandoned partial uploads only when a new manifest starts.
    if (decoded.index === 0) {
      await trx('telemetry_upload_chunks')
        .where('created_at', '<', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000))
        .del();
    }

    const savedAsset = await trx('telemetry_assets').where({ trip_id: request.tripId }).first();
    if (savedAsset) {
      return {
        success: true,
        complete: true,
        receivedChunks: decoded.count,
        chunkCount: decoded.count,
        message: 'Journey telemetry was already stored.',
      };
    }

    const existingChunks = await trx('telemetry_upload_chunks').where({ trip_id: request.tripId });
    if (existingChunks.length > 0) {
      const manifest = existingChunks[0];
      if (Number(manifest.chunk_count) !== decoded.count ||
          Number(manifest.total_sample_count) !== decoded.totalSampleCount) {
        throw new TelemetryChunkError(409, 'telemetry_manifest_conflict', 'This journey already has a different telemetry upload in progress.');
      }
    }

    const existing = existingChunks.find((row: any) => Number(row.chunk_index) === decoded.index);
    if (existing && String(existing.checksum_sha256).toLowerCase() !== decoded.checksum) {
      throw new TelemetryChunkError(409, 'telemetry_chunk_conflict', 'This chunk index was already uploaded with different contents.');
    }

    if (!existing) {
      await trx('telemetry_upload_chunks').insert({
        trip_id: request.tripId,
        chunk_index: decoded.index,
        chunk_count: decoded.count,
        total_sample_count: decoded.totalSampleCount,
        chunk_sample_count: decoded.sampleCount,
        first_timestamp: decoded.firstTimestamp,
        last_timestamp: decoded.lastTimestamp,
        checksum_sha256: decoded.checksum,
        payload_bytes: decoded.payload,
      });
    }

    const rows = await trx('telemetry_upload_chunks')
      .where({ trip_id: request.tripId })
      .orderBy('chunk_index');
    const receivedChunks = rows.length;
    const totalCompressedBytes = rows.reduce(
      (total: number, row: any) => total + Buffer.from(row.payload_bytes).length,
      0,
    );
    if (totalCompressedBytes > 10_000_000) {
      throw new TelemetryChunkError(422, 'telemetry_upload_too_large', 'The complete compressed telemetry upload exceeds the storage limit.');
    }
    if (receivedChunks < decoded.count) {
      return {
        success: true,
        complete: false,
        receivedChunks,
        chunkCount: decoded.count,
        message: 'Telemetry chunk stored; more chunks are required.',
      };
    }

    const assembled = assembleTelemetryChunks(rows);
    await trx('telemetry_assets').insert({
      trip_id: request.tripId,
      asset_uri: `postgres://telemetry_assets/${request.tripId}`,
      sample_count: assembled.sampleCount,
      file_size_bytes: assembled.payload.length,
      checksum_sha256: assembled.checksum,
      compressed: true,
      compression: 'GZIP',
      payload_bytes: assembled.payload,
    }).onConflict('trip_id').merge();
    await trx('telemetry_upload_chunks').where({ trip_id: request.tripId }).del();

    return {
      success: true,
      complete: true,
      receivedChunks,
      chunkCount: decoded.count,
      sampleCount: assembled.sampleCount,
      message: 'Complete telemetry stream verified and stored.',
    };
  });
}
