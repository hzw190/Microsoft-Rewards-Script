<p align="center">
    <img src="docs/assets/readme-banner.webp" alt="Microsoft Rewards Script banner" width="100%">
</p>

<p align="center">
    <a href="README.md">简体中文</a>
    · <strong>English</strong>
    · <a href="README.ja.md">日本語</a>
</p>

<p align="center">
    <a href="https://github.com/hzw190/Microsoft-Rewards-Script/stargazers"><img src="https://img.shields.io/github/stars/hzw190/Microsoft-Rewards-Script?style=flat-square&amp;logo=github" alt="GitHub stars"></a>
    <a href="https://github.com/hzw190/Microsoft-Rewards-Script/commits/main/"><img src="https://img.shields.io/github/last-commit/hzw190/Microsoft-Rewards-Script/main?style=flat-square" alt="Last commit"></a>
    <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-24%2B-2f855a?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white" alt="Node.js 24+"></a>
    <a href="https://pnpm.io/"><img src="https://img.shields.io/badge/pnpm-10.20.0-c07309?style=flat-square&amp;logo=pnpm&amp;logoColor=white" alt="pnpm 10.20.0"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--or--later-0369a1?style=flat-square" alt="GPL-3.0-or-later"></a>
</p>

# Microsoft Rewards Script

Run Microsoft Rewards tasks in Chromium, reuse saved sign-ins across multiple accounts, and schedule background runs on Windows.

## What it can do

| Task                                              | What it does                                                                                                                                                                                                                                                |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Daily Set**                                     | Checks today's set, handles unfinished activities, and verifies completion.                                                                                                                                                                                 |
| **Punch Cards**                                   | Checks available cards and progress on their subtasks. Claiming card rewards has a separate switch.                                                                                                                                                         |
| **App promotions**                                | Checks and handles Bing app promotions currently available to the account.                                                                                                                                                                                  |
| **Bing app check-in streak**                      | Checks existing check-in progress and skips the task if today's check-in is complete.                                                                                                                                                                       |
| **Read to Earn**                                  | Handles available reading activities in the Bing app and verifies points progress.                                                                                                                                                                          |
| **Desktop Bing search**                           | Handles today's remaining desktop searches based on the account's desktop search points progress.                                                                                                                                                           |
| **Mobile Bing search**                            | Handles today's remaining mobile searches based on the account's mobile search points progress.                                                                                                                                                             |
| **Explore on Bing**                               | Handles exploration activities currently available to the account and verifies completion.                                                                                                                                                                  |
| **Additional activities and claimable points**    | Checks available additional activities and attempts to claim points when available.                                                                                                                                                                         |
| **Microsoft Rewards desktop app exclusive tasks** | Handles unlocked weekly search tasks and verifies completion. Windows reminders can flag tasks that still need attention. On by default. Configure `workers.doRewardsAppSearchBonus`.                                                                       |
| **Bing Wallpaper desktop app exclusive task**     | Checks the daily first-search bonus, skips it if it has already been earned, and verifies progress or points afterward. The offer often shows **30 points**. Check your account for the actual amount. Off by default. Enable `workers.doDailySearchBonus`. |
| **Outlook panel points (Explore on Outlook)**     | Opens the Rewards panel in Outlook on the web, completes today's Explore on Outlook cards, and verifies progress. Usually **3 cards for 30 points**. Check your account for the actual amount. On by default. Configure `workers.doOutlookExplore`.         |

**The last three rows are exclusive tasks added in this project (the first two are desktop app exclusive tasks).**

### 👥 Multiple accounts and sessions

Keeps separate desktop and mobile sessions per account. You can choose a browser language, use the account region for search queries, and control how many accounts run concurrently.

### ⏱️ Windows background runs

Schedules background runs and recovers missed runs through Windows Task Scheduler. ServerChan can send run summaries and desktop task reminders.

> [!NOTE]
> Microsoft Rewards offers depend on the account, region, and unlock progress. The script skips missing offers and flags outcomes it cannot verify in the log or summary.

## Quick start

### 1. Clone and build

Install **Node.js 24+** and **pnpm 10.20.0**, then run the following commands.

```bash
git clone https://github.com/hzw190/Microsoft-Rewards-Script.git
cd Microsoft-Rewards-Script
pnpm install --frozen-lockfile
pnpm run install:browser
pnpm run build
```

### 2. Create local config files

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

### 3. Run once

Set `ACCOUNT_1_EMAIL` and the sign-in settings in `.env`. Leave the password unset for a passwordless account. For a run without a visible browser, set `headless` to `true` in `config.json`.

```sh
pnpm start
```

If Linux is missing Chromium system libraries, run `pnpm exec patchright install --with-deps chromium`.

## Accounts and saved sessions

Configure one numbered block per account in `.env`. This example uses automatic region detection and sets the browser language separately. Replace the sample addresses with your own.

```dotenv
ACCOUNT_1_EMAIL=user@example.com
ACCOUNT_1_LANG_CODE=en
ACCOUNT_1_GEO_LOCALE=auto

ACCOUNT_2_EMAIL=another@example.com
```

| Variable                   | Purpose                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------ |
| `ACCOUNT_N_EMAIL`          | Microsoft account email. Each account has its own slot number. You can skip numbers.             |
| `ACCOUNT_N_PASSWORD`       | Account password. Leave it unset for passwordless sign-in.                                       |
| `ACCOUNT_N_TOTP_SECRET`    | Authenticator secret for accounts configured to use TOTP.                                        |
| `ACCOUNT_N_RECOVERY_EMAIL` | Recovery address used by some sign-in verification flows.                                        |
| `ACCOUNT_N_LANG_CODE`      | Browser language, such as `en`, `zh-CN`, or `ja`.                                                |
| `ACCOUNT_N_GEO_LOCALE`     | Account region. With the default `auto`, the region is cached after it is read from the account. |

### Sign in for the first time or refresh a session

If your account needs Authenticator approval or an interactive code, save a session from a graphical desktop first. Use an address already configured in `.env`.

```sh
pnpm run manual-login -- user@example.com --platform both
```

Use `--platform desktop` or `--platform mobile` to save one session, or `both` to sign in to them in sequence. Add `--fresh` when the session is stale. A successful sign-in replaces the saved session. Scheduled runs reuse sessions. If a background run needs interactive verification, return to the manual sign-in command.

> [!IMPORTANT]
> `.env`, `config.json`, `sessions/`, and `.automation/` can contain sign-in data, logs, or notification keys. Keep these private when committing files or sharing logs.

## Choosing tasks and setting the pace

### Example: Enable the added exclusive tasks and search in sequence

Merge the settings below into `config.json` while keeping neighboring settings. Changes apply on the next run. This example leaves the other activity switches at their existing values.

```json
{
    "clusters": 1,
    "workers": {
        "doDailySearchBonus": true,
        "doRewardsAppSearchBonus": true,
        "doOutlookExplore": true
    },
    "taskDelay": {
        "min": "15sec",
        "max": "30sec"
    },
    "searchSettings": {
        "parallelSearching": false,
        "useAccountLocale": true
    }
}
```

### Common task switches

| Setting                                                                                     | What it controls                                                                              |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `workers.doDailySearchBonus`, `workers.doRewardsAppSearchBonus`, `workers.doOutlookExplore` | The Wallpaper first-search bonus, the weekly Rewards desktop tasks, and Outlook panel points. |
| `workers.doDesktopSearch`, `workers.doMobileSearch`                                         | Regular Bing searches for each platform.                                                      |
| `workers.doDailySet`, `workers.doMorePromotions`, `workers.doPunchCards`                    | Daily Set, additional promotions, and punch cards.                                            |
| `workers.doDailyCheckIn`, `workers.doReadToEarn`                                            | Bing app check-in and Read to Earn.                                                           |
| `activities.searchOnBing`                                                                   | Explore on Bing activities.                                                                   |
| `autoClaimPunchcardRewards`                                                                 | Claim completed punch-card rewards. Off by default.                                           |

`clusters` controls account concurrency, and `accountDelay` sets the gap when running accounts in sequence. Use `taskDelay` for the time between activities, and `searchSettings.searchDelay` and `searchSettings.readDelay` for searches and articles. Durations accept strings like `"30sec"` or milliseconds. Maximum delays must be at least as long as minimum delays.

`searchSettings.useAccountLocale` uses the account region to select queries independently of the browser language. Sources include bundled queries, Wikipedia, and RSS feeds. See the [task settings template](config.example.json) and [account template](env.example) for examples.

### Override settings with environment variables

In `.env`, for example, set `CONFIG_WORKER_DAILY_SEARCH_BONUS=true` or `CONFIG_WORKER_REWARDS_APP_SEARCH_BONUS=false`. List every override supported by this version with the following command.

```sh
node dist/config/ConfigEnvOverrides.js list --format env
```

## Windows scheduled runs

After installing, building, and configuring your account, register the tasks from the project root.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\autorun\Run-Daily.ps1 -Install
```

| Scheduled task            | Default time (UTC+8)                             | Purpose                                                                                       |
| ------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `MicrosoftRewardsDaily`   | Daily at a random time between 22:00 and 22:30   | Runs enabled tasks in the background, retries incomplete work, and prepares the daily summary |
| `MicrosoftRewardsCatchUp` | 23:05, 23:15, 23:25, and two minutes after logon | Recovers missed or failed runs and retries unsent notifications                               |

### Check the installation and inspect logs

Run the PowerShell check to verify Node.js, the compiled output, and the project configuration. The runner looks for `node.exe` on `PATH`. To specify a different executable, set `nodePath` in `.automation/runner.json`.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\autorun\Run-Daily.ps1 -CheckOnly
Get-ScheduledTask -TaskName MicrosoftRewardsDaily, MicrosoftRewardsCatchUp
```

Scheduled-run logs live in `.automation/logs/`. The summary and run state live under `.automation/`. A normal run allows up to three attempts, with later attempts limited to incomplete task categories. Catch-up runs execute reward tasks from 22:00 UTC+8 onwards.

### Notifications and manual runs

| To do this                                        | Use this                                                                                                                                       |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Receive daily summaries and desktop app reminders | Save your ServerChan SendKey as a single line in `.automation/serverchan.key`.                                                                 |
| Only check incomplete weekly desktop tasks        | Run `Run-Daily.ps1 -RemindersOnly` in PowerShell. This sends a message when a reminder is due and a key is configured.                         |
| Rebuild today's summary and try sending it again  | Run `Run-Daily.ps1 -RepairNotice` after changing the key or after a failed delivery.                                                           |
| Run a single test pass                            | Run `Run-Daily.ps1 -TestRun`. It runs real tasks, writes to `.automation/manual-tests/`, and can send a test summary when a key is configured. |

Pass these switches to `scripts/autorun/Run-Daily.ps1`. Leave `REWARDS_AUTORUN` unset when starting `pnpm start` manually. Configure Discord, Telegram, and ntfy log notifications under `webhook` in `config.json`.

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

### Useful diagnostic commands

| Command                                                        | Purpose                                                                            |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `pnpm run open-session -- user@example.com --platform desktop` | Open the saved desktop session and see the offers the account actually shows.      |
| `pnpm run clear-sessions -- list`                              | List saved sessions.                                                               |
| `pnpm run clear-sessions -- email user@example.com`            | Delete the selected account's desktop and mobile sessions. Stop active runs first. |
| `pnpm test` / `pnpm run test:autorun`                          | Run the project tests and scheduled-run report tests, respectively.                |

When reporting a problem, include your operating system, Node.js version, and affected task. Remove email addresses, cookies, and tokens from logs. [Open an issue](https://github.com/hzw190/Microsoft-Rewards-Script/issues)

## License and credits

[GPL-3.0-or-later](LICENSE). Based on [TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script).
