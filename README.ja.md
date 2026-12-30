![Microsoft Rewards Script のバナー](docs/assets/readme-banner.webp)

[简体中文](README.md) · [English](README.en.md) · **日本語**

[![GitHub stars](https://img.shields.io/github/stars/hzw190/Microsoft-Rewards-Script?style=flat-square&logo=github)](https://github.com/hzw190/Microsoft-Rewards-Script/stargazers) [![Last commit](https://img.shields.io/github/last-commit/hzw190/Microsoft-Rewards-Script/main?style=flat-square)](https://github.com/hzw190/Microsoft-Rewards-Script/commits/main/) [![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-2f855a?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/) [![pnpm 10.20.0](https://img.shields.io/badge/pnpm-10.20.0-c07309?style=flat-square&logo=pnpm&logoColor=white)](https://pnpm.io/) [![GPL-3.0-or-later](https://img.shields.io/badge/License-GPL--3.0--or--later-0369a1?style=flat-square)](LICENSE)

# Microsoft Rewards Script

Chromium で Microsoft Rewards のタスクを実行できるスクリプトです。複数アカウントのログイン状態を保存し、Windows ではバックグラウンドで定期実行できます。

## できること

### デスクトップ限定の 2 つのタスク

#### Bing 壁紙アプリ · 1 日の初回検索ボーナス

壁紙ウィジェットの初回検索ボーナスを確認します。獲得済みならスキップし、実行後に進捗やポイントを再確認します。通常は **30 ポイント**の特典です。実際の付与額はアカウントの表示に従います。**初期設定はオフ**です。`workers.doDailySearchBonus` で有効にできます。

#### Microsoft Rewards デスクトップアプリ · 週替わり限定タスク

解放済みの検索タスクを処理して、完了状況を確認します。Windows の通知で未対応のタスクを確認できます。**初期設定はオン**です。`workers.doRewardsAppSearchBonus` で変更できます。

利用可否はアカウント、地域、タスクの解放状況によって異なります。対象外の特典はスキップされ、結果を確認できない場合はログやレポートに表示されます。

### その他の機能

- **日々のタスク** · PC・モバイルの Bing 検索、デイリーセット、Bing で探索、追加プロモーション、パンチカード。
- **Bing アプリのタスク** · 毎日チェックイン、記事を読んでポイントを獲得、その他の対象プロモーション。
- **複数アカウントとセッション** · アカウントごとに PC・モバイルのセッションを保存し、地域に合わせた検索語を選択できます。
- **Windows の定期実行** · バックグラウンド実行、未完了分の再試行、ServerChan による実行結果やデスクトップタスクの通知に対応します。

## クイックスタート

**Node.js 24 以降**と **pnpm 10.20.0** を用意して、次のコマンドを実行します。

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

`.env` に `ACCOUNT_1_EMAIL` とログインに必要な設定を入力します。パスワードレスのアカウントではパスワードは省略できます。ブラウザーの画面を表示しない場合は、`config.json` の `headless` を `true` に設定します。

```sh
pnpm start
```

Linux で Chromium のシステムライブラリが不足している場合は、`pnpm exec patchright install --with-deps chromium` を実行します。

## アカウントとタスクの設定

- **アカウントの追加** · `.env` のアカウント設定をコピーし、`ACCOUNT_1_*` を `ACCOUNT_2_*` などに変更します。`ACCOUNT_N_LANG_CODE` はブラウザーの言語です。`ACCOUNT_N_GEO_LOCALE` の初期値は `auto` です。
- **タスクの選択** · `config.json` の `workers` を編集します。デスクトップ限定タスクは `CONFIG_WORKER_DAILY_SEARCH_BONUS` と `CONFIG_WORKER_REWARDS_APP_SEARCH_BONUS` でも設定できます。
- **実行間隔** · `clusters` はアカウントの同時実行数、`taskDelay` はタスク間隔、`searchSettings.searchDelay` は検索間隔です。PC とモバイルの検索を順番に実行するには、`searchSettings.parallelSearching` を `false` に設定します。
- **ログと通知** · 調査には `debugLogs` を使用します。`webhook` では Discord、Telegram、ntfy を設定できます。設定項目は [タスク設定のテンプレート](config.example.json) と [アカウント設定のテンプレート](env.example) にあります。対応する環境変数は `node dist/config/ConfigEnvOverrides.js list` で確認できます。

Authenticator の承認や確認コードが必要な場合は、画面を表示できる環境で先にセッションを保存します。メールアドレスは `.env` に登録したものを指定してください。

```sh
pnpm run manual-login -- user@example.com --platform both
```

片方だけログインするには `--platform desktop` または `--platform mobile` を指定します。保存済みのセッションを使わずにログインする場合は `--fresh` を追加します。`.env`、`config.json`、`sessions/`、`.automation/` は公開しないでください。

## Windows の定期実行

インストール、ビルド、アカウント設定を済ませてから、プロジェクトのルートでタスクを登録します。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\autorun\Run-Daily.ps1 -Install
```

| タスク名                  | 初期時刻（UTC+8）                            | 用途                                                                   |
| ------------------------- | -------------------------------------------- | ---------------------------------------------------------------------- |
| `MicrosoftRewardsDaily`   | 毎日 22:00–22:30 の間にランダムで開始        | 有効なタスクをバックグラウンドで実行し、未完了分を再試行して結果を集計 |
| `MicrosoftRewardsCatchUp` | 23:05、23:15、23:25、およびログオンの 2 分後 | 未実行・失敗分を再実行し、未送信の通知を再試行                         |

実行スクリプトは `PATH` から `node.exe` を探します。別の実行ファイルを使うには `.automation/runner.json` の `nodePath` を設定します。ServerChan の SendKey は `.automation/serverchan.key` に保存します。実行環境の確認には `cscript //nologo .\scripts\autorun\Launch-Hidden.vbs -CheckOnly` を使用できます。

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

不具合を報告するときは、OS、Node.js のバージョン、対象タスクを記載してください。ログを添付する場合はメールアドレス、Cookie、トークンを取り除いてください。[Issue を作成する](https://github.com/hzw190/Microsoft-Rewards-Script/issues)

## ライセンスと謝辞

[GPL-3.0-or-later](LICENSE)。[TheNetsky/Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script) をベースに開発しています。
