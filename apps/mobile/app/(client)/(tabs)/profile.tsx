import { ClientProfileHub } from '@/features/profiles/profile-hub';
import { useMobileSession } from '@/features/session/session-provider';

export default function ClientProfileTab() {
  const { userId } = useMobileSession();
  return userId ? <ClientProfileHub key={userId} userId={userId} /> : null;
}
