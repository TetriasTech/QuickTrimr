import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

// The SDK reuses channels by topic until the previous unsubscribe finishes.
const closingByClient = new WeakMap<
  SupabaseClient,
  Map<string, Promise<void>>
>();

export function watchPrivateBroadcast(
  supabase: SupabaseClient,
  topic: string,
  handlers: Record<string, (payload: unknown) => void>,
  onConnection: (connected: boolean) => void,
) {
  const closing =
    closingByClient.get(supabase) ?? new Map<string, Promise<void>>();
  closingByClient.set(supabase, closing);
  let active = true;
  let connected = false;
  let channel: RealtimeChannel | undefined;

  async function open() {
    await closing.get(topic);
    if (!active) return;
    if (
      supabase.getChannels().some((item) => item.topic === `realtime:${topic}`)
    ) {
      onConnection(false);
      return;
    }
    const subscription = supabase.channel(topic, { config: { private: true } });
    channel = subscription;
    for (const [event, handle] of Object.entries(handlers)) {
      subscription.on('broadcast', { event }, ({ payload }) => {
        if (active && connected) handle(payload);
      });
    }
    subscription.subscribe((state) => {
      if (!active) return;
      connected = state === 'SUBSCRIBED';
      onConnection(connected);
    });
  }

  open().catch(() => {
    if (active) onConnection(false);
  });
  return () => {
    active = false;
    if (!channel) return;
    const removal = supabase.removeChannel(channel).then(
      () => undefined,
      () => undefined,
    );
    closing.set(topic, removal);
    removal
      .then(() => {
        if (closing.get(topic) === removal) closing.delete(topic);
      })
      .catch(() => undefined);
  };
}
