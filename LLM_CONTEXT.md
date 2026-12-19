# Project Context: face-detector（Hono Standard ベース）

この文書は、`hono-standard` の構造、主要entrypoint、責務の所在、アーキテクチャ上の境界を要約する参照資料である。タスク固有の進め方、探索手順、実装順序、検証計画、完了条件は扱わない。ただし、Projectが恒常的に提供する正本品質ゲートと、その構成scriptの関係はProject contractとして記載する。

## Repository Profile

- 本人が了承した人物の動画を解析するローカルアプリ。土台は hono-standard（タグ `sqlite-v1.7.0`）。Bun runtime上でHono APIとReact/Vite frontendを同一originから提供する。
- 解析は、ランナー（`workers/runner`、Bun）が解析段階（`workers/stages/<段階>`、Python / uv）を順に起動して行う。契約の正本は `shared/schemas/` と `docs/work-orders/01-contracts.md`。
- Backend composition rootは `api/app/hono.ts`、Bun server entryは `api/app/server.ts`。
- Frontend entryは `web/src/main.tsx`、provider構成は `web/src/App.tsx`、route compositionは `web/src/router.tsx`。
- DB public entryは `api/db/index.ts`。SQLite runtimeは `api/db/sqlite.ts`、schemaは `api/db/schema.ts`、migration entryは `api/db/migrate.ts`。
- API contractは `shared/schemas/` のZod schemaと、`api/app/hono.ts`がexportする `AppType`で表現される。

## Project Map

| Path | Responsibility |
| --- | --- |
| `api/app/` | application composition、runtime env、server bootstrap、security headers |
| `api/modules/<domain>/` | backendのservice、domain type、補助ロジック |
| `api/db/` | DB runtime、schema、migration境界 |
| `api/middleware/` | 複数routeに適用されるHono middleware |
| `api/routes/` | Hono route、validation、HTTP request/response変換 |
| `shared/schemas/` | APIとfrontendが共有するvalidation/contract |
| `web/src/domains/<domain>/` | frontendのドメイン固有UIとフォームロジック |
| `web/src/routes/` | URL、search parameter、route guard |
| `web/src/views/` | page-level UI |
| `web/src/styles.css` | Tailwind v4、global token、共通class |
| `drizzle/` | SQL migrationsと差分生成用`meta/`。一緒にversion管理する |
| `scripts/` | bootstrap、seed、build、quality関連script、作業単位の検査（`wp-check.ts`、`wp-audit.ts`）、契約と試験データの生成 |
| `api/lib/` | 保存先のパス（`storage.ts`）、範囲外アクセスを防ぐファイル応答（`files.ts`） |
| `api/test/` | 試験の道具（本物のSQLiteを使う`test-db.ts`、Vitest用の`bun:sqlite`代替、`test-env.ts`、`route-app.ts`） |
| `web/src/data/` | 動画・同意・解析ジョブ・成果物のtransportとserver state hook |
| `workers/runner/` | 解析ジョブを取得して段階を起動するランナー（Bun） |
| `workers/common/` | 解析段階の共通ライブラリ `fd_common`（Python） |
| `workers/stages/<stage>/` | 解析段階（段階ごとに独立したuvプロジェクト） |
| `shared/generated/` | Zod schemaから生成したJSON Schemaと登録表（Python側が読む。`bun run gen:schemas`） |
| `fixtures/` | 合成の試験データ（`bun run fixtures:build`） |
| `tests/e2e/` | Playwright browser smoke tests |

## Backend Architecture

Backendはcomposition、HTTP route、domain service、DB境界を分離する。現行baselineで新しいAPI機能を追加するときは、HTTP境界を`api/routes/<domain>.route.ts`へ置き、routeから再利用する業務ロジックを`api/modules/<domain>/`へ置く。

```text
api/routes/<domain>.route.ts
api/modules/<domain>/
  service.ts
  types.ts
  errors.ts
```

| Layer | Responsibility | Main dependencies |
| --- | --- | --- |
| route | Hono route、validation、HTTP request/response、cookie/status変換 | service、shared contract |
| service | use case、業務ルール、ドメイン上の判断 | `api/db/` public contract、domain types |
| DB boundary | query、migration、DB rowとの変換 | `api/db/`、Drizzle、DB schema |

基本の依存方向は `api/app/hono.ts → api/routes → api/modules → api/db`。単純なread-only sampleはrouteから`api/db`を直接利用してもよいが、認証・状態遷移・複数routeで共有する判断はserviceへ置く。新しい`routing.ts`やrepository層を一律には作らない。

## Frontend Architecture

Frontendはroute、page view、ドメイン固有UIを分離する。現行baselineでは共通transportとserver state hookを`web/src/api.ts`、URL/search/guardを`web/src/routes/`、page-level UIを`web/src/views/`、フォームなどのドメイン固有UIを`web/src/domains/<domain>/`へ置く。

```text
web/src/api.ts
web/src/routes/<feature>-route.tsx
web/src/views/<feature>-view.tsx
web/src/domains/<domain>/
```

| Area | Responsibility |
| --- | --- |
| `web/src/api.ts` | `hc<AppType>`を利用する型付きendpoint access、React Query hook、401 refresh |
| `web/src/routes/` | URL、search parameter、route guardとviewの対応 |
| `web/src/views/` | hookとcomponentから構成されるpage-level UI |
| `web/src/components/ui/` | データとイベントを受け取る再利用可能なTable・Dialog・Tabs |
| `web/src/domains/` | ドメイン固有のフォーム、表示部品、UIロジック |

route filesはURL/search/guardとviewの対応を表す。共通transportはcredential、401 refresh、error変換を担い、request/response contractは `AppType` と `shared/schemas/` に由来する。

`/api/auth/me`も401時のrefresh対象とし、同一ページの並行requestはrotationを共有する。タブ間ではWeb Locksで認証mutationを直列化し、待機後に`/api/auth/me`を再確認する。Web Locksが使えないブラウザーでは自動refreshを行わず再ログインする。保護queryは`protected` prefixと利用者IDを持ち、認証変更時にcancel/removeする。logout失敗は認証状態を保持して表示する。パスワードはscryptの`s2`（N=16384, r=8, p=5）を保存し、旧`s1`はログイン成功時に移行する。Showcaseのmodalはnative `dialog.showModal()`で背景の操作を制限し、フォーカスとEscをブラウザに委ねる。

DB差分は`db:generate`で生成し、SQLと`drizzle/meta/`を同時に管理する。適用は`db:migrate`のBun用runnerのみ。`db:migrate:drizzle`は互換aliasで、既存DBの適用履歴を保持する。migration専用connectionではテーブル再構築を許容するためforeign key enforcementをOFFにし、ファイルごとのcommit前にforeign_key_checkを必須とする。`bootstrap`はDB設定以外の既存行を保持する。Composeは`data-init`で保存先の所有者を10001へ整えてから非root appを起動する。`build:web`はruntimeのNODE_ENVにかかわらずproduction bundleを生成する。

## Current Feature Locations

| Area | Current implementation |
| --- | --- |
| Auth API/session | `api/routes/auth.route.ts`, `api/modules/auth/`, `api/middleware/auth.ts`, `shared/schemas/auth.schema.ts` |
| Protected sample | `api/routes/protected.route.ts`, `shared/schemas/protected.schema.ts`, `web/src/routes/protected-route.tsx`, `web/src/views/protected-view.tsx` |
| Frontend auth state | `web/src/api.ts`, `web/src/auth-context.tsx` |
| Login UI | `web/src/domains/auth/login-domain.tsx`, `web/src/views/login-view.tsx`, `web/src/routes/login-*` |
| App shell/routing | `web/src/App.tsx`, `web/src/router.tsx`, `web/src/routes/root-route.tsx` |
| Showcase | `web/src/views/showcase-view.tsx`, `web/src/domains/showcase/`, `web/src/components/ui/`, `web/src/showcase-settings-context.tsx`, `web/src/showcase-table-search.ts`, `web/src/styles.css` |
| 動画の保存と消去 | `api/routes/videos.route.ts`, `api/modules/media/`, `shared/schemas/video.schema.ts`, `web/src/data/videos.ts`, `web/src/domains/videos/`, `web/src/views/videos-view.tsx`, `web/src/views/video-detail-view.tsx` |
| 同意 | `api/routes/consents.route.ts`, `api/modules/consent/`, `shared/schemas/consent.schema.ts`, `shared/consent-policy.ts`, `web/src/data/consent.ts`, `web/src/domains/consent/` |
| 解析ジョブ | `api/routes/analyses.route.ts`, `api/routes/internal-jobs.route.ts`, `api/middleware/worker-auth.ts`, `api/modules/analysis/`, `shared/schemas/job.schema.ts`, `shared/schemas/stages.ts`, `web/src/data/jobs.ts`, `web/src/domains/analysis/` |
| 解析結果の表示 | `shared/schemas/stage-result.schema.ts`, `shared/schemas/result-select.ts`, `web/src/data/artifacts.ts`, `web/src/components/analysis/`, `web/src/views/analysis-layout.tsx`, `web/src/views/{results,speech,faceparts}-view.tsx`, `web/src/domains/{results,speech,faceparts}/` |
| 解析段階 | `workers/runner/`, `workers/common/`, `workers/stages/`, `shared/schemas/{prepare,report,faceparts}.schema.ts` |
| SQLite | `api/db/index.ts`, `api/db/sqlite.ts`, `api/db/schema.ts`, `api/db/migrate*.ts`, `drizzle/` |
| Runtime configuration | `api/app/env.ts`, `api/config/appDefaults.ts`, `.env.example`, `drizzle.config.ts` |

## Placement Contract

- Backendの新規Hono routeは`api/routes/`へ置き、`api/app/hono.ts`で登録する。
- Backendの共有業務ロジックは`api/modules/<domain>/`へ置く。
- Frontendの共通API transport / hookは、規模が小さい間は`web/src/api.ts`へ追加する。
- Frontendのrouteとpage viewは`web/src/routes/`、`web/src/views/`へ分ける。
- 動画・同意・解析に関するfrontendのtransportとhookは`web/src/data/`へ置き、画面はその入口（`index.ts`）だけを使う。
- 1本の動画に関するファイルは、すべて`data/videos/<videoId>/`の下へ置く（消去はこのディレクトリの削除とDBの連鎖削除で完結させる）。パスは`api/lib/storage.ts`で作る。
- 1ファイルが複数の独立したfeatureを抱える段階になった場合だけ、別タスクでmodule境界を導入し、この文書とREADMEを同時に更新する。

## Verification Contract

- 正本品質ゲートは`bun run verify`であり、typecheck、Biome lint/format check（テストファイルを含む）、Vitest coverage（unit/contract/integration test と threshold）、production buildを内包する。
- 内包scriptを事前検証として重ねず、失敗工程の診断・修正に限って個別commandを使う。`bun run test`はcoverageなしの局所確認用であり、`verify`は`test:coverage`だけをテスト工程とする。source変更後は`bun run verify`全体を再実行し、その成功だけを完了の証跡とする。
- Python側（`workers/common`と全段階）の検証は`bun run verify:python`（ruff、pytest、網羅率90%）。`verify`には含まれない。Python側か`shared/schemas/`を変更した場合は両方を実行する。`shared/schemas/`を変更したら`bun run gen:schemas`で`shared/generated/`を更新する（差分があると試験が落ちる）。
- VitestはNodeで動くため、`bun:sqlite`は`api/test/bun-sqlite-node.ts`（`node:sqlite`による代替）に差し替わる。DBを使う試験は`api/test/test-db.ts`を使い、DBをmockしない。
- `bun run format`は修正操作であり検証証跡ではない。E2Eは通常の`verify`に含めず、要求された場合だけ`bun run verify:e2e`または`bun run verify:all`を使う。

## Variant Boundary

DB driver、migration、deploy runtime、RAG/AI機能、SSR/SSGの差分は `variant/*` または `overlay/*` branchに分かれる。各branchでは `api/db/`、runtime entry、固有module、build entryの構成がこのbaselineと異なる。

variantの管理方法と配布形式は `docs/template-variant-management.md`、土台の起動方法とpackage scriptsは `docs/hono-standard.md` と `package.json` に記載されている。

- 運用手順は`docs/operations.md`。`/api/health`はliveness、`/api/ready`はDB readiness。HTTP終了後にDBを閉じ、アプリの期限10秒・Compose猶予15秒とする。
- `db:backup`はVACUUM INTO、`db:restore`は新規ファイル限定。既存DBの上書きや稼働中DB本体だけのコピーを行わない。
- E2EはChromium / Firefox / WebKitとモバイル2構成。`verify:load`は一時DB・localhostで3回計測する。
