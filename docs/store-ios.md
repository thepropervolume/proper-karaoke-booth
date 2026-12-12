# Prepare Booth for TestFlight and the App Store

KaraBooth uses the **SIMPLE DIGITAL, LLC** Apple Developer team and bundle ID
`com.thepropervolume.karaoke`. Coordinate public iOS and Android delivery through
the [mobile store release process](releasing.md#coordinate-ios-and-android-store-releases).

The [November 26 upload](https://github.com/thepropervolume/proper-karaoke-booth/actions/runs/45771240361)
delivered **0.10.20 (24)** to Apple as a TestFlight Internal Only build. Verify
its processing, compliance and tester-group status in App Store Connect. The
[0.10.29 development download](https://release.thepropervolume.com/booth/v0.10.29/)
is an unsigned iOS Simulator app. A current signed iPhone build needs a separate
archive and upload.

For an additional unsigned compiler check, manually run the **Verify unsigned
iOS device build** GitHub workflow. It builds an `iphoneos` Release app and
checks its arm64 binary, device platform, bundle metadata and bundled web
assets. The workflow uploads no artifact and needs no signing credentials; its
ephemeral output cannot be installed on an iPhone or submitted to Apple.

## Before building

1. Sign in to [Apple Developer](https://developer.apple.com/account/) and
   select **SIMPLE DIGITAL, LLC**. In **Membership details**, find the
   10-character [Team ID](https://developer.apple.com/help/glossary/team-id/).
   Use that organization for app registration and signing.
2. In **Certificates, Identifiers & Profiles → Identifiers**, check for
   `com.thepropervolume.karaoke`. If absent, [register an explicit App ID](https://developer.apple.com/help/account/identifiers/register-an-app-id/)
   with that bundle ID and description **TPV Karaoke Booth**. Use the same ID
   in [App Store Connect → Apps → New App](https://appstoreconnect.apple.com/apps).
   Select **iOS**, propose **TPV Karaoke Booth** as the name if available,
   **English (U.S.)** as the primary language, and `tpv-karaoke-booth-ios` as
   the internal SKU. App Store Connect requires the Account Holder to accept
   the current Business agreement before a record can be created.
   [Apple app record guide](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app/).
3. Use a trusted Mac with a currently accepted Xcode and iOS SDK. Apple requires
   Xcode 26 or later and the iOS 26 SDK or later for uploads as of April 2026.
   Use the latest stable supported Xcode; deployment target and build SDK are
   different choices. [Apple SDK requirements](https://developer.apple.com/news/upcoming-requirements/?id=04282026a).
4. The owner configures an Apple Distribution certificate/private key and
   App Store Connect provisioning for that exact App ID, or uses Xcode-managed
   signing under an authorized team. Keep private keys and profiles in the
   owner's Keychain/Apple account; do not place them in this repository, logs,
   chat, publicly downloadable releases or CI artifacts. [Apple provisioning](https://developer.apple.com/help/account/provisioning-profiles/create-an-app-store-provisioning-profile/).
5. Decide and set an unused, increasing Xcode build number for each upload and
   align the marketing version with the intended release. Confirm the account's
   existing build history before choosing the number. The checked-in values are
   development defaults, not proof of availability in App Store Connect.

## Build the actual device archive

Use a clean, reviewed checkout at the intended commit. At the repository root:

```sh
npm ci
npm ci --prefix mobile
npm run typecheck
npm --prefix mobile run typecheck
npm run build:mobile
cd mobile
npx cap sync ios
npx cap open ios
```

In Xcode, select the **App** target and scheme, confirm the bundle identifier,
marketing version and build number, and choose the authorized team and signing
method under **Signing & Capabilities**. Select an **iOS device** archive
destination, not an iOS Simulator. Choose **Product → Archive** using the Release
configuration. The Organizer archive should contain an `iphoneos` device app;
inspect the signing, entitlements, bundle ID and versions before distribution.
Save the archive in an owner-controlled location, outside public downloads.

Use Xcode Organizer → **Distribute App → App Store Connect** to validate and
upload a candidate for external TestFlight or App Review. Choose standard App
Store Connect distribution and use an unused build number. External testing
requires TestFlight test information and the first build must clear TestFlight
App Review. Public distribution requires a separate App Store review submission.
A TestFlight Internal Only upload stays restricted to internal testers. Once
processing and any export-compliance questions are complete, assign it to an
internal TestFlight group.
[Apple upload guide](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/) ·
[internal TestFlight groups](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/) ·
[external TestFlight testing](https://developer.apple.com/testflight/) ·
[App Store review submission](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/submit-an-app).

A development build can also run on a registered iPhone or iPad for device
verification. Keep signed archives and signing material in the owner's
trusted environment.

## Build with Xcode Cloud

Apple Developer Program membership includes 25 Xcode Cloud compute hours per
month. Use a compatible Mac for the first workflow setup. Later workflow
management is available in App Store Connect from a browser.
[Apple setup and pricing](https://developer.apple.com/xcode-cloud/get-started/) ·
[First workflow](https://developer.apple.com/documentation/xcode/configuring-your-first-xcode-cloud-workflow).

1. Open `mobile/ios/App/App.xcodeproj` in Xcode, select the shared **App** scheme
   and the SIMPLE DIGITAL, LLC team, then start Xcode Cloud setup. Connect the
   Booth GitHub repository and select the existing App Store Connect record.
2. Configure an iOS **Archive** action on the shared **App** scheme using an
   accepted Xcode and iOS SDK. Limit the workflow to reviewed release candidates.
   Choose a TestFlight distribution option for the beta and retain manual
   control of the public release.
3. Xcode Cloud automatically runs the project's
   [post-clone script](../mobile/ios/App/ci_scripts/ci_post_clone.sh) to install
   the pinned JavaScript dependencies, build the same interface Android uses,
   and sync the web bundle into iOS. Record the commit and the resulting
   TestFlight build number against the paired Android candidate.

## Upload a signed build from GitHub Actions

Use **Upload a signed iOS build to Apple** for a manual upload from the official repository's `main` branch. First complete the App ID and app record setup above. Choose `internal-only` for an internal TestFlight beta. Choose `app-store` for a build eligible for external TestFlight or App Review. [Apple distribution options](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases)

In GitHub **Settings → Environments**, create `testflight`. Restrict deployments to the `main` branch. The workflow is manual. You can also add a required reviewer if you want separate approval for each upload. Keep the variables and secrets below in this environment. [GitHub environment protections](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)

| Name | Where | Value |
| --- | --- | --- |
| `APPLE_TEAM_ID` | Environment variable | The authorized Apple Developer Team ID from Membership Details. |
| `ASC_KEY_ID` | Environment secret | The App Store Connect Team API key ID. |
| `ASC_ISSUER_ID` | Environment secret | The issuer ID on the App Store Connect Team Keys page. |
| `ASC_PRIVATE_KEY` | Environment secret | The full raw contents of the downloaded `.p8` file, including its PEM lines. |

The Account Holder requests App Store Connect API access. An Account Holder or Admin can create a dedicated **Team** key. Team keys apply across the account, so choose the narrowest role that can provision and upload for your team. Apple allows Developer, App Manager, Admin, and Account Holder roles to upload. Cloud-managed signing and Certificates, Identifiers & Profiles access are separate permissions. Individual API keys lack provisioning access. Store the signing key in the protected environment. Revoke a temporary key after TestFlight confirms delivery. [Team API keys](https://developer.apple.com/help/app-store-connect/get-started/app-store-connect-api/) · [Cloud-managed signing](https://developer.apple.com/help/account/certificates/cloud-managed-certificates/) · [Upload roles](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/)

The November 26 upload used the reusable distribution identity. The workflow
expects `TPV_DISTRIBUTION_P12_BASE64`, `TPV_DISTRIBUTION_P12_PASSWORD` and
`TPV_DISTRIBUTION_CERTIFICATE_ID` together as protected environment secrets
when reusing an identity. Confirm the identity and profiles remain valid for
both the app and the Live Activity extension before a new signed upload.

1. Review the exact pushed commit and run **Verify paired mobile store candidate** on it. Find the highest build number already uploaded for the version in App Store Connect.
2. Run the upload workflow against `main`. Enter the full reviewed SHA and an unused build number between 1 and 9999 that is at least as high as the checked-in number. Confirm the upload audience. With `app-store`, you can enter the App Store version in `marketing_version` when the iOS listing follows a separate release schedule. Use three components such as `1.0.1`. Leaving it blank uses the version from `package.json`. If a reviewer is configured, approve the deployment after checking the commit and inputs.
3. The job builds the locked mobile web assets and resolves the pinned Swift packages before exposing signing credentials. It uses Xcode automatic signing with `-allowProvisioningUpdates` and the App Store Connect Team key flags `-authenticationKeyPath`, `-authenticationKeyID`, and `-authenticationKeyIssuerID`. It verifies the archive's Apple team, bundle ID, version, and iPhoneOS arm64 binary before using Xcode's `app-store-connect` upload mode with the selected audience. The key, archive, and signing logs stay on the ephemeral runner.
4. When Apple finishes processing, resolve any export-compliance prompt in App Store Connect. For internal TestFlight, add the build to a tester group and install it on a device. For an App Store candidate, associate the processed build with the release version, select manual release, and submit it for review when the listing and review materials are ready. [Build delivery status](https://developer.apple.com/help/app-store-connect/manage-builds/view-builds-and-metadata/) · [Internal TestFlight groups](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/) · [App Review submission](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/submit-an-app)

When a new Apple team has no registered development devices, Xcode first reports that it cannot make a development profile. If it also reports no matching profile, the runner can bootstrap a single Apple Distribution certificate and an App Store profile scoped to Booth. That profile needs no registered iPhone. The fallback permits a single additional certificate when one is already listed and Apple has capacity. It leaves previously issued signing assets in place. It imports the private signing key into a temporary runner keychain and verifies the embedded profile and certificate before uploading.

Apple retains the issued certificate and profile after provisioning. Keep them active while the beta is in use. A later runner cannot reuse the discarded private key. Configure reusable signing on a trusted Mac, Xcode Cloud, or register a development device for automatic signing before regular uploads. If Apple does not confirm an upload, check the app's Build Uploads page before retrying or revoking signing assets. [App Store profiles](https://developer.apple.com/help/account/provisioning-profiles/create-an-app-store-provisioning-profile/) · [Apple certificate lifecycle](https://developer.apple.com/help/account/certificates/certificates-overview/)

## Check a build in TestFlight

Run **Check iOS TestFlight build status** on `main` with the iOS marketing
version and build number. It uses the existing App Store Connect Team key from
the protected `testflight` environment to read Apple's processing state,
internal testing state, expiration and internal group attachment count. A
build can pass processing and still require export compliance or tester
assignment. A group count of zero records the absence of a reported group
attachment. Check individual invitation and eligibility in App Store Connect.
[Apple internal testing states](https://developer.apple.com/documentation/appstoreconnectapi/internalbetastate)

For a requested invitation, set `TPV_TESTFLIGHT_INVITE_EMAIL` as a secret in
the protected `testflight` environment and enable **send_invitation** for
the requested build. Remove the secret after the run. The check requires an
eligible build and an exact existing tester in an internal group for this app.
It grants individual build access when needed, then sends Apple's invitation.
An unconfirmed assignment or invitation requires checking App Store Connect
before retrying. [Apple invitation API](https://developer.apple.com/documentation/appstoreconnectapi/post-v1-betatesterinvitations)

## Review and device checks before submission

- Exercise room host and join, song requests, reconnect, local video import and
  playback, permission denial, and background/resume on an iPhone and iPad.
  Check rotation and accessibility, the native YouTube player, the catalog
  and the relay. Verify the local-network and Bonjour declarations, the media
  picker, the app and extension entitlements, and required-reason API
  declarations against the signed archive's privacy report.
- Validate the account-deletion work against the deployed relay and native
  candidate before relying on it in review. Apple requires people who can
  create an account to be able to initiate deletion from the app. Verify the
  confirmation flow, what happens to linked website identities, and the
  deletion of sessions and profile data. Document any data retained elsewhere.
  [Apple account-deletion guidance](https://developer.apple.com/go/?id=ar-ad-support)
- Review singer names, song requests, rooms and photos against Apple's
  requirements for filtering objectionable material, reporting, timely
  responses, blocking abusive users and accessible contact details. Confirm
  provider and content permissions for the mobile features and storefronts
  described in the listing. [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
- Complete the Booth privacy policy and its in-app link, App Privacy answers
  covering the released app and each integrated provider, age rating, support
  URL, screenshots, and export-compliance answers. Give App Review working
  instructions to join and exercise a representative room, with test access
  for any feature that requires sign-in.

See [Apple App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/),
[App Privacy](https://developer.apple.com/help/app-store-connect/manage-app-information/manage-app-privacy/),
[export compliance](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance/),
and [uploading builds](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/).
