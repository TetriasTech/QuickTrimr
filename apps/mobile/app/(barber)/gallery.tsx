import { barberGalleryMaxPhotos, barberPhotoLimits } from '@quicktrimr/shared';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { barberGallerySchema } from '@quicktrimr/validation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { File } from 'expo-file-system';
import { Stack } from 'expo-router';
import { Alert, Text } from 'react-native';

import { pickProfileJpeg } from '@/features/onboarding/pick-profile-jpeg';
import { invokeProfileMedia } from '@/features/profile-media/media-api';
import { PhotoTiles } from '@/features/profile-media/photo-tiles';
import { useMobileSession } from '@/features/session/session-provider';
import { EdgeFunctionError } from '@/lib/api/invoke-edge-function';
import { mobileEnv } from '@/lib/env';
import { queryKeys } from '@/lib/query/query-keys';

const route = 'upsert-barber-service/gallery';

function ManageGallery({ userId }: { userId: string }) {
  const { supabase } = useMobileSession();
  const { typography } = useTheme();
  const cache = useQueryClient();
  const queryKey = queryKeys.publicProfiles.gallery(userId, userId);
  const gallery = useQuery({
    queryKey,
    queryFn: async ({ signal }) =>
      barberGallerySchema.parse(
        await invokeProfileMedia(supabase, userId, route, {
          method: 'GET',
          signal,
        }),
      ),
  });
  const edit = useMutation({
    mutationFn: async (id: string | null) => {
      if (id)
        return invokeProfileMedia(supabase, userId, `${route}/${id}`, {
          method: 'DELETE',
        });
      const uri = await pickProfileJpeg(barberPhotoLimits.maxPixelsPerSide);
      if (!uri) return;
      const file = new File(uri);
      try {
        if (file.size > barberPhotoLimits.maxBytes)
          throw new Error('Photo is too large.');
        return await invokeProfileMedia(supabase, userId, route, {
          body: await file.arrayBuffer(),
        });
      } finally {
        file.delete();
      }
    },
    onSuccess: () => cache.invalidateQueries({ queryKey, exact: true }),
  });
  const photos = gallery.data?.photos ?? [];
  return (
    <Screen scroll edges={['right', 'bottom', 'left']}>
      <Card style={{ gap: spacing.md }}>
        <Text accessibilityRole="header" style={typography.editorial}>
          Show your work
        </Text>
        <Text style={typography.body}>
          Customers can see these photos on your barber profile.
        </Text>
        {gallery.isError ? (
          <ErrorState
            message="Could not load your gallery."
            onRetry={() => {
              gallery.refetch().catch(() => undefined);
            }}
          />
        ) : !gallery.data ? (
          <LoadingState message="Loading gallery…" />
        ) : photos.length === 0 ? (
          <EmptyState message="Add your first photo." />
        ) : (
          <PhotoTiles
            photos={photos.map(({ id, url }) => ({
              id,
              uri: new URL(url, mobileEnv.supabaseUrl).href,
            }))}
            label="gallery photo"
            disabled={edit.isPending}
            onRemove={(id) =>
              Alert.alert(
                'Remove this photo?',
                'It will disappear from your gallery.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Remove',
                    style: 'destructive',
                    onPress: () => edit.mutate(id),
                  },
                ],
              )
            }
          />
        )}
        {gallery.data ? (
          <>
            <Text style={typography.caption}>
              {photos.length} / {barberGalleryMaxPhotos} photos
            </Text>
            <Button
              label="Add photo"
              loading={edit.isPending}
              disabled={photos.length >= barberGalleryMaxPhotos}
              onPress={() => edit.mutate(null)}
            />
          </>
        ) : null}
        {edit.isError ? (
          <Text accessibilityRole="alert" style={typography.body}>
            {edit.error instanceof EdgeFunctionError &&
            edit.error.status === 409
              ? `Your gallery has reached ${barberGalleryMaxPhotos} photos.`
              : 'Could not save that change. Try again.'}
          </Text>
        ) : null}
      </Card>
    </Screen>
  );
}

export default function GalleryRoute() {
  const { userId } = useMobileSession();
  return (
    <>
      <Stack.Screen options={{ title: 'Gallery' }} />
      {userId ? <ManageGallery key={userId} userId={userId} /> : null}
    </>
  );
}
