'use server';

import {
  adminBarberReliabilityContextSchema,
  adminUpdateReliabilityStateRequestSchema,
  adminUpdateReliabilityStateResponseSchema,
  errorResponseSchema,
  postgresUuidSchema,
} from '@quicktrimr/validation';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { createVerifiedAdminReader } from '@/lib/auth/read-provider';

export async function readReliabilityContext(
  barberId: string,
  correctionId?: string,
) {
  const provider = await createVerifiedAdminReader();
  if (
    !postgresUuidSchema.safeParse(barberId).success ||
    (correctionId !== undefined &&
      !postgresUuidSchema.safeParse(correctionId).success)
  )
    return null;
  const response = await provider.rpc('admin_barber_reliability_context', {
    p_barber_id: barberId,
    p_corrected_event_id: correctionId ?? null,
  });
  if (response.status === 401 || response.error?.code === '42501')
    redirect('/login?reason=expired');
  const parsed = adminBarberReliabilityContextSchema.safeParse(response.data);
  return !response.error && parsed.success ? parsed.data : null;
}

export async function applyReliabilityChange(input: unknown) {
  const provider = await createVerifiedAdminReader();
  const parsed = adminUpdateReliabilityStateRequestSchema.safeParse(input);
  if (!parsed.success) return { status: 'invalid' } as const;
  const result = await provider.functions.invoke<unknown>(
    'admin-update-reliability-state',
    {
      body: parsed.data,
    },
  );
  if (result.error instanceof FunctionsHttpError) {
    const response = result.error.context as Response;
    if (response.status === 401 || response.status === 403)
      redirect('/login?reason=expired');
    const error = errorResponseSchema.safeParse(
      await response.json().catch(() => null),
    );
    if (error.success && error.data.error === 'suspension_not_eligible')
      return { status: 'below_threshold' } as const;
    if (response.status === 409 || response.status === 422)
      return { status: 'changed' } as const;
  }
  const receipt = adminUpdateReliabilityStateResponseSchema.safeParse(
    result.data,
  );
  if (
    result.error ||
    !receipt.success ||
    receipt.data.barberId !== parsed.data.barberId
  )
    return { status: 'unavailable' } as const;
  revalidatePath('/barbers');
  revalidatePath(`/barbers/${receipt.data.barberId}`);
  return { status: 'applied' } as const;
}
