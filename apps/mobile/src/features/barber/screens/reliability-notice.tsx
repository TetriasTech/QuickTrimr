import { Button, radius, spacing, useTheme } from '@quicktrimr/ui';
import { getStatusPresentation } from '@quicktrimr/ui/presentation';
import { barberReliabilityNoticeSchema } from '@quicktrimr/validation';
import { useQuery } from '@tanstack/react-query';
import { Text, View } from 'react-native';

import { useMobileSession } from '@/features/session/session-provider';
import { readOwnedRpc } from '@/lib/api/read-owned-rpc';
import { queryKeys } from '@/lib/query/query-keys';

const noticeDate = new Intl.DateTimeFormat('en-AU', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function useReliabilityNotice(focused: boolean) {
  const { supabase, userId } = useMobileSession();
  return useQuery({
    queryKey: queryKeys.availability.reliabilityNotice(userId ?? ''),
    enabled: Boolean(userId && focused),
    queryFn: async ({ signal }) => {
      if (!userId) throw new Error('Session changed.');
      const response = await readOwnedRpc(
        supabase,
        userId,
        'read_my_barber_reliability_notice',
        {},
        signal,
      );
      if (response.error) throw response.error;
      return barberReliabilityNoticeSchema.parse(response.data);
    },
  });
}

export function ReliabilityNotice({
  query,
}: {
  query: ReturnType<typeof useReliabilityNotice>;
}) {
  const { colors, typography } = useTheme();
  const notice = query.data;
  if (!notice && !query.isError && !query.isLoading) return null;
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderColor: colors.border,
        borderWidth: 1,
        borderRadius: radius.lg,
        padding: spacing.md,
        gap: spacing.sm,
      }}
    >
      <Text accessibilityRole="header" style={typography.headline}>
        Reliability update
      </Text>
      {notice ? (
        <>
          <Text style={typography.caption}>
            {noticeDate.format(new Date(notice.occurredAt))}
          </Text>
          {notice.level !== notice.previousLevel && (
            <Text style={typography.subhead}>
              {getStatusPresentation('reliability', notice.previousLevel).label}{' '}
              → {getStatusPresentation('reliability', notice.level).label}
            </Text>
          )}
          {notice.cooldownUntil !== notice.previousCooldownUntil && (
            <Text style={typography.caption}>
              {notice.cooldownUntil
                ? `Cooldown at the time of this update was set to end ${noticeDate.format(new Date(notice.cooldownUntil))}.`
                : 'The Available Now cooldown was cleared.'}
            </Text>
          )}
        </>
      ) : query.isLoading ? (
        <Text accessibilityRole="text" style={typography.caption}>
          Checking for updates…
        </Text>
      ) : null}
      {query.isError && (
        <Button
          label="Retry reliability update"
          variant="ghost"
          size="small"
          onPress={() => {
            query.refetch().catch(() => undefined);
          }}
        />
      )}
    </View>
  );
}
