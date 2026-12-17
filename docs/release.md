# Production release

## Release checks

The GitHub Actions release workflow runs `npm run release:preflight` before
building any desktop or Android release. It requires the configured HTTPS API
to report PostgreSQL connected and to allow the Android `https://localhost`
origin. Set the GitHub Actions variables `VITE_API_URL`,
`VITE_PUBLIC_SITE_URL` (the HTTPS site origin), and `VITE_ANDROID_APP_URL`
(the exact same-origin `/downloads/smartstock.apk` URL) before releasing. Fix
and redeploy the API before creating a release tag.

The desktop and backend dependency trees require Node.js 22.12 or newer within
Node 22. CI uses the latest Node 22 release. Keep the GitHub Actions runtime
aligned with the `engines` fields in the root and backend package manifests.

Before tagging, confirm that production PostgreSQL is connected, the signed APK
is ready for the configured download URL, the Android signing secrets are set,
the Cloudflare Pages deployment credentials are set, and release QA is complete.
Production dependency audits are required to pass.
The full desktop audit currently reports issues in the Electron packaging
toolchain; review those findings before release and do not apply
`npm audit fix --force` blindly.

Before pushing a release commit to `main`, disable automatic production
deployments for the Pages project's production branch in Cloudflare under
**Workers & Pages > smartstock-manager > Settings > Build > Branch control**.
The tag workflow deploys the complete site, including the signed APK and update
manifest. An automatic Git deployment could replace it with a site missing
those release files. Keep automatic production deployments disabled so the tag
workflow remains the authoritative production deployment.

## Android closed testing

1. Create a Play App Signing upload key and back it up securely. Do not commit
   the keystore or put its passwords in source control.
2. Add these GitHub Actions repository secrets:
   - `ANDROID_KEYSTORE_BASE64`: base64-encoded upload keystore
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_PASSWORD`
   - `CLOUDFLARE_API_TOKEN` (Cloudflare API token with Pages write permission)
   - `CLOUDFLARE_ACCOUNT_ID` (Cloudflare account ID)
3. Configure `VITE_PUBLIC_SITE_URL` to the HTTPS website origin and
   `VITE_ANDROID_APP_URL` to its exact
   `/downloads/smartstock.apk` path. The default approved site is
   `https://smartstock-manager.pages.dev`.
4. A branch `workflow_dispatch` builds QA artifacts only and does not deploy
   the website. On an approved version tag, the release workflow builds and
   verifies the signed Android App Bundle and APK, creates a checksum manifest,
   builds the production Pages site, and places the APK and manifest at
   `/downloads/smartstock.apk` and `/download/latest.json`. It deploys the
   static site to the Cloudflare Pages project `smartstock-manager`, then
   verifies the public page, APK MIME type, manifest, and checksum before
   publishing the Windows/Linux desktop release. It requires the Cloudflare
   credentials above. It does not publish to Google Play.
5. After the tag workflow succeeds, verify the Android release and installation
   behavior on a phone. The Android app checks the public manifest
   on launch, then every six hours and when returning to the foreground. It
   downloads only a newer version from the approved HTTPS origin and verifies
   its SHA-256 before opening Android's package installer. The user must
   approve installation in Android; ordinary sideloaded apps cannot silently
   install updates. On first update, Android may require the user to allow
   installs from SmartStock. Updates only work for APKs signed with the same
   release key and a strictly increasing version code. The QR code points to
   the download page; it is not a working APK download until the APK is hosted.
   The AAB can be submitted to Play Console separately when explicitly approved.

The original signing key for older website-sideloaded APKs was unavailable, so
the 1.2.9 signing key is a new identity. Existing installations signed by the
old key cannot update in place; users may need to back up any device-only data,
uninstall the old app, and install the new APK. Keep the 1.2.9 keystore backed
up securely and use this exact key for every subsequent APK.

The Android application ID is `com.smartstock.manager`. Version codes increase
with each workflow run. Reuse the same upload key for subsequent releases.
The Android release targets API 36 to meet Google Play's requirement for new
apps and updates submitted from August 31, 2026 onward
([target API requirements](https://developer.android.com/google/play/requirements/target-sdk)).

## Desktop releases

For version 1.2.11, the same version tag builds Windows and Linux installers.
macOS packaging is intentionally deferred and is not included in the release
workflow or GitHub Release assets. After the preflight, Android, and desktop
builds succeed, a tag run publishes the Windows and Linux installers, updater
metadata, and checksums to a GitHub Release. A
`workflow_dispatch` run on a branch builds CI artifacts only; dispatching the
workflow on a version tag publishes a release. Do not push or dispatch a
version tag until testing and distribution are approved.

Windows NSIS and Linux AppImage and Debian `.deb` installs use
`electron-updater` with the published GitHub Release metadata. Installing a
Linux `.deb` update may require the user's operating-system authorization.
Update downloads run in a separate per-user background process, so closing or
crashing the main app does not interrupt an active download while the user
session remains logged in. The completed package is verified and cached by
`electron-updater`; installation remains under the app's normal restart flow.
Each desktop release keeps the versioned installer filenames used by the
updater and also publishes fixed-name Windows/Linux installer copies for
external website buttons. The fixed-name copies have separate SHA-256 files;
they are intended for direct downloads and do not replace updater metadata.
Use [the external-site link guide](./website-download-links.md) for the public
URLs. Those direct links become available after a release containing the
fixed-name assets is published.
macOS distribution and updates remain deferred and will require appropriate
signing and notarization. Installers are unsigned without platform signing certificates.
Windows users may see SmartScreen warnings, and macOS users may need to
approve an unidentified developer. Configure platform signing credentials
before distributing broadly.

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

Encrypted settings are protected by the local OS account and should not be
copied between devices or Windows accounts. If SmartStock cannot decrypt a
saved setting, startup opens secure setup so the user can confirm or re-enter
the PostgreSQL connection. Saving backs up the old encrypted settings without
deleting local SQLite records; users may need to sign in again.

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

## Local release checks

Run these from the repository root on Node.js 22.12 or newer in the Node 22
line. The production preflight calls the live API; do not run it until the
production API and database are expected to be online.

```sh
node --version
npm ci
npm ci --prefix client
npm ci --prefix server
npm run lint --prefix client
npm test --prefix client
npm test --prefix server
npm audit --omit=dev
npm audit --prefix client
npm audit --prefix server
```

Set the public production variables before building. Use the actual deployed
API URL; the website and APK URL must match the configured site exactly:

```sh
export VITE_API_URL="https://YOUR_PRODUCTION_API_HOST"
export VITE_PUBLIC_SITE_URL="https://smartstock-manager.pages.dev"
export VITE_ANDROID_APP_URL="https://smartstock-manager.pages.dev/downloads/smartstock.apk"
npm run release:preflight
```

For local Linux packaging and Android QA:

```sh
npm run build:linux -- --publish never
npm run mobile:build
cd android
./gradlew assembleDebug
```

The Android debug APK is for QA only. For a signed local release, use Java 21
and set `ANDROID_KEYSTORE_PATH`, `ANDROID_KEY_ALIAS`,
`ANDROID_KEYSTORE_PASSWORD`, and `ANDROID_KEY_PASSWORD` without putting the
keystore or passwords in source control. The preferred release path is the
GitHub workflow, which reads the Android signing secrets and validates both
signatures.

## Staging and publishing commands

Every version tag must include a user-facing
`docs/releases/vMAJOR.MINOR.PATCH.md` release note. The workflow checks for the
file and publishes it as the GitHub Release description. Keep the
[release index](./releases/README.md) current as part of the same change.

Review the worktree and commit only the intended release changes. Inspect
changed files before staging; do not use `git add -A` without checking for
generated artifacts.

```sh
git status --short
git diff --check
git diff --stat
```

In GitHub Actions, run **SmartStock Production Release** with
`workflow_dispatch` on the reviewed branch. This creates CI artifacts but does
not publish a desktop GitHub Release. Confirm the preflight, signatures,
checksums, platform builds, and device QA before publishing.

Pushing a version tag automatically publishes the desktop installers to a
GitHub Release. For the current package version, the tag would be
`v1.2.11`; run these commands only after the release commit is approved:

```sh
git tag -a v1.2.11 -m "SmartStock POS 1.2.11"
git push origin v1.2.11
```

The signed Android artifacts remain available as CI artifacts and are not
attached to the desktop GitHub Release. The tag workflow deploys the signed APK
and generated `latest.json` to Cloudflare Pages, then checks the public routes
and checksum before desktop publication. It publishes the version notes,
versioned desktop artifacts, fixed-name download copies, and checksums to the
GitHub Release. Never distribute the debug APK.
