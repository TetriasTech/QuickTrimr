import { Button, Card, useTheme } from '@quicktrimr/ui';
import { focusManager } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';

import { readCurrentForegroundPoint } from '@/features/locations/current-working-point';

import type { BarberBookingsApi } from './barber-bookings-api';
import type { ContractResponse } from '@quicktrimr/validation';

type Estimate = Extract<ContractResponse<'update-eta'>, { etaMinutes: number }>;

export function BarberEtaCard({
  api,
  bookingId,
  refreshRevision,
  permission,
  onShare,
  onConsumePermission,
}: {
  api: BarberBookingsApi['eta'];
  bookingId: string;
  refreshRevision: number;
  permission: 'pending' | 'granted' | 'denied' | null;
  onShare: () => Promise<void>;
  onConsumePermission: () => void;
}) {
  const { typography } = useTheme();
  const foreground = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [sharing, setSharing] = useState(false);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const active = new AbortController();
    foreground.current = active;
    return () => {
      active.abort();
      foreground.current = null;
      api({ bookingId, action: 'pause' }).catch(() => undefined);
    };
  }, [api, bookingId]);

  const update = useCallback(
    async (action: 'start' | 'prepare' | 'stop') => {
      const signal = foreground.current?.signal;
      const inUse = () => signal && !signal.aborted && focusManager.isFocused();
      if (!inUse() || busy.current) return;
      busy.current = true;
      setWorking(true);
      setEstimate(null);
      setMessage(null);
      try {
        if (action === 'start') onConsumePermission();
        const control = await api({ bookingId, action }, signal);
        if (!inUse() || control.etaMinutes !== null) return;
        setSharing(control.sharing);
        if (!control.samplePermit) return;

        const permission = await Location.getForegroundPermissionsAsync();
        if (!inUse()) return;
        if (!permission.granted) {
          const stopped = await api({ bookingId, action: 'stop' }, signal);
          if (inUse() && stopped.etaMinutes === null)
            setSharing(stopped.sharing);
          return;
        }
        const { lat, lng } = await readCurrentForegroundPoint();
        if (!inUse()) return;
        const result = await api(
          {
            bookingId,
            action: 'sample',
            samplePermit: control.samplePermit,
            lat,
            lng,
          },
          signal,
        );
        if (!inUse()) return;
        if (result.etaMinutes === null) setSharing(result.sharing);
        else if (Date.parse(result.etaExpiresAt) > Date.now())
          setEstimate(result);
      } catch {
        if (inUse() && action === 'stop')
          setMessage('Could not stop ETA sharing. Try again.');
      } finally {
        busy.current = false;
        if (inUse()) setWorking(false);
      }
    },
    [api, bookingId, onConsumePermission],
  );

  const lastRefresh = useRef<number | null>(null);
  useEffect(() => {
    if (working || permission === 'pending') return;
    if (permission === 'granted') {
      lastRefresh.current = refreshRevision;
      update('start').catch(() => undefined);
    } else if (lastRefresh.current !== refreshRevision) {
      lastRefresh.current = refreshRevision;
      update('prepare').catch(() => undefined);
    }
  }, [update, refreshRevision, permission, working]);

  useEffect(() => {
    if (!estimate) return;
    // Display expiry only. The server owns routing cadence and authorization.
    const expiry = setTimeout(
      () => setEstimate(null),
      Math.max(0, Date.parse(estimate.etaExpiresAt) - Date.now()),
    );
    return () => clearTimeout(expiry);
  }, [estimate]);

  return (
    <Card variant="outlined">
      <Text accessibilityRole="header" style={typography.headline}>
        Arrival estimate
      </Text>
      {estimate ? (
        <>
          <Text style={typography.body}>{estimate.etaMinutes} min</Text>
          <Text style={typography.caption}>
            Updated{' '}
            {new Date(estimate.etaUpdatedAt).toLocaleTimeString([], {
              hour: 'numeric',
              minute: '2-digit',
            })}
          </Text>
          <Text style={typography.body}>Google Maps</Text>
        </>
      ) : (
        <Text style={typography.body}>ETA unavailable.</Text>
      )}
      {sharing ? null : (
        <Text style={typography.body}>
          Share an arrival estimate while this booking is open. Your client sees
          the estimate only. QuickTrimr uses your current location to calculate
          it.
        </Text>
      )}
      {message || permission === 'denied' ? (
        <Text accessibilityRole="alert" style={typography.body}>
          {message ?? 'Location permission is needed to share an ETA.'}
        </Text>
      ) : null}
      <Button
        label={sharing ? 'Stop sharing ETA' : 'Share ETA'}
        variant="secondary"
        disabled={working || permission === 'pending'}
        onPress={() =>
          (sharing ? update('stop') : onShare()).catch(() => undefined)
        }
      />
    </Card>
  );
}
