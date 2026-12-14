/// <reference types="node" />

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { load } from '@expo/env';

import brand from '../../packages/ui/src/theme/brand.json';

import { getMobileReleaseIdentity } from './src/lib/app-identity.ts';
import { isStagingEnvironment, mobileEnv } from './src/lib/env.ts';

import type { ConfigContext, ExpoConfig } from 'expo/config';

// Native metadata uses the same editable palette as the rendered app.
export default ({ config, projectRoot }: ConfigContext): ExpoConfig => {
  // Export resolves dynamic config before the CLI's normal env load.
  load(projectRoot);
  const releaseIdentity = getMobileReleaseIdentity();
  const localFirebaseClientFile = './google-services.json';
  return {
    ...config,
    name: isStagingEnvironment()
      ? `${brand.name} Staging`
      : (config.name ?? brand.name),
    slug: config.slug ?? 'quicktrimr',
    ...(releaseIdentity && { scheme: releaseIdentity.scheme }),
    icon: '../../packages/ui/assets/brand/app-icon.png',
    plugins: [
      ...(config.plugins ?? []),
      ['@stripe/stripe-react-native', {}],
      [
        'react-native-maps',
        {
          androidGoogleMapsApiKey: mobileEnv.googleMapsAndroidApiKey,
          iosGoogleMapsApiKey: mobileEnv.googleMapsIosApiKey,
        },
      ],
      [
        'expo-splash-screen',
        {
          image: '../../packages/ui/assets/brand/adaptive-icon.png',
          imageWidth: 160,
          backgroundColor: brand.palette.forest,
        },
      ],
    ],
    ios: {
      ...config.ios,
      ...(releaseIdentity && {
        bundleIdentifier: releaseIdentity.bundleIdentifier,
      }),
      entitlements: {
        ...config.ios?.entitlements,
        'keychain-access-groups': [
          '$(AppIdentifierPrefix)$(PRODUCT_BUNDLE_IDENTIFIER)',
        ],
      },
    },
    android: {
      ...config.android,
      ...(releaseIdentity && { package: releaseIdentity.package }),
      ...(!releaseIdentity &&
        !config.android?.googleServicesFile &&
        existsSync(resolve(projectRoot, localFirebaseClientFile)) && {
          googleServicesFile: localFirebaseClientFile,
        }),
      adaptiveIcon: {
        foregroundImage: '../../packages/ui/assets/brand/adaptive-icon.png',
        backgroundColor: brand.palette.forest,
      },
    },
  };
};
