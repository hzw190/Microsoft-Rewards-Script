![Microsoft Rewards Script banner](docs/assets/readme-banner.webp)

[简体中文](README.md) · **English** · [日本語](README.ja.md)

[![GitHub stars](https://img.shields.io/github/stars/hzw190/Microsoft-Rewards-Script?style=flat-square&logo=github)](https://github.com/hzw190/Microsoft-Rewards-Script/stargazers) [![Last commit](https://img.shields.io/github/last-commit/hzw190/Microsoft-Rewards-Script/main?style=flat-square)](https://github.com/hzw190/Microsoft-Rewards-Script/commits/main/) [![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-2f855a?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/) [![pnpm 10.20.0](https://img.shields.io/badge/pnpm-10.20.0-c07309?style=flat-square&logo=pnpm&logoColor=white)](https://pnpm.io/) [![GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-0369a1?style=flat-square)](LICENSE)

# Microsoft Rewards Script

Run Microsoft Rewards tasks in Chromium, reuse saved sign-ins across multiple accounts, and schedule background runs on Windows.

## What it can do

### Two desktop-exclusive tasks

#### Bing Wallpaper · Daily first-search bonus

Checks for the Wallpaper widget offer, skips it when already earned, and verifies progress or points after running. The offer commonly shows **30 points**. Check your account for the actual amount. **Off by default.** Enable `workers.doDailySearchBonus`.

#### Microsoft Rewards desktop app · Weekly exclusive tasks

Processes search tasks that have unlocked and verifies their completion. The Windows reminder can flag tasks that still need attention. **On by default.** Configure `workers.doRewardsAppSearchBonus`.

Availability depends on the account, region, and offer unlock status. Missing offers are skipped, and unverified outcomes are identified in the log or report.

### Other capabilities

- **Everyday activities** · Desktop and mobile Bing searches, Daily Set, Explore on Bing, additional promotions, and punch cards.
- **Bing app activities** · Daily Check-In, Read to Earn, and other available app promotions.
- **Accounts and sessions** · Saved desktop and mobile sessions per account, with search queries based on the account region.
- **Windows background runs** · Scheduled runs, catch-up attempts, and optional ServerChan summaries and desktop task reminders.

## Quick start

Install **Node.js 24+** and **pnpm 10.20.0**, then run the following commands.

```bash
git clone https://github.com/hzw190/Microsoft-Rewards-Script.git
cd Microsoft-Rewards-Script
pnpm install --frozen-lockfile
pnpm run install:browser
pnpm run build
```

**Windows PowerShell**

```powershell
Copy-Item env.example .env
Copy-Item config.example.json config.json
```

**macOS / Linux**

```bash
cp env.example .env
cp config.example.json config.json
```

Set `ACCOUNT_1_EMAIL` and the sign-in settings in `.env`. Leave the password unset for a passwordless account. For a run without a visible browser, set `headless` to `true` in `config.json`.

```sh
pnpm start
```

If Linux is missing Chromium system libraries, run `pnpm exec patchright install --with-deps chromium`.

## Accounts and task settings

- **Add accounts** · Copy an account block in `.env` and change `ACCOUNT_1_*` to `ACCOUNT_2_*` or another slot number. `ACCOUNT_N_LANG_CODE` selects the browser language. `ACCOUNT_N_GEO_LOCALE` defaults to `auto`.
- **Choose tasks** · Toggle entries in `workers` in `config.json`. The desktop-exclusive tasks can also be controlled with `CONFIG_WORKER_DAILY_SEARCH_BONUS` and `CONFIG_WORKER_REWARDS_APP_SEARCH_BONUS`.
- **Control the pace** · `clusters` sets account concurrency, `taskDelay` sets the gap between activities, and `searchSettings.searchDelay` sets the gap between searches. Set `searchSettings.parallelSearching` to `false` to search on desktop and mobile in sequence.
- **Logs and notifications** · Use `debugLogs` for troubleshooting and `webhook` for Discord, Telegram, or ntfy. See the [task settings template](config.example.json) and [account template](env.example) for available fields. Run `node dist/config/ConfigEnvOverrides.js list` to list supported environment overrides.

If sign-in asks for Authenticator approval or a code, save a session from a graphical desktop first. Use an email address configured in `.env`.

```sh
pnpm run manual-login -- user@example.com --platform both
```

Select `--platform desktop` or `--platform mobile` to sign in to one platform only, or add `--fresh` to sign in without using the saved session. Keep `.env`, `config.json`, `sessions/`, and `.automation/` private.

## Windows scheduled runs

After installing, building, and configuring your account, register the tasks from the project root.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\autorun\Run-Daily.ps1 -Install
```

| Scheduled task            | Default time (UTC+8)                             | Purpose                                                                                       |
| ------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `MicrosoftRewardsDaily`   | Daily at a random time between 22:00 and 22:30   | Runs enabled tasks in the background, retries incomplete work, and prepares the daily summary |
| `MicrosoftRewardsCatchUp` | 23:05, 23:15, 23:25, and two minutes after logon | Recovers missed or failed runs and retries unsent notifications                               |

The runner finds `node.exe` on `PATH`. To select a different executable, set `nodePath` in `.automation/runner.json`. For ServerChan notifications, save the SendKey in `.automation/serverchan.key`. Run `cscript //nologo .\scripts\autorun\Launch-Hidden.vbs -CheckOnly` to check the local setup.

## Updates and troubleshooting

Keep your local account settings, sessions, and run history when updating. The config sync adds missing defaults to your existing configuration.

```sh
git pull --ff-only
pnpm install --frozen-lockfile
pnpm run install:browser
pnpm run build
node dist/config/ConfigSync.js sync --patch
```

| Problem                                           | What to check                                                                                                                    |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Chromium is missing or fails to launch            | Run `pnpm run install:browser` again. On Linux, check the system libraries.                                                      |
| A scheduled run cannot sign in                    | Save a session with `pnpm run manual-login`, then check the task logs.                                                           |
| A desktop-exclusive task is skipped or unverified | Check its setting, whether the account shows the offer, and whether the task is unlocked. Check the log for the reported reason. |
| Pages time out                                    | Check your connection. Adjust `globalTimeout` or enable `debugLogs` if needed.                                                   |

When reporting a problem, include your operating system, Node.js version, and affected task. Remove email addresses, cookies, and tokens from logs. [Open an issue](https://github.com/hzw190/Microsoft-Rewards-Script/issues)

## License and credits

[GPL-3.0-or-later](LICENSE). Based on [TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script).
