import { schedulingWindow } from '@quicktrimr/domain';

import { DateTimeFields } from '@/components/date-time-fields';

import type { DiscoveryFilters } from '@quicktrimr/validation';

export function RequestedTimeField({
  serverNow,
  scheduling,
  value,
  error,
  onChange,
}: {
  serverNow: number;
  scheduling: DiscoveryFilters['scheduling'];
  value: string | null;
  error: string | null | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <DateTimeFields
      bounds={schedulingWindow(serverNow, scheduling)}
      labelPrefix="Requested"
      testIdPrefix="requested"
      hint="The barber confirms availability by accepting your request."
      value={value}
      error={error}
      onChange={onChange}
    />
  );
}
