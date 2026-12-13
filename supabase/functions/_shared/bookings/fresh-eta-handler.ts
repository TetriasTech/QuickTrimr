import { routeDurationMinutes } from '@quicktrimr/domain';
import {
  CONTRACTS,
  geographicPointSchema,
  postgresUuidSchema,
  timestampSchema,
} from '@quicktrimr/validation';
import { z } from 'zod';

import { createSupabaseUserVerifier } from '../auth/supabase-user.mts';
import { edgeLog } from '../logging/context.ts';
import { loggedFetch } from '../logging/transport.ts';
import { json } from '../responses/json.mts';

const stepResult = z.object({
  sharing: z.boolean(),
  samplePermit: postgresUuidSchema.optional(),
  destination: geographicPointSchema.nullable().optional(),
  expiresAt: timestampSchema.optional(),
});
const providerResult = z.object({
  routes: z.array(z.object({ duration: z.string() })),
});
const rpcErrors = {
  403: 'forbidden',
  404: 'booking_not_found',
  409: 'invalid_status_transition',
} as const;
const requestTimeoutMs = 10_000;

type Options = {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  googleKey: string | undefined;
  fetcher?: typeof fetch;
};

export function freshEtaHandler({
  supabaseUrl,
  anonKey,
  serviceRoleKey,
  googleKey,
  fetcher = loggedFetch,
}: Options) {
  const baseUrl = new URL(supabaseUrl);
  const verifyUser = createSupabaseUserVerifier({ baseUrl, anonKey, fetcher });
  const contract = CONTRACTS['update-eta'];

  function internalPost(path: string, body: unknown) {
    return fetcher(new URL(path, baseUrl), {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        authorization: 'Bearer ' + serviceRoleKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
  }

  async function drivingMinutes(
    origin: z.infer<typeof geographicPointSchema>,
    destination: z.infer<typeof geographicPointSchema>,
  ) {
    if (!googleKey) return null;
    const waypoint = ({ lat, lng }: typeof origin) => ({
      location: { latLng: { latitude: lat, longitude: lng } },
    });
    try {
      const response = await fetcher(
        'https://routes.googleapis.com/directions/v2:computeRoutes',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': googleKey,
            'X-Goog-FieldMask': 'routes.duration',
          },
          body: JSON.stringify({
            origin: waypoint(origin),
            destination: waypoint(destination),
            travelMode: 'DRIVE',
          }),
          redirect: 'error',
          signal: AbortSignal.timeout(requestTimeoutMs),
        },
      );
      if (!response.ok) return null;
      const result = providerResult.safeParse(await response.json());
      const duration = result.success ? result.data.routes[0]?.duration : null;
      return duration ? routeDurationMinutes(duration) : null;
    } catch {
      return null;
    }
  }

  return async (request: Request) => {
    if (request.method !== 'POST')
      return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
    try {
      const barberId = await verifyUser(request.headers.get('authorization'));
      if (!barberId) return json({ error: 'unauthenticated' }, 401);
      const parsed = contract.requestSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success)
        return json(
          {
            error: 'validation_failed',
            fields: { _request: 'Invalid ETA action or sample.' },
          },
          422,
        );

      const input = parsed.data;
      const { bookingId, action } = input;
      function step(name: string) {
        return internalPost('/rest/v1/rpc/booking_eta_step', {
          p_booking_id: bookingId,
          p_barber_id: barberId,
          p_step: name,
          p_permit: input.action === 'sample' ? input.samplePermit : null,
        });
      }
      const claim = await step(action);
      const error = rpcErrors[claim.status as keyof typeof rpcErrors];
      if (error) return json({ error }, claim.status);
      if (!claim.ok) throw new Error('eta_step_failed');
      const control = stepResult.parse(await claim.json());
      const unavailable = {
        bookingId,
        etaMinutes: null,
        etaUpdatedAt: null,
        etaExpiresAt: null,
        sharing: control.sharing,
        ...(control.samplePermit ? { samplePermit: control.samplePermit } : {}),
      };
      if (input.action !== 'sample' || !control.expiresAt)
        return json(unavailable, 200);

      const minutes =
        control.destination && !request.signal.aborted
          ? await drivingMinutes(input, control.destination)
          : null;
      const finish = await step('finish');
      if (!finish.ok) throw new Error('eta_finish_failed');
      const calculatedAt = timestampSchema
        .nullable()
        .parse(await finish.json());
      if (!calculatedAt) return json({ ...unavailable, sharing: false }, 200);

      if (
        minutes === null ||
        request.signal.aborted ||
        Date.now() >= Date.parse(control.expiresAt)
      )
        return json(unavailable, 200);
      const estimate = contract.responseSchema.parse({
        bookingId,
        etaMinutes: minutes,
        etaUpdatedAt: calculatedAt,
        etaExpiresAt: control.expiresAt,
      });
      try {
        const delivery = await internalPost('/realtime/v1/api/broadcast', {
          messages: [
            {
              topic: 'client-booking-eta:' + bookingId,
              event: 'eta',
              private: true,
              payload: estimate,
            },
          ],
        });
        if (!delivery.ok) throw new Error('eta_broadcast_failed');
      } catch {
        edgeLog.error('booking.eta_delivery_failed');
      }
      return json(estimate, 200);
    } catch {
      edgeLog.error('booking.eta_internal_error');
      return json({ error: 'internal_error' }, 500);
    }
  };
}
