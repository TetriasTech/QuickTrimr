import {
  barberPhotoLimits,
  barberServicePhotoBucket,
  barberServicePhotoPath,
} from '@quicktrimr/shared';
import {
  barberServiceCataloguePageSchema,
  postgresUuidSchema,
  type UpsertBarberServiceRequest,
} from '@quicktrimr/validation';
import { File } from 'expo-file-system';

import { invokeEdgeFunction } from '@/lib/api/invoke-edge-function';
import { supabaseEdgeTransport } from '@/lib/api/supabase-edge-transport';

import { SERVICE_CATALOGUE_PAGE_SIZE } from './service-catalogue';

import type { SupabaseClient } from '@supabase/supabase-js';

export { SERVICE_CATALOGUE_PAGE_SIZE } from './service-catalogue';
const select =
  'id,slug,displayName:display_name,description,displayOrder:display_order,minPriceCents:min_price_cents,maxPriceCents:max_price_cents,archivedAt:archived_at,services:barber_services(id,serviceCategoryId:service_category_id,priceCents:price_cents,archivedAt:archived_at)';

export function barberServicesApi(supabase: SupabaseClient, userId: string) {
  const photos = () => supabase.storage.from(barberServicePhotoBucket);
  async function session(signal?: AbortSignal) {
    const result = await supabase.auth.getSession();
    if (
      result.error ||
      result.data.session?.user.id !== userId ||
      signal?.aborted
    )
      throw new Error('Session changed.');
    return result.data.session;
  }
  return {
    async page(offset: number, signal: AbortSignal) {
      await session(signal);
      const result = await supabase
        .from('service_categories')
        .select(select)
        .is('archived_at', null)
        .eq('services.barber_id', userId)
        .order('display_order')
        .order('slug')
        .order('id')
        .range(offset, offset + SERVICE_CATALOGUE_PAGE_SIZE - 1)
        .abortSignal(signal);
      if (result.error) throw result.error;
      await session(signal);
      const page = barberServiceCataloguePageSchema.parse(result.data);
      const paths = page.flatMap(({ services }) =>
        services
          .filter((service) => service.archivedAt === null)
          .map((service) => barberServicePhotoPath(userId, service.id)),
      );
      if (!paths.length) return page;
      const { data } = await photos().createSignedUrls(
        paths,
        barberPhotoLimits.signedUrlSeconds,
      );
      await session(signal);
      const signed = new Map(
        data?.map(({ path, signedUrl }) => [path, signedUrl]),
      );
      return page.map((row) => ({
        ...row,
        services: row.services.map((service) => {
          const photoUrl = signed.get(
            barberServicePhotoPath(userId, service.id),
          );
          return photoUrl ? { ...service, photoUrl } : service;
        }),
      }));
    },
    async uploadPhoto(serviceId: string, uri: string) {
      const current = await session();
      const id = postgresUuidSchema.parse(serviceId);
      const { data, error } = await supabase.functions.invoke<{
        serviceId: string;
      }>(`upsert-barber-service/photo/${id}`, {
        headers: {
          Authorization: `Bearer ${current.access_token}`,
          'Content-Type': 'image/jpeg',
        },
        body: await new File(uri).arrayBuffer(),
      });
      await session();
      if (error || data?.serviceId !== id)
        throw new Error('Service photo could not be saved.');
      const result = await photos().createSignedUrl(
        barberServicePhotoPath(userId, id),
        barberPhotoLimits.signedUrlSeconds,
      );
      await session();
      return result.data?.signedUrl ?? uri;
    },
    async upsert(input: UpsertBarberServiceRequest) {
      const current = await session();
      const result = await invokeEdgeFunction(
        supabaseEdgeTransport(supabase, current.access_token),
        'upsert-barber-service',
        input,
      );
      await session();
      if (result.serviceCategoryId !== input.serviceCategoryId)
        throw new Error('Unexpected service response.');
      return result;
    },
    async archive(serviceId: string) {
      const current = await session();
      const result = await invokeEdgeFunction(
        supabaseEdgeTransport(supabase, current.access_token),
        'archive-barber-service',
        { serviceId },
      );
      await session();
      if (result.id !== serviceId)
        throw new Error('Unexpected service response.');
      return result;
    },
  };
}
