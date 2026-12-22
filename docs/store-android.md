# Android Google Play release preparation

Use the same release commit and public version as iOS. Android has its own increasing `versionCode` and upload key. [Paired store release process](releasing.md#coordinate-ios-and-android-store-releases)

## Verified build status

The published 0.10.29 development artifacts are a debug APK for sideload testing and an unsigned AAB from `b4e1690`. The Android build receipt and SHA-256 hashes match the release manifest. The package ID is `com.thepropervolume.karaoke`, the version code is `1029`, and the target is API 36, which meets Google's current target for phone app submissions. An authenticated Play Console app record, upload-key enrollment, and device installs from a Play track have yet to be verified. [Android build receipt](https://release.thepropervolume.com/booth/v0.10.29/Proper-Karaoke-Booth-0.10.29-android-build.json) · [Google target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878)

Run **Verify paired mobile store candidate** on the exact commit that will go to both stores. **Verify Android Play bundle build** can also run by itself. The Android check signs with a disposable key and keeps the test bundle on its temporary runner. [Paired verification workflow](../.github/workflows/mobile-store-check.yml) · [Android verification workflow](../.github/workflows/android-play-check.yml)

## Prepare a Play upload

1. Confirm the verified Play Console account and its ownership role. Check the app record for `com.thepropervolume.karaoke` and choose a version code greater than any already uploaded. Organization verification requires a D-U-N-S number. Register or confirm the protected upload key and Play App Signing lineage. Google Play signs the APKs it delivers from the uploaded AAB. [Play Console setup](https://support.google.com/googleplay/android-developer/answer/6112435) · [Developer account types](https://support.google.com/googleplay/android-developer/answer/13634885) · [Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756)
2. Use Java 21, Android SDK 36 and build tools 36. Run `npm ci` at the repository root and `npm ci --prefix mobile` in a clean checkout. Keep the dedicated upload keystore and its backup outside the repository.
3. Build and sign the AAB. The script checks source and version metadata, builds and syncs the mobile assets, invokes `bundleRelease` and signs a temporary copy. It verifies the expected bundle entries and the selected certificate before writing `release/play/Proper-Karaoke-Booth-VERSION-play-upload.aab`. Existing signed output is protected from overwrite. This command prepares a local file. Upload and release are separate Play Console actions.

On Windows, set the signing variables only in a trusted PowerShell session. The build script strips them from the mobile and Gradle build subprocesses. It passes passwords to `jarsigner` through its environment options.

For the push-enabled Play candidate, also set `TPV_PLAY_GOOGLE_SERVICES_JSON` to the absolute location of the registered Android client configuration for the `karabooth-mobile-karaoke` project, stored outside the repository. This is the app's Firebase client configuration. The private sender service-account credential belongs only in the relay gateway. The signing script verifies the expected app and sender resources and removes the temporary injected client file.

```powershell
$env:JAVA_HOME = 'C:\Path\To\JDK-21'
$env:TPV_PLAY_KEYSTORE = 'C:\Private\Keys\tpv-upload.p12'
$env:TPV_PLAY_KEY_ALIAS = Read-Host 'Upload key alias'
$env:TPV_PLAY_STORE_PASSWORD = Read-Host 'Keystore password' -MaskInput
$env:TPV_PLAY_KEY_PASSWORD = Read-Host 'Key password' -MaskInput
try {
    node scripts/build-play-aab.mjs --execute
} finally {
    Remove-Item Env:TPV_PLAY_KEYSTORE, Env:TPV_PLAY_KEY_ALIAS, Env:TPV_PLAY_STORE_PASSWORD, Env:TPV_PLAY_KEY_PASSWORD
}
```

## Complete the store gates

- Test the signed candidate through the Play internal track on real Android phones. Cover guest and account flows, account deletion, room discovery and admission, playback and queue behavior, notifications, media selection and upgrades. Keep an active reviewer account or a demo room ready for App access. The independent debug APK uses development signing.
- Check the developer account's testing requirement in Console. Personal accounts created after 13 November 2023 need a closed test with at least 12 participants opted in continuously for 14 days before applying for production access. Apps exclusive to internal testing are exempt from the Data safety form. Closed, open and production tracks require it. [Testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465) · [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469)
- Verify the deployed account deletion endpoint and the public deletion resource before giving Google the URL. Publish a Booth privacy policy and link it from the app and store listing. Complete Data safety, App access, ads, target audience, content rating and any other App content declarations from the signed app and deployed services. Review moderation, linked service terms and screenshots. [Mobile data inventory](store-data-inventory.md) · [App content guidance](https://support.google.com/googleplay/android-developer/answer/9859455) · [Google account-deletion requirements](https://support.google.com/googleplay/android-developer/answer/13327111)
