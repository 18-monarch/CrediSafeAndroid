import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export interface WebRequestSignatureInput {
  secret: string;
  subject: string;
  timestamp: string;
  nonce: string;
  method: string;
  path: string;
  body: unknown;
  signature: string;
  nowMs?: number;
}

export function webRequestPayloadDigest(body: unknown): string {
  return createHash('sha256').update(JSON.stringify(body ?? {})).digest('hex');
}

export function createWebRequestSignature(input: Omit<WebRequestSignatureInput, 'signature' | 'nowMs'>): string {
  const canonical = [
    input.method.toUpperCase(),
    input.path,
    input.subject,
    input.timestamp,
    input.nonce,
    webRequestPayloadDigest(input.body),
  ].join('\n');
  return createHmac('sha256', input.secret).update(canonical).digest('hex');
}

export function verifyWebRequestSignature(input: WebRequestSignatureInput): boolean {
  if (!input.secret || input.secret.length < 32) return false;
  if (!/^[0-9a-f-]{36}$/i.test(input.subject) || !/^[0-9a-f-]{36}$/i.test(input.nonce)) return false;
  if (!/^\d{10}$/.test(input.timestamp) || !/^[0-9a-f]{64}$/i.test(input.signature)) return false;
  if (!/^\/(?:[a-zA-Z0-9._~!$&'()*+,;=:@%-]+\/?)+$/.test(input.path)) return false;

  const timestampMs = Number(input.timestamp) * 1000;
  const nowMs = input.nowMs ?? Date.now();
  if (!Number.isFinite(timestampMs) || Math.abs(nowMs - timestampMs) > 5 * 60 * 1000) return false;

  const expected = createWebRequestSignature({
    secret: input.secret,
    subject: input.subject,
    timestamp: input.timestamp,
    nonce: input.nonce,
    method: input.method,
    path: input.path,
    body: input.body,
  });
  const expectedBuffer = Buffer.from(expected, 'hex');
  const receivedBuffer = Buffer.from(input.signature, 'hex');
  return expectedBuffer.length === receivedBuffer.length && timingSafeEqual(expectedBuffer, receivedBuffer);
}

// The initial link endpoint uses the same generic signature format.
export function createWebBridgeSignature(input: {
  secret: string;
  subject: string;
  timestamp: string;
  nonce: string;
  body: unknown;
}): string {
  return createWebRequestSignature({ ...input, method: 'POST', path: '/v1/web/link' });
}

export function verifyWebBridgeSignature(input: {
  secret: string;
  subject: string;
  timestamp: string;
  nonce: string;
  body: unknown;
  signature: string;
  nowMs?: number;
}): boolean {
  return verifyWebRequestSignature({
    ...input,
    method: 'POST',
    path: '/v1/web/link',
  });
}
