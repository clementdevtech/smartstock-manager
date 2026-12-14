# SmartStock for Linux

## Choose a package

The Linux release provides 64-bit x86 packages:

- **AppImage** for a portable application file.
- **Debian package (`.deb`)** for Debian/Ubuntu-based systems.

Download the latest files from the
[SmartStock GitHub Releases page](https://github.com/clementdevtech/smartstock-manager/releases/latest).
After the release workflow publishes stable asset names, direct links are:

- [SmartStock-POS-Linux-x86_64.AppImage](https://github.com/clementdevtech/smartstock-manager/releases/latest/download/SmartStock-POS-Linux-x86_64.AppImage)
- [SmartStock-POS-Linux-amd64.deb](https://github.com/clementdevtech/smartstock-manager/releases/latest/download/SmartStock-POS-Linux-amd64.deb)

The direct stable links will not work until a release containing those assets
has been published. Use the Releases page in the meantime.

## AppImage install

1. Download the AppImage from the official release.
2. In your file manager, open **Properties / Permissions** and enable
   **Allow executing file as a program**. Alternatively, run
   `chmod +x SmartStock-POS-Linux-x86_64.AppImage` in a terminal in the
   download directory.
3. Launch the AppImage. If your desktop asks whether to trust the file, verify
   it came from the official release first.

## Debian package install

Open the `.deb` with your distribution's software installer and approve the
installation. You can also install it with the distribution's package manager.
Installing or updating a system package may request administrator
authorization.

## Sign-in, data, and updates

The Linux desktop app uses the same SmartStock workflows as the Windows
desktop app. Follow the first-run prompts and sign in with your own account.
The app requires the configured PostgreSQL service for administrator
authentication. Offline support is limited to supported local employee and
queued-work flows; confirm synchronization after reconnecting.

Use **SmartStock → Check for Updates** when available, or download the newer
release from the official GitHub Releases page. The updater displays the check
result, download progress, and any error, then offers a restart when the
download is ready. A Debian package update may require operating-system
authorization. Back up important data before a major update.

## Troubleshooting

- **AppImage will not launch:** confirm it is for x86_64, mark it executable,
  and launch it again. Keep the system's normal security protections enabled.
- **Package installation is denied:** use an account authorized to install
  software and approve the package manager prompt.
- **Pinned taskbar or dock icon still looks old:** quit SmartStock, install the
  latest release, then unpin and re-pin its launcher. Some Linux desktops cache
  pinned application icons.
- **Sign-in or store data is unavailable:** check network access and ask the
  administrator to verify the API and PostgreSQL tenant setup.
- **You cannot find your distribution package:** use the latest release page
  and choose the file matching your package format.

For general workflows, see [Using SmartStock](./using-smartstock.md).
