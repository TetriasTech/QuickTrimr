import { isStagingEnvironment } from './env.ts';

export const stagingMobileIdentity = {
  package: 'com.quicktrimr.staging',
  bundleIdentifier: 'com.quicktrimr.staging',
  scheme: 'quicktrimr-staging',
} as const;

export function getMobileAppScheme(): string {
  return isStagingEnvironment() ? stagingMobileIdentity.scheme : 'quicktrimr';
}
