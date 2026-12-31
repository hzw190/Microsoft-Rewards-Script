<p align="center">
    <img src="docs/assets/readme-banner.webp" alt="Microsoft Rewards Script 项目横幅" width="100%">
</p>

<p align="center">
    <strong>简体中文</strong>
    · <a href="README.en.md">English</a>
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

用 Chromium 运行 Microsoft Rewards 日常任务，复用登录会话、管理多个账户，并在 Windows 上安排后台运行。

## 能做什么

| 任务                                      | 处理内容                                                                                                                                                             |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **每日任务集（Daily Set）**               | 检查当天的任务集，处理尚未完成的活动，并复核完成状态。                                                                                                               |
| **打卡卡片（Punch Card）**                | 检查可用卡片及子任务进度。卡片领奖有独立开关。                                                                                                                       |
| **应用推广**                              | 检查并处理账户当前可用的 Bing App 推广活动。                                                                                                                         |
| **Bing App 连续签到**                     | 检查已有签到进度，当天已完成时跳过。                                                                                                                                 |
| **读文章赚积分**                          | 处理 Bing App 中可用的阅读活动，并复核积分进度。                                                                                                                     |
| **桌面端 Bing 搜索**                      | 根据桌面端搜索积分进度处理当天剩余任务。                                                                                                                             |
| **移动端 Bing 搜索**                      | 根据移动端搜索积分进度处理当天剩余任务。                                                                                                                             |
| **在 Bing 上探索**                        | 处理账户当前可用的探索活动，并复核完成状态。                                                                                                                         |
| **额外活动与可领取积分**                  | 检查账户当前可用的额外活动，有可领取的积分时尝试领取。                                                                                                               |
| **Microsoft Rewards 桌面应用专属任务**    | 处理每周已解锁的搜索任务，并复核完成状态。Windows 提醒可提示仍需处理的任务。默认开启，通过 `workers.doRewardsAppSearchBonus` 控制。                                  |
| **Bing 壁纸桌面应用专属任务**             | 检查每日首搜奖励，已到账时跳过，执行后复核进度或积分。常见奖励为 **30 积分**，以账户页面为准。默认关闭，通过 `workers.doDailySearchBonus` 启用。                     |
| **Outlook 面板积分（在 Outlook 中探索）** | 打开 Outlook 网页版右侧积分商城面板，完成当天的探索卡片并复核进度。常见为 **3 张卡片、共 30 积分**，以账户页面为准。默认开启，通过 `workers.doOutlookExplore` 控制。 |

**表格最后三项是我们在原项目基础上新增的专属奖励任务（其中前两项为桌面应用专属任务）。**

### 👥 多账户与会话

为每个账户分别保存桌面与移动端登录会话。可以按账户地区选择搜索词、设置浏览器语言，也可以控制多个账户的并发数。

### ⏱️ Windows 后台运行

使用 Windows 任务计划程序安排后台运行、补跑漏跑任务。可通过 Server酱接收结果汇总和桌面任务提醒。

> [!NOTE]
> 活动由 Microsoft Rewards 按账户、地区及解锁进度提供。脚本会跳过缺失的活动，无法确认结果的任务会在日志或汇总里标出。

## 快速开始

### 1. 下载并构建

准备 **Node.js 24+** 和 **pnpm 10.20.0**，然后执行以下命令。

```bash
git clone https://github.com/hzw190/Microsoft-Rewards-Script.git
cd Microsoft-Rewards-Script
pnpm install --frozen-lockfile
pnpm run install:browser
pnpm run build
```

### 2. 创建本地配置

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

### 3. 运行一次

在 `.env` 中填写 `ACCOUNT_1_EMAIL`，按账号的登录方式填写其余设置。使用无密码登录时可留空密码。需要关闭浏览器窗口时，将 `config.json` 的 `headless` 设为 `true`。

```sh
pnpm start
```

如果 Linux 上缺少 Chromium 系统依赖，执行 `pnpm exec patchright install --with-deps chromium`。

## 账户与登录会话

在 `.env` 中按编号配置账户。以下示例使用自动识别的账户地区，浏览器语言单独设为中文。邮箱改成你自己的地址。

```dotenv
ACCOUNT_1_EMAIL=user@example.com
ACCOUNT_1_LANG_CODE=zh-CN
ACCOUNT_1_GEO_LOCALE=auto

ACCOUNT_2_EMAIL=another@example.com
```

| 变量                       | 用途                                                    |
| -------------------------- | ------------------------------------------------------- |
| `ACCOUNT_N_EMAIL`          | Microsoft 账户邮箱。每个账户使用独立编号，允许跳号。    |
| `ACCOUNT_N_PASSWORD`       | 登录密码。使用无密码登录时可留空。                      |
| `ACCOUNT_N_TOTP_SECRET`    | 已配置 TOTP 的账户可填写验证码密钥。                    |
| `ACCOUNT_N_RECOVERY_EMAIL` | 部分验证流程需要的辅助邮箱。                            |
| `ACCOUNT_N_LANG_CODE`      | 浏览器语言，例如 `zh-CN`、`en`、`ja`。                  |
| `ACCOUNT_N_GEO_LOCALE`     | 账户地区。默认 `auto`，会在读取到账户国家或地区后缓存。 |

### 首次登录或更换会话

如果登录需要 Authenticator 确认或手动输入验证码，在有桌面界面的设备上先保存登录会话。将命令中的邮箱替换为 `.env` 中已配置的地址。

```sh
pnpm run manual-login -- user@example.com --platform both
```

`--platform desktop` 和 `--platform mobile` 可只登录一端；`both` 会依次登录两端。已有会话失效时可加 `--fresh`，重新登录成功后再替换保存的会话。定时运行会尝试复用会话，后台任务需要验证码输入时请回到这个手动流程。

> [!IMPORTANT]
> `.env`、`config.json`、`sessions/` 和 `.automation/` 可能含有登录信息、日志或通知密钥。提交代码和分享日志前请检查这些文件。

## 选择任务与调整节奏

### 示例：开启新增专属任务，按顺序运行搜索

把下面的值合并到 `config.json`。保留已有配置中同级的其他项目，下一次运行会读取更新后的值。这个示例不会改变其他活动的开关。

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

### 常用任务开关

| 设置位置                                                                                    | 用途                                                         |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `workers.doDailySearchBonus`、`workers.doRewardsAppSearchBonus`、`workers.doOutlookExplore` | 壁纸应用首搜奖励、Rewards 桌面应用周任务、Outlook 面板积分。 |
| `workers.doDesktopSearch`、`workers.doMobileSearch`                                         | 分别控制两端的常规 Bing 搜索。                               |
| `workers.doDailySet`、`workers.doMorePromotions`、`workers.doPunchCards`                    | 分别控制每日任务集、额外活动和打卡卡片。                     |
| `workers.doDailyCheckIn`、`workers.doReadToEarn`                                            | 分别控制 Bing App 签到和阅读赚积分。                         |
| `activities.searchOnBing`                                                                   | 控制“在 Bing 上探索”活动。                                   |
| `autoClaimPunchcardRewards`                                                                 | 自动领取已完成打卡卡片的奖励，默认关闭。                     |

`clusters` 控制账户并发，`accountDelay` 控制顺序运行的账户间等待。`taskDelay` 用于活动间隔，`searchSettings.searchDelay` 和 `searchSettings.readDelay` 分别控制搜索和阅读间隔。时长可用 `"30sec"` 这样的字符串或毫秒数，最大值应不小于最小值。

`searchSettings.useAccountLocale` 按账户地区选择搜索词，可与浏览器语言分开设置。搜索来源可以配置为本地词库、维基百科或 RSS 等。查看 [任务配置模板](config.example.json) 和 [账户配置模板](env.example) 获取字段示例。

### 用环境变量覆盖配置

例如在 `.env` 设置 `CONFIG_WORKER_DAILY_SEARCH_BONUS=true` 或 `CONFIG_WORKER_REWARDS_APP_SEARCH_BONUS=false`。执行以下命令以查看当前版本支持的全部覆盖项。

```sh
node dist/config/ConfigEnvOverrides.js list --format env
```

## Windows 定时运行

在完成安装、构建和账户配置后，从项目根目录注册计划任务。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\autorun\Run-Daily.ps1 -Install
```

| 计划任务                  | 默认时间（北京时间）                   | 用途                                             |
| ------------------------- | -------------------------------------- | ------------------------------------------------ |
| `MicrosoftRewardsDaily`   | 每天 22:00–22:30 内随机启动            | 后台执行已启用任务，重试未完成项目，汇总当天结果 |
| `MicrosoftRewardsCatchUp` | 23:05、23:15、23:25，以及登录后 2 分钟 | 补跑漏跑或失败的任务，并重试未发送的通知         |

### 检查计划任务与查看日志

注册前可直接在 PowerShell 中运行检查，命令会检查 Node.js、编译产物及项目配置。需要指定 Node.js 路径时，在 `.automation/runner.json` 中设置 `nodePath`。脚本默认从 `PATH` 查找 `node.exe`。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\autorun\Run-Daily.ps1 -CheckOnly
Get-ScheduledTask -TaskName MicrosoftRewardsDaily, MicrosoftRewardsCatchUp
```

正式运行时，日志写入 `.automation/logs/`，汇总与当天的运行状态也保存在 `.automation/`。正常任务最多执行三轮，后续轮次只重试尚未完成的任务类别。补跑在北京时间 22:00 后执行奖励任务。

### 通知与手动运行

| 需求                       | 操作                                                                                                                  |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 接收每日汇总和桌面应用提醒 | 将 Server酱 SendKey 存到 `.automation/serverchan.key`，文件内只留密钥一行。                                           |
| 只检查未完成的每周桌面任务 | 用 PowerShell 运行 `Run-Daily.ps1 -RemindersOnly`。有需要提醒的任务且已配置密钥时才推送。                             |
| 重新生成并尝试推送今日汇总 | 运行 `Run-Daily.ps1 -RepairNotice`，适合更换密钥或原推送失败后使用。                                                  |
| 单独试跑一轮               | 运行 `Run-Daily.ps1 -TestRun`。它会执行实际任务，日志写入 `.automation/manual-tests/`，并可在配置密钥后发送测试汇总。 |

上述参数用在 `scripts/autorun/Run-Daily.ps1`。手动执行 `pnpm start` 时，让 `REWARDS_AUTORUN` 保持未设置。Discord、Telegram 和 ntfy 的日志通知通过 `config.json` 的 `webhook` 配置。

## 更新与排障

更新时保留本地账户配置、会话和运行记录。同步命令为已有配置补充缺失的默认字段。

```sh
git pull --ff-only
pnpm install --frozen-lockfile
pnpm run install:browser
pnpm run build
node dist/config/ConfigSync.js sync --patch
```

| 情况                       | 处理方式                                                                   |
| -------------------------- | -------------------------------------------------------------------------- |
| Chromium 找不到或无法启动  | 重新运行 `pnpm run install:browser`。Linux 检查系统依赖。                  |
| 定时任务无法完成登录       | 先用 `pnpm run manual-login` 保存会话，再检查任务日志。                    |
| 桌面专属任务被跳过或未确认 | 核对开关、账户页面是否提供活动，以及任务是否已解锁。在日志中查找具体原因。 |
| 页面加载超时               | 检查网络，必要时调整 `globalTimeout` 或打开 `debugLogs`。                  |

### 常用检查命令

| 命令                                                           | 用途                                             |
| -------------------------------------------------------------- | ------------------------------------------------ |
| `pnpm run open-session -- user@example.com --platform desktop` | 打开已保存的桌面会话，检查该账户实际看到的任务。 |
| `pnpm run clear-sessions -- list`                              | 查看当前保存的会话。                             |
| `pnpm run clear-sessions -- email user@example.com`            | 清除指定账户的两端会话。先停止正在运行的任务。   |
| `pnpm test` / `pnpm run test:autorun`                          | 分别运行项目测试和定时任务报表测试。             |

报告问题时请注明系统、Node.js 版本和出错的任务，并从日志中移除邮箱、Cookie 和令牌。[提交 Issue](https://github.com/hzw190/Microsoft-Rewards-Script/issues)

## 许可证与致谢

本项目采用 [GPL-3.0-or-later](LICENSE)，基于 [TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script) 开发。
