// Delay loading the native module until a linked development or release build needs it.
export function loadPushNotifications() {
  return import('expo-notifications');
}
