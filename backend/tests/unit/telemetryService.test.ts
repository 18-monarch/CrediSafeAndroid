import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import test from 'node:test';
import {
  decodeAndValidateTelemetry,
  MAX_COMPRESSED_BYTES,
  TelemetryUploadError,
  type TelemetryUploadRequest,
} from '../../src/services/telemetryService.js';

function requestFor(samples: Array<{ timestampMs: number }>): TelemetryUploadRequest {
  const raw = JSON.stringify(samples);
  return {
    tripId: '20000000-0000-4000-8000-000000000001',
    sampleCount: samples.length,
    samplingRateHz: 1,
    firstTimestamp: samples[0].timestampMs,
    lastTimestamp: samples.at(-1)!.timestampMs,
    compression: 'GZIP',
    contentType: 'application/json',
    sha256: createHash('sha256').update(raw).digest('hex'),
    data: gzipSync(Buffer.from(raw)).toString('base64'),
  };
}

test('accepts a compressed, checksummed chronological telemetry batch', () => {
  const request = requestFor([{ timestampMs: 1000 }, { timestampMs: 2000 }, { timestampMs: 3000 }]);
  const result = decodeAndValidateTelemetry(request);
  assert.ok(result.compressedBuffer.length > 0);
  assert.match(result.actualHash, /^[a-f0-9]{64}$/);
});

test('rejects a telemetry request whose binary payload exceeds the aligned 7 MB limit with HTTP 413', () => {
  const request = requestFor([{ timestampMs: 1000 }]);
  request.data = Buffer.alloc(MAX_COMPRESSED_BYTES + 1).toString('base64');
  assert.throws(
    () => decodeAndValidateTelemetry(request),
    (error: unknown) => error instanceof TelemetryUploadError &&
      error.status === 413 &&
      error.code === 'telemetry_payload_too_large',
  );
});

test('rejects mismatched hashes and non-chronological samples as client errors', () => {
  const badHash = requestFor([{ timestampMs: 1000 }, { timestampMs: 2000 }]);
  badHash.sha256 = '0'.repeat(64);
  assert.throws(() => decodeAndValidateTelemetry(badHash), (error: unknown) =>
    error instanceof TelemetryUploadError && error.status === 422);

  const outOfOrder = requestFor([{ timestampMs: 2000 }, { timestampMs: 1000 }]);
  assert.throws(() => decodeAndValidateTelemetry(outOfOrder), (error: unknown) =>
    error instanceof TelemetryUploadError && error.status === 422);
});
