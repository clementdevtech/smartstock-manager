# Production release

## Release checks

The GitHub Actions release workflow runs `npm run release:preflight` before
building any desktop or Android release. It requires the configured HTTPS API
to report PostgreSQL connected and to allow the Android `https://localhost`
origin. Set the GitHub Actions variables `VITE_API_URL` and
`VITE_ANDROID_APP_URL` before releasing. Fix and redeploy the API before
creating a release tag.

## Android closed testing

1. Create a Play App Signing upload key and back it up securely. Do not commit
   the keystore or put its passwords in source control.
2. Add these GitHub Actions repository secrets:
   - `ANDROID_KEYSTORE_BASE64`: base64-encoded upload keystore
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_PASSWORD`
3. Configure the GitHub Actions variables `VITE_API_URL` and
   `VITE_ANDROID_APP_URL`. For Android, use the HTTPS listing URL
   `https://play.google.com/store/apps/details?id=com.smartstock.manager`.
4. Create a version tag such as `v1.2.7`. The workflow builds a signed Android
   App Bundle and its SHA-256 checksum, then stores them as a CI artifact.
   Automated Google Play publishing is disabled.
5. After release checks pass, review the artifact and upload it to Play Console
   manually when publication is explicitly approved. Complete Play's required
   app-content, privacy, and review declarations before inviting testers.

The Android application ID is `com.smartstock.manager`. Version codes increase
with each workflow run. Reuse the same upload key for subsequent releases.
The Android release targets API 36 to meet Google Play's requirement for new
apps and updates submitted from August 31, 2026 onward
([target API requirements](https://developer.android.com/google/play/requirements/target-sdk)).

## Desktop releases

The same version tag builds Windows, macOS, and Linux installers and stores
them as CI artifacts with checksums. Automatic GitHub Release publishing is
disabled. Review and validate the artifacts before any separately approved
distribution. Installers are unsigned without platform signing certificates.
Windows users may see SmartScreen warnings, and macOS users may need to approve
an unidentified developer. Configure platform signing credentials before
distributing broadly.

## Manual checks

Local desktop builds can be created with `npm.cmd run build`. A signed Android
bundle requires Java 21 and these environment variables:
`ANDROID_KEYSTORE_PATH`, `ANDROID_KEY_ALIAS`, `ANDROID_KEYSTORE_PASSWORD`, and
`ANDROID_KEY_PASSWORD`. From the repository root, run
`Set-Location .\android` followed by `.\gradlew.bat bundleRelease` after
setting them. Never use a debug APK as a production release.
