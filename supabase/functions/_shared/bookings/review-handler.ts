import { bookingReviewEligibility } from '@quicktrimr/domain';
import {
  bookingStatusSchema,
  clientBookingDetailSchema,
  clientBookingPageSchema,
  CONTRACTS,
  disputeStatusSchema,
  postgresUuidSchema,
  savedReviewSchema,
} from '@quicktrimr/validation';
import { z } from 'zod';

import { edgeLog } from '../logging/context.ts';
import { loggedFetch } from '../logging/transport.ts';
import { json } from '../responses/json.mts';

import type { supabaseRuntimeConfig } from '../services/runtime-config.ts';

const facts = z.strictObject({
  bookingStatus: bookingStatusSchema,
  fullyRefunded: z.boolean(),
  disputeStatus: disputeStatusSchema.nullable(),
  resolvedAt: z.int().nullable(),
  completionReason: z.string().nullable(),
  completedAt: z.int().nullable(),
});
const reviewState = z.strictObject({
  facts,
  reviewId: postgresUuidSchema.nullable(),
});
const evaluationClock = { windowDays: z.int().positive(), serverNow: z.int() };
const submissionState = reviewState.extend({
  ...evaluationClock,
  clientId: postgresUuidSchema,
});
const viewState = z.strictObject({
  ...evaluationClock,
  value: z.unknown(),
  states: z.record(postgresUuidSchema, reviewState),
  savedReview: savedReviewSchema.nullable().optional(),
});
const stale = z.strictObject({ stale: z.literal(true) });
const conflicts = new Set(['review_window_closed', 'review_already_exists']);

type ReviewOperation =
  'create-review' | 'update-review-admin-visibility' | 'read-client-bookings';

export type ReviewAttachmentSupport = {
  read: (request: Request) => Promise<{ body: unknown; files: File[] } | null>;
  prepare: (
    clientId: string,
    files: File[],
    publishAuthor: boolean,
  ) => Promise<{
    photoIds: string[];
    avatarId: string | null;
    discard: () => Promise<void>;
  } | null>;
};

class ReviewRpcRejection extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function reviewDeadline(instant: number | null) {
  if (instant === null) return null;
  const milliseconds = Math.floor(instant / 1000);
  const remainder = String(instant - milliseconds * 1000).padStart(3, '0');
  return new Date(milliseconds).toISOString().replace('Z', remainder + 'Z');
}

export function reviewHandler(
  operation: ReviewOperation,
  {
    supabaseUrl,
    anonKey,
    serviceRoleKey,
  }: ReturnType<typeof supabaseRuntimeConfig>,
  media?: ReviewAttachmentSupport,
) {
  async function rpc(name: string, authorization: string, parameters: object) {
    const response = await loggedFetch(
      new URL('/rest/v1/rpc/' + name, supabaseUrl),
      {
        method: 'POST',
        headers: {
          apikey: anonKey,
          authorization,
          'content-type': 'application/json',
        },
        body: JSON.stringify(parameters),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      },
    );
    const raw: unknown = await response.json();
    if (response.ok) return raw;
    const { message } = z.object({ message: z.string() }).parse(raw);
    throw new ReviewRpcRejection(response.status, message);
  }

  return async (request: Request) => {
    if (request.method !== 'POST')
      return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
    const authorization = request.headers.get('authorization');
    if (!authorization || !/^Bearer [^\s,]+$/i.test(authorization))
      return json({ error: 'unauthenticated' }, 401);

    const form = media
      ? await media.read(request)
      : {
          body: (await request.json().catch(() => null)) as unknown,
          files: [],
        };
    if (!form)
      return json(
        {
          error: 'validation_failed',
          fields: { photos: 'Check the photo format, count and size.' },
        },
        422,
      );
    const { body, files } = form;
    let attachments: Awaited<ReturnType<ReviewAttachmentSupport['prepare']>> =
      null;
    let awaitingCommit = false;
    try {
      if (operation === 'create-review') {
        const { requestSchema, responseSchema } = CONTRACTS[operation];
        const input = requestSchema.parse(body);
        // PostgREST verifies the caller JWT and ownership before returning the
        // client identity and facts. Only the trusted Edge runtime commits.
        for (let attempt = 0; attempt < 2; attempt++) {
          const state = submissionState.parse(
            await rpc('read_booking_review_state', authorization, {
              p_booking_id: input.bookingId,
            }),
          );
          if (state.reviewId) {
            await attachments?.discard();
            return json({ error: 'review_already_exists' }, 409);
          }
          const eligibility = bookingReviewEligibility(
            state.facts,
            state.windowDays,
            state.serverNow,
          );
          if (eligibility.conflict) {
            await attachments?.discard();
            return json({ error: eligibility.conflict }, 409);
          }
          if (media && !attachments && (files.length || input.publishAuthor)) {
            attachments = await media.prepare(
              state.clientId,
              files,
              input.publishAuthor === true,
            );
            if (!attachments)
              return json(
                {
                  error: 'validation_failed',
                  fields: { photos: 'Choose valid JPEG photos.' },
                },
                422,
              );
          }
          awaitingCommit = Boolean(attachments);
          const result = await rpc(
            attachments
              ? 'commit_booking_review_media'
              : 'commit_booking_review',
            'Bearer ' + serviceRoleKey,
            {
              p_client_id: state.clientId,
              p_booking_id: input.bookingId,
              p_rating: input.rating,
              p_text: input.text ?? null,
              p_facts: state.facts,
              p_window_days: state.windowDays,
              p_deadline: eligibility.deadline,
              ...(attachments
                ? {
                    p_photo_ids: attachments.photoIds,
                    p_avatar_id: attachments.avatarId,
                    p_publish: input.publishAuthor === true,
                  }
                : {}),
            },
          );
          if (!stale.safeParse(result).success)
            return json(responseSchema.parse(result), 200);
          awaitingCommit = false;
        }
        throw new Error('Review eligibility changed on both attempts.');
      }

      if (operation === 'update-review-admin-visibility') {
        const { requestSchema, responseSchema } = CONTRACTS[operation];
        const input = requestSchema.parse(body);
        const result = await rpc(
          'update_review_admin_visibility',
          authorization,
          {
            p_review_id: input.reviewId,
            p_visible: input.visible,
            p_reason: input.reason.trim(),
          },
        );
        return json(responseSchema.parse(result), 200);
      }

      const { requestSchema, responseSchema } = CONTRACTS[operation];
      const input = requestSchema.parse(body);
      const includeSavedReview =
        'bookingId' in input && input.includeReviewDetails;
      const state = viewState.parse(
        await rpc('read_client_bookings_with_review_facts', authorization, {
          p_booking_id: 'bookingId' in input ? input.bookingId : null,
          p_segment: 'segment' in input ? input.segment : null,
          p_cursor: 'cursor' in input ? (input.cursor ?? null) : null,
          ...(includeSavedReview ? { p_include_saved_review: true } : {}),
        }),
      );
      const addReview = <T extends { id: string; kind: 'request' | 'booking' }>(
        item: T,
      ) => {
        if (item.kind === 'request')
          return {
            ...item,
            review: { eligible: false, deadline: null, reviewId: null },
          };
        const itemState = state.states[item.id];
        if (!itemState) throw new Error('Missing owned booking review facts.');
        const eligibility = bookingReviewEligibility(
          itemState.facts,
          state.windowDays,
          state.serverNow,
        );
        return {
          ...item,
          review: {
            eligible:
              eligibility.conflict === null && itemState.reviewId === null,
            deadline: reviewDeadline(eligibility.deadline),
            reviewId: itemState.reviewId,
          },
        };
      };
      const reviewClock = input.includeReviewDetails
        ? { reviewServerNow: reviewDeadline(state.serverNow) }
        : {};
      if ('bookingId' in input) {
        const booking = addReview(clientBookingDetailSchema.parse(state.value));
        return json(
          responseSchema.parse({
            ...reviewClock,
            booking: {
              ...booking,
              ...(includeSavedReview
                ? { savedReview: state.savedReview ?? null }
                : {}),
            },
          }),
          200,
        );
      }
      const page = clientBookingPageSchema.parse(state.value);
      return json(
        responseSchema.parse({
          ...reviewClock,
          page: { ...page, items: page.items.map(addReview) },
        }),
        200,
      );
    } catch (error) {
      // Keep objects when an ambiguous response could have committed the review.
      if (
        !awaitingCommit ||
        (error instanceof ReviewRpcRejection && error.status < 500)
      )
        await attachments?.discard();
      // Input errors are handled below with the original request schema. A
      // malformed downstream response is an internal failure.
      if (error instanceof z.ZodError) {
        const parsed = CONTRACTS[operation].requestSchema.safeParse(body);
        if (!parsed.success) {
          const fields: Record<string, string> = {};
          for (const issue of parsed.error.issues)
            fields[String(issue.path[0] ?? '_request')] ??= issue.message;
          return json({ error: 'validation_failed', fields }, 422);
        }
      }
      if (error instanceof ReviewRpcRejection) {
        if (error.status === 401)
          return json({ error: 'unauthenticated' }, 401);
        if (error.status === 403) return json({ error: 'forbidden' }, 403);
        if (
          error.status === 404 &&
          ['booking_not_found', 'not_found'].includes(error.message)
        )
          return json({ error: 'not_found' }, 404);
        if (error.status === 409 && conflicts.has(error.message))
          return json({ error: error.message }, 409);
        if (error.status === 422 && error.message === 'invalid_booking_cursor')
          return json(
            {
              error: 'validation_failed',
              fields: { cursor: 'Choose a valid booking cursor.' },
            },
            422,
          );
      }
      edgeLog.error(`reviews.${operation}_internal_error`);
      return json({ error: 'internal_error' }, 500);
    }
  };
}
