import { useTheme } from '@quicktrimr/ui';
import { formatAudCents } from '@quicktrimr/ui/presentation';
import { Text } from 'react-native';

import type { BarberBookingSummary } from '@quicktrimr/validation';

export function BarberBookingMoney({
  booking,
}: {
  booking: BarberBookingSummary;
}) {
  const { typography } = useTheme();
  return (
    <>
      <Text style={typography.body}>
        Booked price {formatAudCents(booking.grossCents)}
      </Text>
      <Text style={typography.headline}>
        Original net {formatAudCents(booking.barberNetCents)}
      </Text>
    </>
  );
}
