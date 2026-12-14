import { isProductionEnvironment, isStagingEnvironment } from './env.ts';

const stagingMobileIdentity = {
  package: 'com.quicktrimr.staging',
  bundleIdentifier: 'com.quicktrimr.staging',
  scheme: 'quicktrimr-staging',
} as const;

const productionMobileIdentity = {
  package: 'com.quicktrimr',
  bundleIdentifier: 'com.quicktrimr',
  scheme: 'quicktrimr-production',
} as const;

export function getMobileReleaseIdentity() {
  if (isStagingEnvironment()) return stagingMobileIdentity;
  if (isProductionEnvironment()) return productionMobileIdentity;
  return undefined;
}

export function getMobileAppScheme(): string {
  return getMobileReleaseIdentity()?.scheme ?? 'quicktrimr';
}
