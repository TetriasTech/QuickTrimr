import {
  BOOKING_PUSH_CHANNEL,
  BOOKING_REQUEST_RECEIVED_SIGNAL,
} from '@quicktrimr/shared';
import { postgresUuidSchema } from '@quicktrimr/validation';
import { z } from 'zod';

const copy = {
  request_received: 'A new booking request is ready to review.',
  request_accepted: 'Your booking request was accepted.',
  request_declined: 'Your booking request was declined.',
  request_expired: 'Your booking request expired.',
  request_cancelled: 'A booking or request was cancelled.',
  capture_confirmed: 'A booking payment was confirmed.',
  capture_failed: 'A booking is waiting for a payment update.',
  on_the_way: 'Your barber is on the way.',
  completion_prompt:
    'Your barber marked the service complete. Review it in QuickTrimr.',
  final_warning: 'Action needed. Review the service outcome in QuickTrimr.',
  service_completed: 'A service was marked complete.',
  dispute_opened: 'A booking dispute was opened.',
  dispute_resolved: 'A booking dispute was resolved.',
  review_prompt: 'You can leave a review for a booking.',
  balance_changed: 'Your QuickTrimr balance was updated.',
  payout_updated: 'Your payout status changed.',
  payout_attention: 'Check QuickTrimr for your payout status and next steps.',
  reliability_updated: 'Your QuickTrimr standing was updated.',
} as const;

export const pushKind = z.enum(
  Object.keys(copy) as [keyof typeof copy, ...(keyof typeof copy)[]],
);

export function pushMessage(input: {
  token: string;
  kind: z.infer<typeof pushKind>;
  expiresAt: number;
}) {
  return {
    to: input.token,
    title: 'QuickTrimr',
    body: copy[input.kind],
    channelId: BOOKING_PUSH_CHANNEL,
    expiration: input.expiresAt,
    ...(input.kind === 'request_received' && {
      data: { event: BOOKING_REQUEST_RECEIVED_SIGNAL },
    }),
  };
}

type ResultState =
  | 'accepted'
  | 'retry'
  | 'invalid'
  | 'failed'
  | 'unknown'
  | 'skipped'
  | 'handed_off'
  | 'receipt_pending';

export type PushResult = { id: string; state: ResultState; ticket_id?: string };

const ticketSchema = z.object({
  status: z.literal('ok'),
  id: postgresUuidSchema,
});
const receiptSchema = z.object({ status: z.literal('ok') });
const errorSchema = z.object({
  status: z.literal('error'),
  details: z.object({ error: z.string() }),
});
const sendResponseSchema = z.object({ data: z.array(z.unknown()) });
const receiptResponseSchema = z.object({
  data: z.record(z.string(), z.unknown()),
});

function errorState(raw: unknown): ResultState | null {
  const error = errorSchema.safeParse(raw);
  if (!error.success) return null;
  switch (error.data.details.error) {
    case 'DeviceNotRegistered':
      return 'invalid';
    case 'MessageRateExceeded':
      return 'retry';
    default:
      return 'failed';
  }
}

export function expoPushProvider(fetcher: typeof fetch, accessToken?: string) {
  function request(endpoint: 'send' | 'getReceipts', body: unknown) {
    return fetcher('https://exp.host/--/api/v2/push/' + endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken && { Authorization: 'Bearer ' + accessToken }),
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
  }

  return {
    async send(
      items: { id: string; message: ReturnType<typeof pushMessage> }[],
    ): Promise<PushResult[]> {
      if (items.length === 0) return [];
      const report = (state: ResultState) =>
        items.map(({ id }) => ({ id, state }));
      try {
        const response = await request(
          'send',
          items.map(({ message }) => message),
        );
        if (response.status === 429) return report('retry');
        if (!response.ok)
          return report(response.status >= 500 ? 'unknown' : 'failed');
        const { data } = sendResponseSchema.parse(await response.json());
        if (data.length !== items.length) return report('unknown');
        return items.map(({ id }, index) => {
          const ticket = ticketSchema.safeParse(data[index]);
          return ticket.success
            ? { id, state: 'accepted', ticket_id: ticket.data.id }
            : { id, state: errorState(data[index]) ?? 'unknown' };
        });
      } catch {
        // A lost response can follow a successful submission. Expo has no
        // application idempotency key to make replay safe.
        return report('unknown');
      }
    },
    async receipts(
      items: { id: string; ticketId: string }[],
    ): Promise<PushResult[]> {
      if (items.length === 0) return [];
      try {
        const response = await request('getReceipts', {
          ids: items.map(({ ticketId }) => ticketId),
        });
        if (!response.ok) throw new Error('Expo receipt query failed');
        const { data } = receiptResponseSchema.parse(await response.json());
        return items.map(({ id, ticketId }) => {
          const receipt = data[ticketId];
          return {
            id,
            state: receiptSchema.safeParse(receipt).success
              ? 'handed_off'
              : (errorState(receipt) ?? 'receipt_pending'),
          };
        });
      } catch {
        return items.map(({ id }) => ({ id, state: 'receipt_pending' }));
      }
    },
  };
}
