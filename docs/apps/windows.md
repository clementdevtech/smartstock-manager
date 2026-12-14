# SmartStock for Windows

## Download and install

Download the latest x64 installer from the
[SmartStock GitHub Releases page](https://github.com/clementdevtech/smartstock-manager/releases/latest).
After the release workflow publishes stable asset names, the direct installer
link is
[SmartStock-POS-Windows-Setup.exe](https://github.com/clementdevtech/smartstock-manager/releases/latest/download/SmartStock-POS-Windows-Setup.exe).

1. Download the installer from one of those official links.
2. Open it and follow the setup wizard. Choose an installation location if
   prompted.
3. Windows may show a SmartScreen warning because the installer is not signed
   with a Windows publisher certificate. Verify the source is the official
   SmartStock release before continuing.
4. Launch SmartStock POS and sign in.

This release channel provides the 64-bit Windows installer.

## First sign-in and offline use

The desktop app runs an embedded local service and keeps SQLite data on the
computer. A new installation still needs a working PostgreSQL connection for
administrator authentication and setup. Follow the trusted first-run prompts;
never put database credentials into a public document or send them to staff.

Previously synchronized employee accounts and supported offline work may remain
available during a connection interruption. Pending work synchronizes when
the connection returns. Not all pages or operations are available offline, so
verify that important work has synchronized.

## Updates

Use the **SmartStock** application menu and choose **Check for Updates** when
you want to check manually. SmartStock can download and install an available
desktop update; follow the restart prompt. You can also download the current
installer from the latest GitHub Release page.

Back up important data before major updates. Uninstalling the app is not a
substitute for a verified backup.

## Troubleshooting

- **Windows warns about the publisher:** the installer is currently unsigned.
  Continue only after verifying the download came from the official GitHub
  release.
- **Administrator sign-in cannot connect:** confirm the configured PostgreSQL
  service is reachable and contact the admin who manages the deployment.
- **A staff member cannot sign in offline:** offline sign-in is limited to
  employee accounts already cached on that installation.
- **A sale or stock change is missing on another device:** reconnect the app
  and confirm pending work has synchronized before retrying the transaction.
- **Pinned taskbar icon still looks old:** quit SmartStock, install the latest
  release, then unpin and re-pin its taskbar shortcut. Windows may cache pinned
  application icons.
- **The installer or updater fails:** download the installer again from the
  official release page; do not use a third-party mirror.

For general workflows, see [Using SmartStock](./using-smartstock.md).
