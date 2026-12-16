# SmartStock for Android

## Download and install

Use the official [Android download page](https://smartstock-manager.pages.dev/download/).
The direct APK link is
[SmartStock-POS-Android.apk](https://github.com/clementdevtech/smartstock-manager/releases/latest/download/SmartStock-POS-Android.apk).
Install only an APK reached from the official SmartStock site.

1. Open the download page on the Android phone and download the APK.
2. Open the downloaded file. Android may ask you to allow the browser or file
   manager to install apps from that source. Allow it only for the trusted
   SmartStock download, then return to the installer.
3. Review the Android confirmation and install the app.
4. Open SmartStock and sign in with your own account.

The app is distributed as a sideloaded APK, not through Google Play.

## Update the app

SmartStock checks for an update when it opens, periodically while it is
running, and when it returns to the foreground. An update is downloaded only
when its version is newer and its checksum matches the published manifest.
Tap **Update now**, allow installs from SmartStock if Android requests it, and
confirm installation in the Android installer. Android requires the user to
approve sideloaded updates.

Install updates only when offered inside the app or from the official download
page. Do not install an APK received through an unknown file-sharing link.

## Important: older installations

The release signing key used for website-sideloaded APKs before version 1.2.9
is unavailable. Version 1.2.9 introduced a new signing identity. Android will
not install version 1.2.9 or later over an APK signed by the previous key.

Before upgrading an old installation:

1. Export or otherwise back up any data that exists only on that phone.
2. Confirm you can sign in to the hosted account and that its data is
   synchronized.
3. Uninstall the old SmartStock app and install the new APK from the official
   download page.
4. Sign in again and ask your admin to help if the store has not been
   initialized on this device.

Uninstalling may remove device-only data. Do not proceed until it is backed up.
Keep the new release key backed up securely; future in-place updates depend on
using that same key.

## Sign-in and store setup

The store admin must configure and verify the account's PostgreSQL tenant
database before managers and employees can use store operations. Staff should
use their own accounts and permissions. Database connection URLs and
credentials should never be entered into a staff member's device.

The hosted Android setup does not provide offline/local SQLite store
operations. A working connection to the SmartStock API and the configured
store database is required for normal use.

## Fingerprint quick sign-in

On supported Android phones, users can select **Enable fingerprint quick
sign-in on this Android device** on the password sign-in screen. Android must
already have a strong biometric enrolled. The saved sign-in token is encrypted
with an Android Keystore key and requires the Android biometric prompt to use.
SmartStock does not read or store fingerprint images or templates.

Admins and store managers can set the employee default and override it for
individual employees from the dashboard's **Employee fingerprint sign-in**
section. Employees must also opt in on their own device. A manager can revoke
eligibility at any time; the app checks eligibility with the server before
each biometric sign-in. Password sign-in remains available. Biometric
quick sign-in requires an internet connection and an unexpired session token.
To remove the saved sign-in from a phone, use **Remove saved fingerprint
sign-in** on the sign-in screen.

## Troubleshooting

- **Android blocks installation:** confirm the APK came from the official
  SmartStock site, allow installs for that trusted source in Android Settings,
  then reopen the installer.
- **Update installation is rejected:** if the installed copy is older than
  1.2.9, it may use the previous signing key. Back up device-only data,
  uninstall it, and install the new official APK.
- **Update check or download fails:** check the phone's internet connection,
  reopen SmartStock, and retry. Do not bypass the checksum or install an
  unverified APK.
- **Sign-in works but store screens are unavailable:** ask the admin to
  complete the tenant database setup and confirm your permissions.
- **Fingerprint sign-in is unavailable:** enroll a strong biometric in Android
  Settings, then sign in with your password. Employee accounts also need
  approval from the store's biometric policy.
- **Camera scanner cannot start:** allow camera permission for SmartStock and
  close other apps that may be using the camera.

For general workflows, see [Using SmartStock](./using-smartstock.md).
