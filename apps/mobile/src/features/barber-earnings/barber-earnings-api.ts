import {
  barberEarningsPageSchema,
  ownPayoutStatusSchema,
} from '@quicktrimr/validation';

import type { BarberEarningsPage } from '@quicktrimr/validation';
import type { SupabaseClient } from '@supabase/supabase-js';

export type EarningsCursor = BarberEarningsPage['nextCursor'];

export function barberEarningsApi(supabase: SupabaseClient, userId: string) {
  async function session(signal: AbortSignal) {
    const { data, error } = await supabase.auth.getSession();
    if (error || data.session?.user.id !== userId || signal.aborted)
      throw new Error('Session changed.');
    return data.session;
  }

  async function read(
    functionName: string,
    params: Record<string, string>,
    signal: AbortSignal,
  ): Promise<unknown> {
    const { access_token: token } = await session(signal);
    const { data, error, status } = await supabase
      .rpc(functionName, params)
      .setHeader('Authorization', `Bearer ${token}`)
      .abortSignal(signal);
    if (error)
      throw Object.assign(new Error('Unable to load earnings.'), { status });
    await session(signal);
    return data;
  }

  return {
    async history(cursor: EarningsCursor, signal: AbortSignal) {
      const result = barberEarningsPageSchema.parse(
        await read(
          'get_barber_earnings',
          cursor
            ? { p_before_created_at: cursor.createdAt, p_before_id: cursor.id }
            : {},
          signal,
        ),
      );
      if (!cursor && !result.summary)
        throw new Error('Earnings summary missing.');
      return result;
    },
    async payouts(cursor: string, signal: AbortSignal) {
      return ownPayoutStatusSchema.parse(
        await read('get_payout_status', { p_after_item: cursor }, signal),
      );
    },
  };
}

export type BarberEarningsApi = ReturnType<typeof barberEarningsApi>;
