import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const installationKey = 'quicktrimr.push.installation';
const consentKey = 'quicktrimr.push.consent';
let creatingInstallation: Promise<string> | undefined;

export function readPushInstallation() {
  if (Platform.OS === 'web') return Promise.resolve(null);
  return creatingInstallation ?? SecureStore.getItemAsync(installationKey);
}

export function ensurePushInstallation() {
  creatingInstallation ??= (async () => {
    const previous = await SecureStore.getItemAsync(installationKey);
    if (previous) return previous;
    const id = randomUUID();
    await SecureStore.setItemAsync(installationKey, id);
    return id;
  })().finally(() => {
    creatingInstallation = undefined;
  });
  return creatingInstallation;
}

export function readPushConsent() {
  return SecureStore.getItemAsync(consentKey);
}

export function savePushConsent(userId: string) {
  return SecureStore.setItemAsync(consentKey, userId);
}
