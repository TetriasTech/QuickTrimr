import {
  bookingStatusSchema,
  paymentStatusSchema,
  postgresUuidSchema,
  requestStatusSchema,
  userRoleSchema,
} from '@quicktrimr/validation';
import { z } from 'zod';

import { diagnosticCodes } from './diagnostics.ts';
import { createContextStorage } from './storage.mjs';

export const correlationHeader = 'x-quicktrimr-correlation-id';
export const receiptHeader = 'x-quicktrimr-log-receipt';
export const proofHeader = 'x-quicktrimr-log-proof';

const tracePattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const stripeRequestPattern = /^req_[A-Za-z0-9]{1,64}$/;

const references = z.object({
  bookingId: postgresUuidSchema.nullish(),
  requestId: postgresUuidSchema.nullish(),
  paymentId: postgresUuidSchema.nullish(),
});
type Reference = keyof z.infer<typeof references>;
const count = z.number().int().positive();
const transition = z.discriminatedUnion('entity', [
  z.object({
    entity: z.literal('booking'),
    before: bookingStatusSchema.nullable(),
    after: bookingStatusSchema,
    count,
  }),
  z.object({
    entity: z.literal('payment'),
    before: paymentStatusSchema.nullable(),
    after: paymentStatusSchema,
    count,
  }),
  z.object({
    entity: z.literal('request'),
    before: requestStatusSchema.nullable(),
    after: requestStatusSchema,
    count,
  }),
]);
const receipt = z.object({
  ...references.shape,
  userId: postgresUuidSchema.nullish(),
  role: userRoleSchema.or(z.literal('service_role')).nullish(),
  transitions: z.array(transition),
  overflow: z.boolean().optional(),
});
type Transition = z.infer<typeof transition>;

type LoggerRuntime = {
  supabaseOrigin?: string;
  serviceRoleKey?: string;
};
type Trace = {
  id: string;
  origin: string | undefined;
  serviceRoleKey: string | undefined;
  userId: string | null;
  role: z.infer<typeof userRoleSchema> | 'service_role' | 'stripe' | null;
  references: Partial<Record<Reference, string | null>>;
  transitions: Map<string, Transition>;
  stripeRequestId: string | null;
  lastStripeRequestId: string | null;
  failureCount: number;
  warningCount: number;
  diagnostics: Set<string>;
};

const context = createContextStorage<Trace>();
export const currentTrace = () => context.getStore();

export function recordVerifiedUser(userId: unknown, role?: unknown) {
  const trace = currentTrace();
  const parsedId = postgresUuidSchema.safeParse(userId);
  if (!trace || !parsedId.success) return;
  if (trace.userId !== parsedId.data) trace.role = null;
  trace.userId = parsedId.data;
  const parsedRole = userRoleSchema.safeParse(role);
  if (parsedRole.success) trace.role = parsedRole.data;
}

export function recordSystemRole(role: 'service_role' | 'stripe') {
  const trace = currentTrace();
  if (trace && trace.userId === null) trace.role = role;
}

export function recordStripeRequestId(value: unknown, mutation = false) {
  const trace = currentTrace();
  if (!trace || typeof value !== 'string' || !stripeRequestPattern.test(value))
    return;
  if (mutation) trace.stripeRequestId = value;
  else trace.stripeRequestId ??= value;
  trace.lastStripeRequestId = value;
}

export function recordReferences(value: unknown) {
  const trace = currentTrace();
  const parsed = references.safeParse(value);
  if (!trace || !parsed.success) return;
  for (const name of ['bookingId', 'requestId', 'paymentId'] as const) {
    const id = parsed.data[name];
    if (!id) continue;
    const existing = trace.references[name];
    // Multiple objects in a batch have no single incident reference.
    trace.references[name] =
      existing === undefined || existing === id ? id : null;
  }
}

export function recordReceipt(value: string | null) {
  const trace = currentTrace();
  if (!trace || !value) return;
  try {
    const verified = receipt.parse(JSON.parse(value));
    if (verified.overflow) edgeLog.warn('edge_receipt.overflow');
    recordVerifiedUser(verified.userId, verified.role);
    if (verified.role === 'service_role') recordSystemRole(verified.role);
    recordReferences(verified);
    for (const item of verified.transitions) {
      const key = [item.entity, item.before, item.after].join(':');
      const previous = trace.transitions.get(key);
      trace.transitions.set(key, {
        ...item,
        count: (previous?.count ?? 0) + item.count,
      });
    }
  } catch {
    // Invalid observability metadata must never fail a marketplace operation.
  }
}

// Retain allowlisted codes and counts. Arbitrary strings, Error objects,
// headers and nested payloads are discarded.
function recordDiagnostic(code: unknown, severity: 'warn' | 'error' | 'info') {
  const trace = currentTrace();
  if (!trace) return;
  if (typeof code === 'string' && diagnosticCodes.has(code))
    trace.diagnostics.add(code);
  if (severity === 'warn') trace.warningCount++;
  if (severity === 'error') trace.failureCount++;
}
export const edgeLog = {
  warn: (...[code]: unknown[]) => recordDiagnostic(code, 'warn'),
  error: (...[code]: unknown[]) => recordDiagnostic(code, 'error'),
  info: (...[code]: unknown[]) => recordDiagnostic(code, 'info'),
};

type Handler = (request: Request) => Response | Promise<Response>;
export function withEdgeLogging(
  name: string,
  handler: Handler,
  runtime: LoggerRuntime = {},
  emit: (line: string, level: 'log' | 'warn' | 'error') => void = (
    line,
    level,
  ) => console[level](line),
): Handler {
  return (request) => {
    const inherited = request.headers.get(correlationHeader);
    const internal =
      !!runtime.serviceRoleKey &&
      request.headers.get('authorization') ===
        `Bearer ${runtime.serviceRoleKey}`;
    const trace: Trace = {
      id:
        internal && inherited && tracePattern.test(inherited)
          ? inherited
          : crypto.randomUUID(),
      origin: runtime.supabaseOrigin,
      serviceRoleKey: runtime.serviceRoleKey,
      userId: null,
      role: internal ? 'service_role' : null,
      references: {},
      transitions: new Map(),
      stripeRequestId: null,
      lastStripeRequestId: null,
      failureCount: 0,
      warningCount: 0,
      diagnostics: new Set(),
    };
    return context.run(trace, async () => {
      const started = performance.now();
      let status = 500;
      try {
        const response = await handler(request);
        status = response.status;
        if (response.headers.has(receiptHeader)) {
          const headers = new Headers(response.headers);
          headers.delete(receiptHeader);
          return new Response(response.body, {
            status,
            statusText: response.statusText,
            headers,
          });
        }
        return response;
      } catch {
        // Deno logs uncaught exceptions verbatim. Error messages can include
        // provider response bodies or URLs, so keep the fallback response generic.
        edgeLog.error('edge_handler.unexpected_exception');
        return Response.json({ error: 'internal_error' }, { status });
      } finally {
        try {
          const line = {
            correlationId: trace.id,
            function: name,
            userId: trace.userId,
            role: trace.role,
            outcome:
              status < 400 ? 'success' : status < 500 ? 'rejected' : 'error',
            status,
            durationMs: Math.round(performance.now() - started),
            ...trace.references,
            stripeRequestId: trace.stripeRequestId,
            ...(trace.stripeRequestId !== trace.lastStripeRequestId
              ? { lastStripeRequestId: trace.lastStripeRequestId }
              : {}),
            failureCount: trace.failureCount,
            warningCount: trace.warningCount,
            diagnostics: [...trace.diagnostics],
            transitions: [...trace.transitions.values()],
          };
          const serialized = JSON.stringify(line);
          const level =
            status >= 500 || trace.failureCount
              ? 'error'
              : status >= 400 || trace.warningCount
                ? 'warn'
                : 'log';
          // Supabase limits each console message to 10,000 characters.
          emit(
            serialized.length <= 10_000
              ? serialized
              : JSON.stringify({
                  ...line,
                  transitions: [],
                  omittedTransitionGroups: line.transitions.length,
                }),
            level,
          );
        } catch {
          // A log sink failure must not change the HTTP outcome.
        }
      }
    });
  };
}

export function serveLogged(
  runtime: {
    env: { get: (name: string) => string | undefined };
    serve: (handler: Handler) => unknown;
  },
  name: string,
  handler: Handler,
) {
  const url = runtime.env.get('SUPABASE_URL');
  const serviceRoleKey = runtime.env.get('SUPABASE_SERVICE_ROLE_KEY');
  runtime.serve(
    withEdgeLogging(name, handler, {
      ...(url ? { supabaseOrigin: new URL(url).origin } : {}),
      ...(serviceRoleKey ? { serviceRoleKey } : {}),
    }),
  );
}
