import 'server-only';

import {
  adminFinancialDetailQuery,
  adminFinancialDetailSchema,
  adminFinancialEarningFilters,
  adminFinancialListSchema,
  adminFinancialPaymentFilters,
} from '@quicktrimr/validation';
import { notFound, redirect } from 'next/navigation';

import { createVerifiedAdminReader } from '@/lib/auth/read-provider';

import type { AdminFinancialKind } from '@quicktrimr/validation';

type SearchParams = Record<string, string | string[] | undefined>;

function parseAud(value: string | string[] | undefined) {
  if (value === undefined || value === '') return undefined;
  const match =
    typeof value === 'string' && /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(value);
  if (!match || !match[1]) return NaN;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

export async function readFinancialList(
  kind: AdminFinancialKind,
  raw: SearchParams,
) {
  const provider = await createVerifiedAdminReader();
  const { minGross, maxGross, ...other } = raw;
  const input = Object.fromEntries(
    Object.entries(other).filter(([, value]) => value !== ''),
  );
  const parsed =
    kind === 'payments'
      ? adminFinancialPaymentFilters.safeParse({
          ...input,
          minGrossCents: parseAud(minGross),
          maxGrossCents: parseAud(maxGross),
        })
      : adminFinancialEarningFilters.safeParse(
          raw.minGross || raw.maxGross ? raw : input,
        );
  if (!parsed.success) return { status: 'invalid' } as const;
  const response = await provider.rpc('admin_list_financial_records', {
    p_kind: kind,
    p_query: parsed.data,
  });
  if (response.status === 401 || response.error?.code === '42501')
    redirect('/login?reason=expired');
  if (response.error?.code === 'PT422') return { status: 'invalid' } as const;
  const list = adminFinancialListSchema.safeParse(response.data);
  if (response.error || !list.success || list.data.kind !== kind)
    return { status: 'unavailable' } as const;
  return { status: 'ready', list: list.data } as const;
}

export async function readFinancialDetail(
  kind: AdminFinancialKind,
  reference: string,
  raw: SearchParams,
) {
  const provider = await createVerifiedAdminReader();
  const parsed = adminFinancialDetailQuery.safeParse({ ...raw, reference });
  if (!parsed.success) return { status: 'invalid' } as const;
  const { section, cursor, refund } = parsed.data;
  const response = await provider.rpc('admin_get_financial_record', {
    p_kind: kind,
    p_reference: reference,
    p_section: section ?? 'refunds',
    p_cursor: cursor ?? null,
    p_refund: refund ?? null,
  });
  if (response.status === 401 || response.error?.code === '42501')
    redirect('/login?reason=expired');
  if (response.error?.code === 'PT404') notFound();
  if (response.error?.code === 'PT422') return { status: 'invalid' } as const;
  const detail = adminFinancialDetailSchema.safeParse(response.data);
  if (response.error || !detail.success || detail.data.kind !== kind)
    return { status: 'unavailable' } as const;
  return { status: 'ready', detail: detail.data } as const;
}

export type FinancialListResult = Awaited<ReturnType<typeof readFinancialList>>;
export type FinancialDetailResult = Awaited<
  ReturnType<typeof readFinancialDetail>
>;
