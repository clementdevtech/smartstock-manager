# SmartStock release history

This index records released SmartStock versions and prepared release notes.
Use each released version's GitHub Release page for its original installer
files and checksums.

| Version | Status | User-facing summary |
| --- | --- | --- |
| [2.0.3](./v2.0.3.md) | Prepared; not published | Desktop startup fix and resilient background update downloads |
| [2.0.2](./v2.0.2.md) | Released | Secure settings recovery and improved desktop startup diagnostics |
| [2.0.1](./v2.0.1.md) | Released | Accounting tools, inventory workflows, and signed Android download |
| [2.0.0](./v2.0.0.md) | Released | Initial 2.0.0 release |
| [1.2.11](./v1.2.11.md) | Prepared; not published | Reliable desktop update checks and refreshed Linux app icon |
| [1.2.10](./v1.2.10.md) | Released | Cross-platform download page and refreshed Android, Windows, and Linux packages |
| [1.2.9](./v1.2.9.md) | Released | Guided workflows, database setup improvements, Android update delivery, Windows/Linux packaging |
| [1.2.7](./v1.2.7.md) | Released | Database code update; original notes do not describe user-facing changes |
| [1.2.6](./v1.2.6.md) | Released | Faster barcode scanning, startup/update reliability, safer SQLite timestamp migration |
| [1.2.5](./v1.2.5.md) | Released | More reliable desktop startup and inventory form handling |
| [1.2.4](./v1.2.4.md) | Released; same source commit as 1.2.3 | POS, inventory, scanner, and sync improvements |
| [1.2.3](./v1.2.3.md) | Released | POS, inventory, scanner, and sync improvements |
| [1.2.2](./v1.2.2.md) | Released | ZXing scanning and inventory import/queue support |
| [1.2.0](./v1.2.0.md) | Released; same source commit as 1.0.4 | Quagga2 camera barcode scanning |
| [1.0.4](./v1.0.4.md) | Released | Quagga2 camera barcode scanning |
| [1.0.3](./v1.0.3.md) | Released | Account email delivery moved to Resend |
| [1.0.2](./v1.0.2.md) | Released; same source commit as 1.0.1 | SQLite maintenance |
| [1.0.1](./v1.0.1.md) | Released | SQLite maintenance |
| [1.0.0](./v1.0.0.md) | Released | Initial public desktop release |

There are no release tags for 1.2.1 or 1.2.8 in this repository. Do not treat
an untagged package version as a publicly released build.

## What goes into future release notes

Each version tag must have a matching `docs/releases/vMAJOR.MINOR.PATCH.md`
file. The release workflow uses that file as the GitHub Release notes and
stops if it is missing. Keep it user-focused: describe what changed, who is
affected, how to install/update, data or signing changes, and known
limitations. Do not list secrets or credentials.

## Release downloads

- [Latest GitHub Release](https://github.com/clementdevtech/smartstock-manager/releases/latest)
- [Android download page](https://smartstock-manager.pages.dev/download/)
- [Stable Windows/Linux direct-link instructions](../website-download-links.md)

Android and desktop direct links are only public after the corresponding
release deployment and asset uploads have succeeded.
