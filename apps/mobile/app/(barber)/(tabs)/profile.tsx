import { BarberProfileHub } from '@/features/profiles/profile-hub';
import { useMobileSession } from '@/features/session/session-provider';

export default function BarberProfileTab() {
  const { userId } = useMobileSession();
  return userId ? <BarberProfileHub key={userId} userId={userId} /> : null;
}
