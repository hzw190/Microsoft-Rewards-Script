# Microsoft Rewards Script

[![Validate](https://github.com/TheNetsky/Microsoft-Rewards-Script/actions/workflows/validate.yml/badge.svg?branch=v5)](https://github.com/TheNetsky/Microsoft-Rewards-Script/actions/workflows/validate.yml)
![Version](https://img.shields.io/github/package-json/v/TheNetsky/Microsoft-Rewards-Script/v5)
[![Docker image (GHCR)](https://img.shields.io/badge/Docker-GHCR%20v5-2496ED?logo=docker&logoColor=white)](https://github.com/TheNetsky/Microsoft-Rewards-Script/pkgs/container/microsoft-rewards-script)
![Node.js](https://img.shields.io/badge/node-%3E%3D24-green)
[![License](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)
[![Donate](https://img.shields.io/badge/Donate-Ko--fi-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/thenetsky)

Microsoft Rewards automation with API and browser modes, saved sessions,
multiple accounts, localised searches and an optional Control API.

## Documentation

- [Setup and usage](docs/usage.md) — local, Nix, Docker and Windows Task Scheduler setup, accounts, configuration, commands and troubleshooting.
- [Control API](docs/control-api.md) — authentication, endpoints, run control, scheduling and dashboard data.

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
- Nix and Docker: [Nix](docs/usage.md#nix), [Docker](docs/usage.md#docker).

## License

[GPL-3.0-or-later](LICENSE). Based on
[TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script).
