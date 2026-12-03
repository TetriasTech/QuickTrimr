import * as Location from 'expo-location';

export class CurrentLocationError extends Error {
  constructor(
    message: string,
    readonly offerSettings = false,
  ) {
    super(message);
  }
}

// Bound a foreground sensor request, not a session/cooldown/booking deadline.
// An unavailable GPS must release the form for manual entry; late results are ignored.
export async function currentWorkingPoint({
  forAddressSearch = false,
}: { forAddressSearch?: boolean } = {}) {
  try {
    if (!(await Location.hasServicesEnabledAsync()))
      throw new CurrentLocationError(
        'Turn on Location Services on your device, then try again.',
      );
    let permission = await Location.getForegroundPermissionsAsync();
    if (!permission.granted && permission.canAskAgain)
      permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted)
      throw new CurrentLocationError(
        'Allow QuickTrimr to use your location, then try again.',
        !permission.canAskAgain,
      );
    return await readCurrentForegroundPoint(
      forAddressSearch ? Location.Accuracy.Balanced : Location.Accuracy.High,
    );
  } catch (error) {
    if (error instanceof CurrentLocationError) throw error;
    throw new CurrentLocationError(
      'Your device couldn’t get a location fix. Try again or search for an address.',
    );
  }
}

export async function readCurrentForegroundPoint(
  accuracy = Location.Accuracy.High,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const position = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Location unavailable')),
          10_000,
        );
      }),
    ]);
    return {
      type: 'gps' as const,
      lat: position.coords.latitude,
      lng: position.coords.longitude,
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
