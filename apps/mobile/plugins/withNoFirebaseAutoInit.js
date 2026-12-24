const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

/**
 * With `google-services.json` in the build (`android.googleServicesFile`,
 * #184), Firebase's messaging library registers the installation with Google
 * at the app's first start, before the person was asked anything. Kumpa asks
 * for a push token only while the phone lets it notify (ADR-055 §9,
 * `registerPush`), and asking is what registers: `getExpoPushTokenAsync` reads
 * FirebaseMessaging's token, which is made on demand. So the manifest switches
 * the registration at start off, and with it analytics' collection, since
 * Firebase's documentation asks for both, though the build holds no analytics
 * library.
 */
const OFF = ["firebase_messaging_auto_init_enabled", "firebase_analytics_collection_enabled"];

module.exports = function withNoFirebaseAutoInit(config) {
  return withAndroidManifest(config, (mod) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    for (const name of OFF) {
      AndroidConfig.Manifest.addMetaDataItemToMainApplication(application, name, "false");
    }
    return mod;
  });
};
