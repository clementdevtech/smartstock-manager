# SmartStock web app

## Open SmartStock

Use the hosted [SmartStock web app](https://smartstock-manager.pages.dev/).
The same responsive client is used by supported mobile browsers. If you want
the Android installation and update experience, use the
[Android guide](./android.md) instead.

The web app runs in the browser and does not install a desktop package. Use a
current browser and a secure HTTPS connection. Keep the browser updated.

## Sign in and begin

Sign in with the email and password for your own SmartStock account. If the
store does not yet have an account, registration requires an authorized
18-character product key and email verification. The administrator must
complete the required PostgreSQL tenant setup before staff can use store
operations.

The browser app requires an internet connection to reach the SmartStock API
and store database. It does not provide the desktop app's local SQLite/offline
workflow.

## Use the workspace

The navigation and available pages depend on your role and permissions. Admins
can review the dashboard, manage staff and settings, and configure the store.
Authorized users can use the Point of Sale, Inventory, Business Operations,
Sales, Reports, and Backup pages. For task-by-task instructions, see
[Using SmartStock](./using-smartstock.md).

## Keep your account safe

Do not use **Remember me** on a shared computer. Sign out when finished, avoid
saving passwords on public devices, and do not download or restore backups on
devices you do not control.

## Troubleshooting

- **The page does not load or looks outdated:** refresh the page and check the
  network connection.
- **The API or database is unavailable:** wait for the service to recover or
  contact the administrator. Do not repeatedly submit a sale while the result
  of an earlier submission is uncertain.
- **A page is missing:** ask the admin to check your account permissions.
- **The Android APK download is not available:** use the download page again
  after the release has been deployed; do not install an APK from an unknown
  source.
