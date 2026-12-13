# Add SmartStock downloads to an external website

Target site: <https://www.netsafehub.com/>.

The public site currently serves a React/Vite single-page app through
Cloudflare Pages. This SmartStock repository does not contain its source, so it
cannot edit that site directly. Add a SmartStock section to the NetSafeHub
site's downloads page, navigation, or footer in that site's source project,
then rebuild and deploy that project. The same links can be shared in emails
and social posts.

## Public download URLs

| Platform | Link |
| --- | --- |
| SmartStock web app | <https://smartstock-manager.pages.dev/> |
| Android information and install page | <https://smartstock-manager.pages.dev/download/> |
| Android APK file | <https://smartstock-manager.pages.dev/downloads/smartstock.apk> |
| Windows/Linux release page | <https://github.com/clementdevtech/smartstock-manager/releases/latest> |
| Windows x64 installer | <https://github.com/clementdevtech/smartstock-manager/releases/latest/download/SmartStock-POS-Windows-Setup.exe> |
| Linux x86_64 AppImage | <https://github.com/clementdevtech/smartstock-manager/releases/latest/download/SmartStock-POS-Linux-x86_64.AppImage> |
| Linux amd64 Debian package | <https://github.com/clementdevtech/smartstock-manager/releases/latest/download/SmartStock-POS-Linux-amd64.deb> |
| User guides and release history | <https://github.com/clementdevtech/smartstock-manager/tree/main/docs> |

The stable Windows and Linux URLs rely on fixed-name copies attached to each
new GitHub Release. They become usable after a release containing those assets
is published. Older releases do not have these fixed-name copies; until the
next release succeeds, link desktop users to the Releases page.

The Android paths are also stable, but the APK and manifest are deployed by
the version-tag workflow. Do not advertise them as working until the first
Cloudflare Pages release deployment has passed its public verification step.

## Copy-and-paste HTML

```html
<section aria-labelledby="smartstock-downloads">
  <h2 id="smartstock-downloads">Download SmartStock</h2>
  <p>Choose the version for your device.</p>
  <ul>
    <li>
      <a href="https://smartstock-manager.pages.dev/">
        Open SmartStock in a browser
      </a>
    </li>
    <li>
      <a href="https://smartstock-manager.pages.dev/download/">
        Android app and installation instructions
      </a>
    </li>
    <li>
      <a href="https://smartstock-manager.pages.dev/downloads/smartstock.apk">
        Download Android APK
      </a>
    </li>
    <li>
      <a href="https://github.com/clementdevtech/smartstock-manager/releases/latest/download/SmartStock-POS-Windows-Setup.exe">
        Download SmartStock for Windows (64-bit)
      </a>
    </li>
    <li>
      <a href="https://github.com/clementdevtech/smartstock-manager/releases/latest/download/SmartStock-POS-Linux-x86_64.AppImage">
        Download Linux AppImage (64-bit)
      </a>
    </li>
    <li>
      <a href="https://github.com/clementdevtech/smartstock-manager/releases/latest/download/SmartStock-POS-Linux-amd64.deb">
        Download Linux Debian package (64-bit)
      </a>
    </li>
    <li>
      <a href="https://github.com/clementdevtech/smartstock-manager/releases/latest">
        View all releases and checksums
      </a>
    </li>
    <li>
      <a href="https://github.com/clementdevtech/smartstock-manager/tree/main/docs">
        Read SmartStock user guides
      </a>
    </li>
  </ul>
</section>
```

In a visual website builder, create one button per URL instead of pasting HTML.
Open external links in the same tab or use the builder's normal external-link
setting. Do not copy installers or APKs onto the website unless you have a
separate process to replace them for every release.

## Before publishing the buttons

1. Wait for the approved release workflow to complete successfully.
2. Open each link in a private/incognito browser window and confirm it returns
   the expected app or release page.
3. Confirm the download page displays the release version and installation
   instructions.
4. Keep Android's signing-key migration warning visible: an older sideloaded
   install may need a backup and reinstall before it can use the new release.
5. Link to the official HTTPS download locations. Do not use CI artifact URLs;
   they are temporary and intended for QA, not public distribution.

The repository-maintained documentation index is
[docs/README.md](./README.md).
