import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export interface WebBridgeSignatureInput {
  secret: string;
  subject: string;
  timestamp: string;
  nonce: string;
  body: unknown;
  signature: string;
  nowMs?: number;
}

export function webBridgePayloadDigest(body: unknown): string {
  return createHash('sha256').update(JSON.stringify(body)).digest('hex');
}

export function createWebBridgeSignature(input: Omit<WebBridgeSignatureInput, 'signature' | 'nowMs'>): string {
  const digest = webBridgePayloadDigest(input.body);
  const canonical = [
    'POST',
    '/v1/web/link',
    input.subject,
    input.timestamp,
    input.nonce,
    digest,
  ].join('\n');
  return createHmac('sha256', input.secret).update(canonical).digest('hex');
}

export function verifyWebBridgeSignature(input: WebBridgeSignatureInput): boolean {
  if (!input.secret || input.secret.length < 32) return false;
  if (!/^[0-9a-f-]{36}$/i.test(input.subject) || !/^[0-9a-f-]{36}$/i.test(input.nonce)) return false;
  if (!/^\d{10}$/.test(input.timestamp) || !/^[0-9a-f]{64}$/i.test(input.signature)) return false;

  const timestampMs = Number(input.timestamp) * 1000;
  const nowMs = input.nowMs ?? Date.now();
  if (!Number.isFinite(timestampMs) || Math.abs(nowMs - timestampMs) > 5 * 60 * 1000) return false;

  const expected = createWebBridgeSignature({
    secret: input.secret,
    subject: input.subject,
    timestamp: input.timestamp,
    nonce: input.nonce,
    body: input.body,
  });
  const expectedBuffer = Buffer.from(expected, 'hex');
  const receivedBuffer = Buffer.from(input.signature, 'hex');
  return expectedBuffer.length === receivedBuffer.length && timingSafeEqual(expectedBuffer, receivedBuffer);
}
