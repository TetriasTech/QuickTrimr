import {
  correlationHeader,
  currentTrace,
  edgeLog,
  proofHeader,
  receiptHeader,
  recordReceipt,
  recordStripeRequestId,
  recordSystemRole,
} from './context.ts';

// One key lookup per live isolate, only from the configured Supabase origin.
const receiptKeys = new Map<string, Promise<CryptoKey>>();
function readReceiptKey(
  origin: string,
  serviceRoleKey: string,
  traceId: string,
) {
  const cached = receiptKeys.get(origin);
  if (cached) return cached;
  const pending = (async () => {
    const response = await fetch(
      new URL('/rest/v1/rpc/read_edge_log_receipt_key', origin),
      {
        method: 'POST',
        headers: {
          apikey: serviceRoleKey,
          authorization: `Bearer ${serviceRoleKey}`,
          [correlationHeader]: traceId,
        },
        redirect: 'error',
        signal: AbortSignal.timeout(2_000),
      },
    );
    if (!response.ok) throw new Error('Receipt key unavailable.');
    const key: unknown = await response.json();
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key))
      throw new Error('Invalid receipt key.');
    return crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(key),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
  })().catch((error: unknown) => {
    receiptKeys.delete(origin);
    throw error;
  });
  receiptKeys.set(origin, pending);
  return pending;
}
async function signReceiptTrace(origin: string, key: string, traceId: string) {
  const secret = await readReceiptKey(origin, key, traceId);
  const signature = await crypto.subtle.sign(
    'HMAC',
    secret,
    new TextEncoder().encode(traceId),
  );
  return Array.from(new Uint8Array(signature), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

async function traceFetch(
  input: Parameters<typeof fetch>[0],
  init: RequestInit | undefined,
  expectUserTransition: boolean,
) {
  const trace = currentTrace();
  if (!trace) return fetch(input, init);
  const url = new URL(input instanceof Request ? input.url : input);
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  headers.set(correlationHeader, trace.id);
  // The proof is exclusively for an authenticated PostgREST transition.
  headers.delete(proofHeader);
  const rpc =
    url.origin === trace.origin && url.pathname.startsWith('/rest/v1/rpc/');
  if (
    rpc &&
    expectUserTransition &&
    trace.serviceRoleKey &&
    headers.get('authorization') !== `Bearer ${trace.serviceRoleKey}`
  ) {
    const proof = await signReceiptTrace(
      url.origin,
      trace.serviceRoleKey,
      trace.id,
    ).catch(() => {
      edgeLog.warn('edge_receipt.unavailable');
      return null;
    });
    if (proof) headers.set(proofHeader, proof);
  }
  const response = await fetch(input, { ...init, headers });
  if (rpc && response.ok) {
    recordReceipt(response.headers.get(receiptHeader));
    if (
      trace.serviceRoleKey &&
      headers.get('authorization') === `Bearer ${trace.serviceRoleKey}`
    )
      recordSystemRole('service_role');
  }
  if (url.origin === 'https://api.stripe.com') {
    const method =
      init?.method ?? (input instanceof Request ? input.method : 'GET');
    recordStripeRequestId(
      response.headers.get('request-id'),
      !['GET', 'HEAD'].includes(method.toUpperCase()),
    );
  }
  return response;
}

export const loggedFetch: typeof fetch = (input, init) =>
  traceFetch(input, init, false);
export const loggedMutationFetch: typeof fetch = (input, init) =>
  traceFetch(input, init, true);
