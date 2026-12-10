import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import {
  assembleTelemetryChunks,
  decodeTelemetryChunk,
  type TelemetryChunkUploadRequest,
} from '../../src/services/telemetryChunkService.js';
import { createHash } from 'node:crypto';

function makeChunk(index: number, count: number, samples: Array<{ timestampMs: number }>): TelemetryChunkUploadRequest {
  const raw = JSON.stringify(samples);
  return {
    tripId: '10000000-0000-4000-8000-000000000001',
    chunkIndex: index,
    chunkCount: count,
    totalSampleCount: count * samples.length,
    chunkSampleCount: samples.length,
    firstTimestamp: samples[0].timestampMs,
    lastTimestamp: samples[samples.length - 1].timestampMs,
    sha256: createHash('sha256').update(raw).digest('hex'),
    data: gzipSync(Buffer.from(raw)).toString('base64'),
  };
}

test('decodes and validates one bounded telemetry chunk', () => {
  const request = makeChunk(0, 1, Array.from({ length: 10 }, (_, i) => ({ timestampMs: 1000 + i * 100 })));
  const result = decodeTelemetryChunk(request);
  assert.equal(result.sampleCount, 10);
  assert.equal(result.index, 0);
});

test('rejects tampered chunk checksums and mismatched declared sample counts', () => {
  const request = makeChunk(0, 1, Array.from({ length: 10 }, (_, i) => ({ timestampMs: 1000 + i * 100 })));
  assert.throws(() => decodeTelemetryChunk({ ...request, sha256: '0'.repeat(64) }), /SHA-256/);
  assert.throws(() => decodeTelemetryChunk({ ...request, chunkSampleCount: 9 }), /sample count/);
});

test('reassembles chunks in index order and verifies the complete chronological stream', () => {
  const first = makeChunk(0, 2, Array.from({ length: 10 }, (_, i) => ({ timestampMs: 1000 + i * 100 })));
  const second = makeChunk(1, 2, Array.from({ length: 10 }, (_, i) => ({ timestampMs: 2000 + i * 100 })));
  const rows = [second, first].map((chunk) => ({
    chunk_index: chunk.chunkIndex,
    chunk_count: chunk.chunkCount,
    total_sample_count: chunk.totalSampleCount,
    chunk_sample_count: chunk.chunkSampleCount,
    first_timestamp: chunk.firstTimestamp,
    last_timestamp: chunk.lastTimestamp,
    checksum_sha256: decodeTelemetryChunk(chunk).checksum,
    payload_bytes: Buffer.from(chunk.data, 'base64'),
  }));
  const result = assembleTelemetryChunks(rows);
  assert.equal(result.sampleCount, 20);
  assert.equal(result.firstTimestamp, 1000);
  assert.equal(result.lastTimestamp, 2900);
  assert.ok(result.payload.length > 0);
});

test('rejects a missing chunk rather than finalizing partial evidence', () => {
  const chunk = makeChunk(0, 2, Array.from({ length: 10 }, (_, i) => ({ timestampMs: 1000 + i * 100 })));
  const row = {
    chunk_index: 0,
    chunk_count: 2,
    total_sample_count: 20,
    chunk_sample_count: 10,
    first_timestamp: chunk.firstTimestamp,
    last_timestamp: chunk.lastTimestamp,
    checksum_sha256: decodeTelemetryChunk(chunk).checksum,
    payload_bytes: Buffer.from(chunk.data, 'base64'),
  };
  assert.throws(() => assembleTelemetryChunks([row]), /missing/);
});
