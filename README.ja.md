<p align="center">
    <img src="docs/assets/readme-banner.webp" alt="Microsoft Rewards Script のバナー" width="100%">
</p>

<p align="center">
    <a href="README.md">简体中文</a>
    · <a href="README.en.md">English</a>
    · <strong>日本語</strong>
</p>

<p align="center">
    <a href="https://github.com/hzw190/Microsoft-Rewards-Script/stargazers"><img src="https://img.shields.io/github/stars/hzw190/Microsoft-Rewards-Script?style=flat-square&amp;logo=github" alt="GitHub stars"></a>
    <a href="https://github.com/hzw190/Microsoft-Rewards-Script/commits/main/"><img src="https://img.shields.io/github/last-commit/hzw190/Microsoft-Rewards-Script/main?style=flat-square" alt="Last commit"></a>
    <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-24%2B-2f855a?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white" alt="Node.js 24+"></a>
    <a href="https://pnpm.io/"><img src="https://img.shields.io/badge/pnpm-10.20.0-c07309?style=flat-square&amp;logo=pnpm&amp;logoColor=white" alt="pnpm 10.20.0"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--or--later-0369a1?style=flat-square" alt="GPL-3.0-or-later"></a>
</p>

# Microsoft Rewards Script

Chromium で Microsoft Rewards のタスクを実行できるスクリプトです。複数アカウントのログイン状態を保存し、Windows ではバックグラウンドで定期実行できます。

## できること

| タスク                                             | 内容                                                                                                                                                                                                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **デイリーセット（Daily Set）**                    | 当日のデイリーセットを確認し、未完了のタスクを処理して完了状況を再確認します。                                                                                                                                                                    |
| **パンチカード（Punch Card）**                     | 利用可能なカードと各タスクの進捗を確認します。カード報酬の受け取りは個別に設定できます。                                                                                                                                                          |
| **アプリのプロモーション**                         | アカウントで利用できる Bing アプリのプロモーションを確認し、対象のタスクを処理します。                                                                                                                                                            |
| **Bing アプリの連続チェックイン**                  | チェックインの進捗を確認し、当日分が完了済みの場合はスキップします。                                                                                                                                                                              |
| **記事を読んでポイントを獲得（Read to Earn）**     | Bing アプリで利用可能な記事閲覧タスクを処理し、ポイントの進捗を再確認します。                                                                                                                                                                     |
| **PC 版 Bing 検索**                                | PC 版の検索ポイントの進捗に応じて、当日の残りの検索タスクを処理します。                                                                                                                                                                           |
| **モバイル版 Bing 検索**                           | モバイル版の検索ポイントの進捗に応じて、当日の残りの検索タスクを処理します。                                                                                                                                                                      |
| **Bing で探索**                                    | アカウントで利用可能な探索タスクを処理し、完了状況を再確認します。                                                                                                                                                                                |
| **追加タスクと受け取り可能なポイント**             | 利用可能な追加タスクを確認し、受け取れるポイントがあれば獲得を試みます。                                                                                                                                                                          |
| **Microsoft Rewards デスクトップアプリ限定タスク** | 解放済みの週替わり検索タスクを処理し、完了状況を再確認します。Windows の通知で未対応のタスクを確認できます。初期設定はオンで、`workers.doRewardsAppSearchBonus` で変更できます。                                                                  |
| **Bing 壁紙デスクトップアプリ限定タスク**          | 当日の初回検索ボーナスを確認します。獲得済みの場合はスキップし、実行後に進捗またはポイントを再確認します。通常は **30 ポイント**です。実際の付与額はアカウントの表示に従います。初期設定はオフで、`workers.doDailySearchBonus` で有効にできます。 |
| **Outlook パネルのポイント（Explore on Outlook）** | Outlook Web のポイント パネルを開き、当日の Explore on Outlook カードを処理して進捗を再確認します。通常は **3 枚で合計 30 ポイント**です。実際の付与額はアカウントの表示に従います。初期設定はオンで、`workers.doOutlookExplore` で変更できます。 |

**表の最後の 3 項目は、元のプロジェクトをベースに独自に追加した限定タスクです（うち最初の 2 項目はデスクトップアプリ限定タスクです）。**

### 👥 複数アカウントとセッション

アカウントごとに PC とモバイルのセッションを保存します。ブラウザーの言語、地域に合わせた検索語、アカウントの同時実行数を設定できます。

### ⏱️ Windows のバックグラウンド実行

Windows タスクスケジューラで定期実行し、未実行分を補います。ServerChan を使うと実行結果とデスクトップタスクのリマインダーを受け取れます。

> [!NOTE]
> 利用できる特典はアカウント、地域、タスクの解放状況によって異なります。対象外の特典はスキップされ、実行結果を確認できない場合はログやレポートに表示されます。

## クイックスタート

### 1. ソースを取得してビルドする

**Node.js 24 以降**と **pnpm 10.20.0** を用意して、次のコマンドを実行します。

```bash
git clone https://github.com/hzw190/Microsoft-Rewards-Script.git
cd Microsoft-Rewards-Script
pnpm install --frozen-lockfile
pnpm run install:browser
pnpm run build
```

### 2. ローカル設定を作成する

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

### 3. 最初の実行

`.env` に `ACCOUNT_1_EMAIL` とログインに必要な設定を入力します。パスワードレスのアカウントではパスワードは省略できます。ブラウザーの画面を表示しない場合は、`config.json` の `headless` を `true` に設定します。

```sh
pnpm start
```

Linux で Chromium のシステムライブラリが不足している場合は、`pnpm exec patchright install --with-deps chromium` を実行します。

## アカウントと保存済みセッション

`.env` にアカウントごとの設定を追加します。次の例では地域を自動で取得し、ブラウザーの言語を日本語に設定しています。メールアドレスは実際のものに置き換えます。

```dotenv
ACCOUNT_1_EMAIL=user@example.com
ACCOUNT_1_LANG_CODE=ja
ACCOUNT_1_GEO_LOCALE=auto

ACCOUNT_2_EMAIL=another@example.com
```

| 変数                       | 用途                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------ |
| `ACCOUNT_N_EMAIL`          | Microsoft アカウントのメールアドレス。アカウントごとに番号を付けます。欠番があっても構いません。 |
| `ACCOUNT_N_PASSWORD`       | アカウントのパスワード。パスワードレスの場合は省略できます。                                     |
| `ACCOUNT_N_TOTP_SECRET`    | TOTP を使うアカウントの認証用シークレット。                                                      |
| `ACCOUNT_N_RECOVERY_EMAIL` | 一部の本人確認で使用する回復用メールアドレス。                                                   |
| `ACCOUNT_N_LANG_CODE`      | `ja`、`en`、`zh-CN` などのブラウザー言語。                                                       |
| `ACCOUNT_N_GEO_LOCALE`     | アカウントの地域。初期値の `auto` では、アカウントから取得した地域が保存されます。               |

### 初回ログインとセッションの更新

Authenticator の承認や確認コードが必要な場合は、画面を表示できる環境で先にセッションを保存します。メールアドレスは `.env` に登録したものを指定してください。

```sh
pnpm run manual-login -- user@example.com --platform both
```

`--platform desktop` または `--platform mobile` を指定すると片方のセッションを保存します。`both` では両方に順番にログインします。セッションが古くなった場合は `--fresh` を追加します。ログイン成功後に保存済みセッションが更新されます。定期実行で手動の本人確認が必要になったときも、このコマンドを使用します。

> [!IMPORTANT]
> `.env`、`config.json`、`sessions/`、`.automation/` には認証情報、ログ、通知用のキーが含まれる場合があります。コミットやログ共有の際は公開しないでください。

## タスクの選択と実行間隔

### 設定例：追加した限定タスクを有効にし、検索を順番に実行する

次の値を `config.json` に反映します。同じ階層にある既存の設定は残してください。変更は次回実行時に反映され、ほかのタスクのオン・オフは維持されます。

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

### 主なタスク設定

| 設定項目                                                                                    | 用途                                                                                                 |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `workers.doDailySearchBonus`、`workers.doRewardsAppSearchBonus`、`workers.doOutlookExplore` | 壁紙アプリの初回検索ボーナス、Rewards デスクトップアプリの週替わりタスク、Outlook パネルのポイント。 |
| `workers.doDesktopSearch`、`workers.doMobileSearch`                                         | PC とモバイルそれぞれの通常の Bing 検索。                                                            |
| `workers.doDailySet`、`workers.doMorePromotions`、`workers.doPunchCards`                    | デイリーセット、追加プロモーション、パンチカード。                                                   |
| `workers.doDailyCheckIn`、`workers.doReadToEarn`                                            | Bing アプリのチェックインと記事の閲覧タスク。                                                        |
| `activities.searchOnBing`                                                                   | Bing で探索。                                                                                        |
| `autoClaimPunchcardRewards`                                                                 | 完了したパンチカード報酬の自動受け取り。初期設定はオフ。                                             |

`clusters` はアカウントの同時実行数、`accountDelay` は順番にアカウントを切り替える場合の待機時間です。`taskDelay` でタスク間隔を、`searchSettings.searchDelay` と `searchSettings.readDelay` で検索と記事閲覧の間隔を設定できます。時間には `"30sec"` のような文字列かミリ秒数を指定します。最大値は最小値以上に設定します。

`searchSettings.useAccountLocale` を有効にすると、ブラウザーの表示言語とは別に、アカウントの地域に合わせて検索語を選択します。内蔵の検索語リスト、Wikipedia、RSS などを利用できます。設定例は [タスク設定のテンプレート](config.example.json) と [アカウント設定のテンプレート](env.example) にあります。

### 環境変数による上書き

たとえば `.env` に `CONFIG_WORKER_DAILY_SEARCH_BONUS=true` や `CONFIG_WORKER_REWARDS_APP_SEARCH_BONUS=false` を設定できます。利用可能な環境変数の一覧は、次のコマンドで確認できます。

```sh
node dist/config/ConfigEnvOverrides.js list --format env
```

## Windows の定期実行

インストール、ビルド、アカウント設定を済ませてから、プロジェクトのルートでタスクを登録します。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\autorun\Run-Daily.ps1 -Install
```

| タスク名                  | 初期時刻（UTC+8）                            | 用途                                                                   |
| ------------------------- | -------------------------------------------- | ---------------------------------------------------------------------- |
| `MicrosoftRewardsDaily`   | 毎日 22:00–22:30 の間にランダムで開始        | 有効なタスクをバックグラウンドで実行し、未完了分を再試行して結果を集計 |
| `MicrosoftRewardsCatchUp` | 23:05、23:15、23:25、およびログオンの 2 分後 | 未実行・失敗分を再実行し、未送信の通知を再試行                         |

### 登録内容とログを確認する

PowerShell から Node.js、ビルド結果、プロジェクト設定を確認できます。スクリプトは `PATH` から `node.exe` を探します。別の実行ファイルを使う場合は `.automation/runner.json` で `nodePath` を設定してください。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\autorun\Run-Daily.ps1 -CheckOnly
Get-ScheduledTask -TaskName MicrosoftRewardsDaily, MicrosoftRewardsCatchUp
```

定期実行のログは `.automation/logs/` に、集計と実行状況は `.automation/` に保存されます。通常の実行は最大 3 回で、再試行では未完了のカテゴリだけを実行します。補完タスクがポイント獲得の操作を行うのは UTC+8 の 22:00 以降です。

### 通知と手動実行

| 目的                                         | 操作                                                                                                                                                                   |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 日次集計とデスクトップアプリの通知を受け取る | ServerChan の SendKey を `.automation/serverchan.key` に 1 行で保存します。                                                                                            |
| 未完了の週替わりタスクだけを確認する         | PowerShell で `Run-Daily.ps1 -RemindersOnly` を実行します。通知対象のタスクがあり、キーが設定されている場合に送信します。                                              |
| 当日の集計を作り直して送信する               | キーを変更した後や送信が失敗した後に `Run-Daily.ps1 -RepairNotice` を実行します。                                                                                      |
| テストとして 1 回だけ実行する                | `Run-Daily.ps1 -TestRun` を実行します。実際のタスクを実行し、ログを `.automation/manual-tests/` に保存します。キーを設定している場合はテスト結果の通知も送信できます。 |

各オプションは `scripts/autorun/Run-Daily.ps1` に渡します。`pnpm start` で手動実行するときは `REWARDS_AUTORUN` を設定しないでください。Discord、Telegram、ntfy へのログ通知は `config.json` の `webhook` で設定します。

## 更新とトラブルシューティング

更新時はローカルのアカウント設定、セッション、実行履歴を残してください。設定同期コマンドは既存の設定に不足している初期値を補います。

```sh
git pull --ff-only
pnpm install --frozen-lockfile
pnpm run install:browser
pnpm run build
node dist/config/ConfigSync.js sync --patch
```

| 状況                                                             | 確認すること                                                                                     |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Chromium が見つからない、または起動しない                        | `pnpm run install:browser` をやり直します。Linux ではシステムライブラリも確認します。            |
| 定期実行でログインできない                                       | `pnpm run manual-login` でセッションを保存し、タスクのログを確認します。                         |
| デスクトップ限定タスクがスキップされた、または完了を確認できない | タスクの設定、アカウントに特典が表示されるか、解放済みかを確認します。詳細はログに表示されます。 |
| ページがタイムアウトする                                         | 通信状況を確認し、必要に応じて `globalTimeout` を調整するか `debugLogs` を有効にします。         |

### 診断に使えるコマンド

| コマンド                                                       | 用途                                                                                              |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `pnpm run open-session -- user@example.com --platform desktop` | 保存済みのデスクトップセッションを開き、アカウントに表示されている特典を確認します。              |
| `pnpm run clear-sessions -- list`                              | 保存済みセッションの一覧を表示します。                                                            |
| `pnpm run clear-sessions -- email user@example.com`            | 指定したアカウントの PC・モバイルのセッションを削除します。先に実行中のタスクを停止してください。 |
| `pnpm test` / `pnpm run test:autorun`                          | プロジェクトのテストと定期実行レポートのテストを実行します。                                      |

不具合を報告するときは、OS、Node.js のバージョン、対象タスクを記載してください。ログを添付する場合はメールアドレス、Cookie、トークンを取り除いてください。[Issue を作成する](https://github.com/hzw190/Microsoft-Rewards-Script/issues)

## ライセンスと謝辞

[GPL-3.0-or-later](LICENSE)。[TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script) をベースに開発しています。
