import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { ReviewStars } from '@/features/reviews/review-stars';
import { queryKeys } from '@/lib/query/query-keys';

import type { PublicProfileApi } from './public-profile-api';

export function PublicProfileReviews({
  userId,
  barberId,
  active,
  load,
}: {
  userId: string;
  barberId: string;
  active: boolean;
  load: PublicProfileApi['reviews'];
}) {
  const { typography } = useTheme();
  const [trail, setTrail] = useState<(string | null)[]>([null]);
  const cursor = trail.at(-1) ?? null;
  const query = useQuery({
    queryKey: queryKeys.publicProfiles.reviews(userId, barberId, cursor),
    queryFn: ({ signal }) => load(cursor, signal),
    enabled: active,
    staleTime: 0,
  });
  const page = query.data;
  const retry = () => {
    query.refetch().catch(() => undefined);
  };

  return (
    <View style={{ gap: spacing.md, paddingTop: spacing.md }}>
      <Text accessibilityRole="header" style={typography.editorial}>
        Client reviews
      </Text>
      {query.isError || query.fetchStatus === 'paused' ? (
        <ErrorState message="Could not load reviews." onRetry={retry} />
      ) : page === undefined ? (
        <LoadingState message="Loading reviews…" />
      ) : page === null ? (
        <EmptyState message="Reviews are unavailable." />
      ) : page.items.length === 0 ? (
        <EmptyState
          message={
            cursor === null
              ? 'Client reviews will appear here.'
              : 'No older reviews.'
          }
        />
      ) : (
        page.items.map((item) => (
          <Card key={item.id} variant="outlined" style={{ gap: spacing.sm }}>
            <ReviewStars rating={item.rating} />
            {item.text !== null ? (
              <Text selectable style={typography.body}>
                {item.text}
              </Text>
            ) : null}
          </Card>
        ))
      )}
      {cursor !== null ? (
        <Button
          label="Newer reviews"
          variant="secondary"
          onPress={() => setTrail((pages) => pages.slice(0, -1))}
        />
      ) : null}
      {page?.nextCursor && !query.isError ? (
        <Button
          label="Older reviews"
          variant="secondary"
          disabled={query.isFetching}
          onPress={() =>
            setTrail((pages) =>
              pages.at(-1) === page.nextCursor
                ? pages
                : [...pages, page.nextCursor],
            )
          }
        />
      ) : null}
    </View>
  );
}
