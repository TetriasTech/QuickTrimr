import {
  adminUpdateReliabilityStateRequestSchema,
  adminUpdateReliabilityStateResponseSchema,
  userRoleSchema,
} from '@quicktrimr/validation';

import { createStoredRoleVerifier } from '../_shared/auth/stored-role.ts';
import { edgeLog } from '../_shared/logging/context.ts';
import { loggedFetch } from '../_shared/logging/transport.ts';
import { json } from '../_shared/responses/json.mts';

export { supabaseRuntimeConfig } from '../_shared/services/runtime-config.ts';

export function createReliabilityAdminHandler({
  supabaseUrl,
  anonKey,
  serviceRoleKey,
  fetcher = loggedFetch,
}: {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  fetcher?: typeof fetch;
}) {
  const baseUrl = new URL(supabaseUrl);
  const verifyRole = createStoredRoleVerifier({ baseUrl, anonKey, fetcher });
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST')
      return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });

    try {
      const identity = await verifyRole(
        request.headers.get('authorization'),
        userRoleSchema.enum.admin,
      );
      if ('error' in identity)
        return json({ error: identity.error }, identity.status);

      const parsed = adminUpdateReliabilityStateRequestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success) {
        const fields: Record<string, string> = {};
        for (const issue of parsed.error.issues)
          fields[String(issue.path[0] ?? '_request')] ??= issue.message;
        return json({ error: 'validation_failed', fields }, 422);
      }

      const { barberId, toLevel, reason, correctedEventId } = parsed.data;
      const response = await fetcher(
        new URL('/rest/v1/rpc/apply_barber_reliability_admin', baseUrl),
        {
          method: 'POST',
          headers: {
            apikey: serviceRoleKey,
            authorization: `Bearer ${serviceRoleKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            p_admin: identity.userId,
            p_barber: barberId,
            p_to_level: toLevel,
            p_reason: reason,
            p_correction: correctedEventId ?? null,
          }),
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        },
      );
      const result: unknown = await response.json();
      if (response.ok)
        return json(
          adminUpdateReliabilityStateResponseSchema.parse(result),
          200,
        );

      if (response.status === 403) return json({ error: 'forbidden' }, 403);
      if (response.status === 404) return json({ error: 'not_found' }, 404);
      const message = (result as { message?: string } | null)?.message;
      if (
        response.status === 409 &&
        (message === 'suspension_not_eligible' ||
          message === 'reliability_changed')
      )
        return json({ error: message }, 409);
      if (response.status === 422 && message === 'validation_failed')
        return json(
          {
            error: 'validation_failed',
            fields: {
              correctedEventId: 'Choose an active offence for this barber.',
            },
          },
          422,
        );
      return json({ error: 'internal_error' }, 500);
    } catch {
      edgeLog.error('barber_reliability.internal_error');
      return json({ error: 'internal_error' }, 500);
    }
  };
}
