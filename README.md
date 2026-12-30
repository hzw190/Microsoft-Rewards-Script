# Microsoft Rewards Script

![Node.js](https://img.shields.io/badge/node-%3E%3D24-green)
[![License](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)

Microsoft Rewards automation using a headless browser, saved sessions, multiple
accounts and localised searches.

## Documentation

- [Setup and usage](docs/usage.md) — local setup, Windows Task Scheduler, accounts, configuration, commands and troubleshooting.

## Quick start

Requires Node.js 24 or newer and pnpm 10 (`corepack enable` provides it).

```sh
pnpm install --frozen-lockfile
cp env.example .env
cp config.example.json config.json
pnpm run install:browser
pnpm run build
```

Set `ACCOUNT_1_EMAIL` and the relevant sign-in settings in `.env`, review the
[configuration examples](docs/usage.md#configuration-examples), then start:

```sh
pnpm start
```

- Linux system libraries for Chromium: `pnpm exec patchright install --with-deps chromium`.
- Manual sign-in and saved sessions: [Accounts and sessions](docs/usage.md#accounts-and-sessions).
- Windows scheduled runs (no visible window): `scripts\autorun\Run-Daily.ps1 -Install`; see [Windows scheduled tasks](docs/usage.md#windows-scheduled-tasks).

## License

[GPL-3.0-or-later](LICENSE). Based on
[TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script).
