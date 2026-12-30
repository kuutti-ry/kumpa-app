const { AndroidConfig, withAndroidManifest, withExpoPlist } = require("expo/config-plugins");

/**
 * Has the app take the certificate of the key that signed an update from the
 * update itself, and hold it to the root it was built with (ADR-087 §2): a
 * lost or leaked signing key is then replaced without a new store build.
 * expo-updates knows the setting and app.json has no field for it. Only
 * app.config.ts adds this plugin, and only to production's builds; the `root`
 * it passes is there for the fingerprint and nothing reads it.
 */
const IOS = "EXUpdatesCodeSigningIncludeManifestResponseCertificateChain";
const ANDROID = "expo.modules.updates.CODE_SIGNING_INCLUDE_MANIFEST_RESPONSE_CERTIFICATE_CHAIN";

module.exports = function withSignerCertificate(config) {
  const ios = withExpoPlist(config, (mod) => {
    mod.modResults[IOS] = true;
    return mod;
  });
  return withAndroidManifest(ios, (mod) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(application, ANDROID, "true");
    return mod;
  });
};
