# F0 土台と契約の確定（親が1人で、順番に行う）

**目的**　coder が並列に動けるよう、契約をコードとして確定し、検査の道具と試験データを用意する。F0 が終わった時点で、どの coder も「自分の範囲の雛形を実装で埋める」だけの状態にする。

**完了条件**　`bun run verify` が通る（雛形は `HttpError(501)` や `NotImplemented` を投げる実装でよいが、型・lint・既存の試験・ビルドは通ること）。`bun scripts/wp-check.ts <ID>` が全 ID で起動できる。`bun scripts/wp-audit.ts` が違反 0 を返す。

## 手順

### 1. hono-standard から生成する

1. `../hono-standard` の SQLite 版の固定スナップショット（タグ `sqlite-v1.7.0`。`variant/sqlite` の先頭と同じ）を face-detector に展開する（`git -C ../hono-standard archive sqlite-v1.7.0 | tar -x -C .`）。hono-standard 由来の `docs/` はそのままの場所に置く（face-detector の文書と名前は重ならない）。
2. `git init`、`bun install --frozen-lockfile`、`bun run bootstrap`、`bun run verify` で、生成直後の状態が通ることを確認する。
3. `package.json` の `name`・`description`・`repository` を face-detector に変える。README を face-detector 用に書き直す。
4. Showcase（部品の見本ページ）と認証は残す。Showcase は styles・E2E・共通部品に広く入り込んでおり、外す利点より既存の試験を作り直す負担が大きい。ナビゲーションに「動画」を足すだけにする。

### 2. 依存と設定

| 対象 | 変更 |
| --- | --- |
| `package.json` | スクリプト `worker`（`bun workers/runner/main.ts`）、`fixtures:build` を追加 |
| `vitest.config.ts` | node 側の `include` に `workers/**/*.test.ts`。網羅率の `include` に `workers/**/*.ts`、`exclude` に `**/*.browser.ts`、`**/*.browser.tsx`、`**/types.ts` |
| `api/app/env.ts`、`api/config/appDefaults.ts` | 契約 §12 の設定値を追加 |
| `api/app/security-headers.ts` | `mediaSrc: ["'self'", "blob:"]` を追加（録画の確認再生に必要） |
| `api/app/hono.ts` | `AppDeps` に `consent`・`analysis`・`media` を追加。契約 §8 の順で生成。全ルートを登録。内部 API は `requireAuth` の外に置き、トークン検査の middleware を掛ける |
| `.gitignore` | `/data`（既存）に加え、`workers/**/.venv`、`__pycache__`、`.pytest_cache`、`.ruff_cache` |
| `biome.json` | `workers/**/.venv/**` を対象外に |

### 3. 契約のコード（契約書の §番号どおり）

| ファイル | 内容 |
| --- | --- |
| `shared/schemas/{consent,stages,job,video,prepare,stage-result,report,faceparts}.schema.ts` | §2〜§6、§8、§10 の Zod。登録表（指標・区間・成果物・単位・理由コード）は列挙型にする |
| `shared/schemas/stages.ts` | 段階の定義（必要な同意項目、必須の入力、制限時間、起動コマンド）と `planStages` |
| `shared/schemas/result-select.ts` | §9 の取り出し関数 |
| `shared/consent-policy.ts` | 同意文面（版 `2026-12-v1`）と、項目ごとの題・説明（日本語） |
| `shared/generated/*.json` | `z.toJSONSchema()` で出力した JSON Schema と段階の定義（Python 側が読む）。生成スクリプト `scripts/gen-schemas.ts` と、差分が無いことを確かめる試験 |
| `api/db/schema.ts`、`drizzle/` | §7 のテーブルとマイグレーション |
| `api/lib/storage.ts`、`api/lib/files.ts` | §1 のパス、§8 のファイル応答（試験付き） |
| `api/modules/{media,consent,analysis}/types.ts` | §8 のインターフェース。先頭に `// FROZEN (F0): 変更禁止` |
| `api/modules/{media,consent,analysis}/index.ts` | `create…Service` の雛形（全メソッドが `HttpError(501)` を投げる）。**所有者が置き換える** |
| `api/routes/{videos,consents,analyses,internal-jobs}.route.ts` | §8 の全ルート。検証（`zValidator`）→ サービス呼び出し → 応答だけ。9 番（撤回）は `media.erase(…, "consent_withdrawn")` を呼ぶ。14 番は `streamSSE` |

### 4. 画面の骨組み

| ファイル | 内容 |
| --- | --- |
| `web/src/data/*.ts` | §9 の関数と hook。応答は共有スキーマで検証する。`useJobEvents` の EventSource 部分は `job-events.browser.ts` |
| `web/src/routes/*.tsx`、`web/src/router.tsx` | §9 の URL。ログイン必須のガード |
| `web/src/views/video-detail-view.tsx`、`analysis-layout.tsx` | 合成だけの view |
| `web/src/views/{videos,results,speech,faceparts}-view.tsx` | 雛形（見出しだけ）。**所有者が置き換える** |
| `web/src/domains/{consent/consent-panel,analysis/analysis-panel,videos/delete-video-button}.tsx` | 雛形。**所有者が置き換える** |
| `web/src/components/analysis/types.ts`、`index.ts` | §9 の props と、雛形の部品 |

### 5. Python の共通部分

| 対象 | 内容 |
| --- | --- |
| `workers/common/`（`fd_common`） | §11 のとおり。試験付き。結果の検証は `shared/generated/` の JSON Schema で行う |
| `workers/stages/<段階>/` × 10 | 雛形: `pyproject.toml`（Python 3.12、`fd-common` の参照、`ruff`・`pytest`・`pytest-cov` の設定、`heavy` と `sample` の印）、`src/fd_<段階>/__main__.py`（`run_stage` を呼び、`StageSkip("model_unavailable", "未実装")` を投げる）、`tests/` |
| `workers/runner/main.ts` | 雛形 |

### 6. 検査の道具

| スクリプト | 内容 |
| --- | --- |
| `scripts/wp-check.ts <ID> [--heavy]` | `ownership.json` を読み、共通ルール §4 の検査を実行する。TS: Biome を対象パスに、`tsc --noEmit` の出力を対象パスで絞り込み、Vitest を対象パスに（網羅率は対象のソースだけで 95% を判定）。Python: `ruff`、`pytest`（`--heavy` のときは `-m heavy` を排他ロック付きで） |
| `scripts/wp-audit.ts [--wave N]` | `git status --porcelain` の変更ファイルが、いずれかの作業単位の範囲に入っているか、`frozen` が変更されていないかを検査する |
| `scripts/fixtures-build.ts` | §12 の合成データを作る（ffmpeg、利用者が用意した発話音声の取り込み、合成の前処理出力）。顔の点は MediaPipe の標準の顔の形（`canonical_face_model.obj`、Apache-2.0）に虹彩の点を足し、既知の向きに回して作る。寸法の正解を `EXPECTED.md` に書く |

### 7. 試験データと第三者の表示

- `fixtures/`（§12）を生成してコミット対象にする。`fixtures/job-synthetic/` の各段階の `result.json` は、契約どおりの値を手で書く（画面と P8 の試験が使う）。
- `docs/third-party.md` に、hono-standard（MIT）と MediaPipe の標準の顔の形（Apache-2.0）の表示を書く。coder が持ち込むモデル・ライブラリのライセンスは、関門2で各報告から追記する。

### 8. 仕上げ

1. `bun run verify` を通す。
2. `bun scripts/wp-check.ts <ID>` を全 ID で起動し、雛形の状態で道具が動くことを確認する（網羅率の未達は雛形なので可。道具自体のエラーが無いこと）。
3. 利用者の許可があればコミット（第1波の基準点）。

## 関門1（第1波の後）

1. `bun scripts/wp-audit.ts --wave 1` で範囲外の変更が無いことを確認。
2. `bun run verify` を実行。失敗は原因の作業単位に差し戻すか、共有ファイルなら親が直す。
3. coder の報告にある「親が統合時に行うこと」「契約への要望」を処理する。契約を変えた場合は `01-contracts.md` と第2波の指示書を直す。
4. `data/samples/self.mp4` に P1 を実行し、出力を `data/samples/job-self/` に置く。`debug/track_overlay.jpg` を目で確認する。P5 も実行して `stages/speech/` を加える。
5. 利用者の許可があればコミット（第2波の基準点）。

## 関門2（第2波の後）

1. 監査と `bun run verify`。
2. 利用者にサーバーとランナーの起動を依頼し、本人の動画で「アップロード → 同意 → 解析 → 結果 → 顔パーツの詳細分析」を通す。出力の `modeling-brief.md` を使って、web-blender の CLI でモデリングできるかを利用者と確認する。Playwright の通し試験を追加する。
3. 独立したレビューを1回（正しさ・安全性。特に同意の強制、他人のデータへのアクセス、パスの扱い、消去の完全性）。指摘をまとめて1回で直す。
4. `docs/third-party.md` と README を仕上げる。
