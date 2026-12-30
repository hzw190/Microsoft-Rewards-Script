![Microsoft Rewards Script 项目横幅](docs/assets/readme-banner.webp)

**简体中文** · [English](README.en.md) · [日本語](README.ja.md)

[![GitHub stars](https://img.shields.io/github/stars/hzw190/Microsoft-Rewards-Script?style=flat-square&logo=github)](https://github.com/hzw190/Microsoft-Rewards-Script/stargazers) [![Last commit](https://img.shields.io/github/last-commit/hzw190/Microsoft-Rewards-Script/main?style=flat-square)](https://github.com/hzw190/Microsoft-Rewards-Script/commits/main/) [![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-2f855a?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/) [![pnpm 10.20.0](https://img.shields.io/badge/pnpm-10.20.0-c07309?style=flat-square&logo=pnpm&logoColor=white)](https://pnpm.io/) [![GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-0369a1?style=flat-square)](LICENSE)

# Microsoft Rewards Script

用 Chromium 运行 Microsoft Rewards 日常任务，复用登录会话、管理多个账户，并在 Windows 上安排后台运行。

## 能做什么

### 两项桌面专属任务

#### Bing 壁纸应用 · 每日首搜奖励

检查壁纸组件的首搜奖励，已到账时跳过，执行后复核进度或积分。常见奖励为 **30 积分**，实际额度以账户页面为准。**默认关闭**，通过 `workers.doDailySearchBonus` 启用。

#### Microsoft Rewards 桌面应用 · 每周专属任务

处理当前已解锁的搜索任务，并复核完成状态。Windows 提醒可提示仍需处理的任务。**默认开启**，通过 `workers.doRewardsAppSearchBonus` 控制。

两项任务均按账户资格、地区和活动解锁状态运行。没有活动时会跳过，无法确认的结果会在日志或报告里标出。

### 其他功能

- **日常活动** · 桌面和移动端 Bing 搜索、每日任务集、“在 Bing 上探索”、额外活动和打卡卡片。
- **Bing App 活动** · 每日签到、阅读赚积分及其他可用 App 活动。
- **多账户与会话** · 为每个账户保存桌面和移动端会话，可按账户地区选择搜索词。
- **Windows 后台运行** · 通过任务计划程序定时执行、补跑未完成任务，并可用 Server酱发送汇总与桌面任务提醒。

## 快速开始

准备 **Node.js 24+** 和 **pnpm 10.20.0**，然后执行以下命令。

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

在 `.env` 中填写 `ACCOUNT_1_EMAIL`，按账号的登录方式填写其余设置。使用无密码登录时可留空密码。需要关闭浏览器窗口时，将 `config.json` 的 `headless` 设为 `true`。

```sh
pnpm start
```

如果 Linux 上缺少 Chromium 系统依赖，执行 `pnpm exec patchright install --with-deps chromium`。

## 账户与任务设置

- **添加账户** · 在 `.env` 中复制一组账户变量，将 `ACCOUNT_1_*` 改为 `ACCOUNT_2_*` 或其他编号。`ACCOUNT_N_LANG_CODE` 设置浏览器语言，`ACCOUNT_N_GEO_LOCALE` 默认 `auto`。
- **选择任务** · 在 `config.json` 的 `workers` 中启用所需任务。两项桌面任务也可使用 `CONFIG_WORKER_DAILY_SEARCH_BONUS` 和 `CONFIG_WORKER_REWARDS_APP_SEARCH_BONUS` 环境变量控制。
- **运行节奏** · `clusters` 控制账户并发，`taskDelay` 控制活动间隔，`searchSettings.searchDelay` 控制搜索间隔。要顺序执行桌面和移动端搜索，将 `searchSettings.parallelSearching` 设为 `false`。
- **日志与通知** · `debugLogs` 可输出排障信息，`webhook` 可配置 Discord、Telegram 和 ntfy。完整字段见 [任务配置模板](config.example.json) 和 [账户配置模板](env.example)。执行 `node dist/config/ConfigEnvOverrides.js list` 可查看支持的配置环境变量。

如登录需要 Authenticator 确认或手动输入验证码，在有桌面界面的环境中先保存会话。将示例邮箱换成 `.env` 中配置的地址。

```sh
pnpm run manual-login -- user@example.com --platform both
```

可指定 `--platform desktop` 或 `--platform mobile` 只登录一个端，或追加 `--fresh` 忽略已有会话重新登录。请妥善保管 `.env`、`config.json`、`sessions/` 和 `.automation/`。

## Windows 定时运行

在完成安装、构建和账户配置后，从项目根目录注册计划任务。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\autorun\Run-Daily.ps1 -Install
```

| 计划任务                  | 默认时间（北京时间）                   | 用途                                             |
| ------------------------- | -------------------------------------- | ------------------------------------------------ |
| `MicrosoftRewardsDaily`   | 每天 22:00–22:30 内随机启动            | 后台执行已启用任务，重试未完成项目，汇总当天结果 |
| `MicrosoftRewardsCatchUp` | 23:05、23:15、23:25，以及登录后 2 分钟 | 补跑漏跑或失败的任务，并重试未发送的通知         |

脚本默认从 `PATH` 查找 `node.exe`。需要指定路径时，在 `.automation/runner.json` 中填写 `nodePath`。使用 Server酱通知时，把 SendKey 单独存入 `.automation/serverchan.key`。运行 `cscript //nologo .\scripts\autorun\Launch-Hidden.vbs -CheckOnly` 可检查本机运行条件。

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

报告问题时请注明系统、Node.js 版本和出错的任务，并从日志中移除邮箱、Cookie 和令牌。[提交 Issue](https://github.com/hzw190/Microsoft-Rewards-Script/issues)

## 许可证与致谢

本项目采用 [GPL-3.0-or-later](LICENSE)，基于 [TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script) 开发。
