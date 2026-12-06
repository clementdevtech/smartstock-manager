# Production release

## Release checks

The GitHub Actions release workflow runs `npm run release:preflight` before
building any desktop or Android release. It requires the configured HTTPS API
to report PostgreSQL connected and to allow the Android `https://localhost`
origin. Set the GitHub Actions variables `VITE_API_URL`,
`VITE_PUBLIC_SITE_URL` (the HTTPS site origin), and `VITE_ANDROID_APP_URL`
(the exact same-origin `/downloads/smartstock.apk` URL) before releasing. Fix
and redeploy the API before creating a release tag.

## Android closed testing

1. Create a Play App Signing upload key and back it up securely. Do not commit
   the keystore or put its passwords in source control.
2. Add these GitHub Actions repository secrets:
   - `ANDROID_KEYSTORE_BASE64`: base64-encoded upload keystore
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_PASSWORD`
3. Configure `VITE_PUBLIC_SITE_URL` to the HTTPS website origin and
   `VITE_ANDROID_APP_URL` to its exact
   `/downloads/smartstock.apk` path. The default approved site is
   `https://smartstock-manager.pages.dev`.
4. Create a version tag such as `v1.2.7`. The workflow builds and verifies a
   signed Android App Bundle and APK, calculates SHA-256 checksums, and stores
   those files plus `latest.json` as a CI artifact. The manifest contains the
   package version, APK URL, and SHA-256 checksum. No deployment or store
   publishing happens automatically.
5. After release checks pass and distribution is approved, upload the signed
   APK to the website at `/downloads/smartstock.apk` and redeploy the download
   landing page at `/download/`. Also publish the artifact's `latest.json`
   unchanged at `/download/latest.json`. The Android app checks that manifest
   on launch, then every six hours and when returning to the foreground. It
   downloads only a newer version from the approved HTTPS origin and verifies
   its SHA-256 before opening Android's package installer. The user must
   approve installation in Android; ordinary sideloaded apps cannot silently
   install updates. On first update, Android may require the user to allow
   installs from SmartStock. Updates only work for APKs signed with the same
   release key and a strictly increasing version code. The QR code points to
   the download page; it is not a working APK download until the APK is hosted.
   The AAB can be submitted to Play Console separately when explicitly approved.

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

The Windows installer launches SmartStock after installation. On first start,
the app creates a unique authentication signing key for that installation and
stores it using OS secure storage (Windows DPAPI). SQLite remains the local
database for employee accounts, permissions, and employee directory records.
The first-run screen requires a PostgreSQL connection for administrator
authentication; the URL and signing key are stored using OS secure storage and
are not packaged with the installer. Local employee records and account data
remain usable while PostgreSQL is unavailable and synchronize when the
connection returns. Administrator sign-in reports PostgreSQL unavailability
instead of authenticating from SQLite.
If a PostgreSQL provider requires a custom CA, users can import its public CA
certificate during setup. The certificate is validated and stored with OS
secure storage; certificate verification remains enabled. Do not select or
package private keys.

For the hosted phone app, the store admin must sign in and configure the
account's PostgreSQL tenant database in Settings before managers or employees
can sign in or use store operations. The backend verifies the connection and
applies migrations before marking setup complete. The hosted API keeps that
database URL and CA encrypted server-side; they are never sent to staff
devices. Managers and employees use their own accounts and permissions, not
the admin's password or database credentials. Mobile offline/local SQLite
support is not provided by this hosted setup gate.

### Admin-owned PostgreSQL databases

The backend exposes `GET` and `PUT /api/admin/database` for authenticated store
admins. A single configured database is shared by that admin's stores; each
query remains scoped by both admin and store IDs. Saving a configuration
validates the public database host and optional public CA, verifies TLS, and
runs the store migrations before activating the connection. The URL and CA
are encrypted together with AES-256-GCM in the central PostgreSQL database
using `SMARTSTOCK_SECRET_ENCRYPTION_KEY`, which must be provisioned in the
backend secret manager. The API returns status only, never the stored URL or
CA. TLS certificate verification cannot be disabled.

Legacy superadmin per-store database profiles remain supported when an admin
does not have an account-level profile. An account-level profile takes
precedence for all of that admin's stores; connection failures do not silently
fall back to another database. Creating a shared profile is rejected when
legacy per-store profiles or known operational data in the control database
exist, and changing its database host, port, or name requires a separate data
migration. Credential and CA rotation for the same database remains supported.

This backend capability alone does not provide cross-device configuration in
the packaged Windows app. Electron currently sends its API requests to its
embedded localhost backend, so the app still needs an explicitly configured
hosted control-plane API and desktop routing/synchronization before these
profiles can follow an admin across devices. Do not package the control
database URL, credentials, or encryption key. The current health endpoint is
live status, not a persisted liveness history. Platform sales analytics
currently aggregates tenant databases when requested; it does not persist
product-ranking snapshots in the control database.

## Manual checks

Local desktop builds can be created with `npm.cmd run build`. A signed Android
bundle and APK require Java 21 and these environment variables:
`ANDROID_KEYSTORE_PATH`, `ANDROID_KEY_ALIAS`, `ANDROID_KEYSTORE_PASSWORD`, and
`ANDROID_KEY_PASSWORD`. From the repository root, run
`Set-Location .\android` followed by
`.\gradlew.bat bundleRelease assembleRelease` after setting them. Never use a
debug APK as a production release.
