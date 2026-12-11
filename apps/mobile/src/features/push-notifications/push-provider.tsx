import {
  BOOKING_PUSH_CHANNEL,
  BOOKING_REQUEST_RECEIVED_SIGNAL,
} from '@quicktrimr/shared';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { AppState, Platform } from 'react-native';

import { useMobileSession } from '@/features/session/session-provider';
import { requireOwnedSession } from '@/lib/api/read-owned-rpc';

import { readPushConsent, savePushConsent } from './push-installation';
import { loadPushNotifications } from './push-native';
import { registerPushDevice, signOutPushDevice } from './push-registration';

import type { DevicePushToken, EventSubscription } from 'expo-notifications';
import type { PropsWithChildren } from 'react';

type Status =
  'checking' | 'offer' | 'enabling' | 'enabled' | 'denied' | 'error';
type Registration = { userId: string; status: Status };
type PushContextValue = {
  status: Status | 'unavailable';
  enable: () => void;
  signOut: () => Promise<void>;
};

const PushContext = createContext<PushContextValue | null>(null);

export function PushNotificationProvider({ children }: PropsWithChildren) {
  const { supabase, state, userId } = useMobileSession();
  const configuredProjectId: unknown =
    Constants.easConfig?.projectId ??
    Constants.expoConfig?.extra?.eas?.projectId;
  const projectId =
    typeof configuredProjectId === 'string' ? configuredProjectId : '';
  const enabledUser =
    state.status === 'signed-in' &&
    state.onboardingComplete &&
    Platform.OS !== 'web' &&
    Constants.executionEnvironment !== ExecutionEnvironment.StoreClient &&
    projectId
      ? userId
      : null;

  const [registration, setRegistration] = useState<Registration>();
  const lifecycle = useRef<AbortController | null>(null);
  const registered = useRef<AbortSignal | null>(null);
  const queued = useRef(Promise.resolve());

  const refresh = useCallback(
    (interactive: boolean, devicePushToken?: DevicePushToken) => {
      const signal = lifecycle.current?.signal;
      if (!enabledUser || !signal || signal.aborted) return;
      const setStatus = (status: Status) => {
        if (!signal.aborted) setRegistration({ userId: enabledUser, status });
      };
      if (interactive) setStatus('enabling');
      queued.current = queued.current
        .then(async () => {
          if (signal.aborted) return;
          if (!interactive && (await readPushConsent()) !== enabledUser) {
            setStatus('offer');
            return;
          }

          const { access_token: accessToken } = await requireOwnedSession(
            supabase,
            enabledUser,
            signal,
          );
          const notifications = await loadPushNotifications();
          if (signal.aborted) return;
          if (Platform.OS === 'android' && registered.current !== signal) {
            await notifications.setNotificationChannelAsync(
              BOOKING_PUSH_CHANNEL,
              {
                name: 'Booking updates',
                importance: notifications.AndroidImportance.DEFAULT,
              },
            );
          }
          let permission = await notifications.getPermissionsAsync();
          if (interactive) {
            await savePushConsent(enabledUser);
            if (
              !permission.granted &&
              permission.canAskAgain &&
              !signal.aborted
            ) {
              permission = await notifications.requestPermissionsAsync();
            }
          }
          if (!permission.granted) {
            registered.current = null;
            setStatus('denied');
            return;
          }
          if (signal.aborted) return;
          if (
            !interactive &&
            !devicePushToken &&
            registered.current === signal
          ) {
            setStatus('enabled');
            return;
          }
          const token = await notifications.getExpoPushTokenAsync({
            projectId,
            ...(devicePushToken && { devicePushToken }),
          });
          await registerPushDevice(supabase, accessToken, token.data, signal);
          if (!signal.aborted) registered.current = signal;
          setStatus('enabled');
        })
        .catch(() => setStatus('error'));
    },
    [enabledUser, projectId, supabase],
  );

  useEffect(() => {
    if (!enabledUser) return;
    const controller = new AbortController();
    lifecycle.current = controller;
    queued.current = Promise.resolve();
    refresh(false);
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh(false);
    });
    let tokens: EventSubscription | undefined;
    loadPushNotifications()
      .then((notifications) => {
        if (!controller.signal.aborted)
          tokens = notifications.addPushTokenListener((token) =>
            refresh(false, token),
          );
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setRegistration({ userId: enabledUser, status: 'error' });
      });
    return () => {
      controller.abort();
      foreground.remove();
      tokens?.remove();
    };
  }, [enabledUser, refresh]);

  return (
    <PushContext
      value={{
        status: !enabledUser
          ? 'unavailable'
          : registration?.userId === enabledUser
            ? registration.status
            : 'checking',
        enable: () => refresh(true),
        signOut: () => {
          // Stop local refreshes before the server records the sign-out barrier.
          lifecycle.current?.abort();
          setRegistration(undefined);
          return signOutPushDevice(supabase);
        },
      }}
    >
      {children}
    </PushContext>
  );
}

export function usePushNotifications() {
  return use(PushContext);
}

export function useBookingRequestPush(focused: boolean, onRequest: () => void) {
  const enabled = usePushNotifications()?.status === 'enabled';
  useEffect(() => {
    if (!focused || !enabled) return;
    const lifetime = new AbortController();
    let received: EventSubscription | undefined;
    loadPushNotifications()
      .then((notifications) => {
        if (lifetime.signal.aborted) return;
        received = notifications.addNotificationReceivedListener(
          ({ request }) => {
            if (request.content.data?.event === BOOKING_REQUEST_RECEIVED_SIGNAL)
              onRequest();
          },
        );
      })
      .catch(() => {
        // The existing focus/foreground refresh still works without push.
      });
    return () => {
      lifetime.abort();
      received?.remove();
    };
  }, [focused, enabled, onRequest]);
}
