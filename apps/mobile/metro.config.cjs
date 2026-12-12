const { getSentryExpoConfig } = require('@sentry/react-native/metro');

module.exports = getSentryExpoConfig(__dirname, {
  enableSourceContextInDevelopment: false,
  includeWebReplay: false,
  injectReleaseForWeb: false,
});
