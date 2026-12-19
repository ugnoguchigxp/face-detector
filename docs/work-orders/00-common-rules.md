# 全 coder 共通のルール

このルールは作業単位ごとの指示書より優先する。指示書とここが食い違って見えたら、作業を止めて親に報告する。

## 1. してはいけない操作

- **サーバーを起動・停止・再起動しない。** `bun run dev`、`bun run start`、`bun run worker`、`vite`、`playwright test`（内部でサーバーを起動する）を実行しない。動作確認は単体試験と結合試験で行う。
- **git の状態を変えない。** `commit`、`push`、`checkout`、`reset`、`restore`、`stash`、`clean`、`rm`、`worktree`、`branch` を実行しない。`git status` と `git diff` の閲覧だけ可。
- **別の場所に複製して作業しない。** 利用者のチェックアウト（リポジトリのルート）で直接作業する。
- **自分の範囲の外を変更・削除しない。** 範囲は `docs/work-orders/ownership.json` の自分の ID の `paths`。その中でも `frozen` に載っているファイル（先頭に `FROZEN (F0)` と書いてある）は変更しない。
- **他の coder のファイルや、利用者のファイルを消さない。** 他人が起動したプロセスも止めない。
- **人の動画・音声・画像を外部に送らない。** クラウドの API、アップロード先、解析サービスへの送信は一切しない。モデルの重みのダウンロードだけ可。
- **`.env` と `.env.*` を読まない。** 必要な設定値は `api/config/appDefaults.ts` と契約書に書いてある。

## 2. 契約を変えない

次は F0 が確定したもので、変更禁止。

- `shared/schemas/**`、`shared/consent-policy.ts`
- `api/app/**`、`api/db/**`、`api/lib/**`、`api/middleware/**`、`api/test/**`、`api/routes/*.route.ts`、`api/modules/*/types.ts`
- `web/src/data/**`、`web/src/router.tsx`、`web/src/routes/**`、`web/src/components/require-auth.tsx`、`web/src/views/video-detail-view.tsx`、`web/src/views/analysis-layout.tsx`、`web/src/components/analysis/types.ts`
- `workers/common/**`、`fixtures/**`、`scripts/**`、`shared/generated/**`
- `package.json`、`bun.lock`、`tsconfig.json`、`vitest.config.ts`、`vite.config.ts`、`biome.json`、`drizzle/**`

契約に誤りや不足を見つけたら、**自分で直さず**、作業を止めて親に報告する（何が、なぜ足りないか、提案する変更）。回避のために同じ型を自分の範囲に複製したり、`as any` で通したりしない。

npm パッケージの追加も同じ扱い（`package.json` は共有ファイル）。Python の段階は自分の `pyproject.toml` を自由に編集してよい。

## 3. 実装の約束

- **偽の出力を作らない。** モデルが入手できない、入力の品質が足りない、対応していない言語である、といった場合は、契約書 §6 のとおり `skipped`（理由コード付き）か、値 `null` と `quality.notes` を返す。固定値・乱数・入力と無関係な推定で埋めない。
- **試験のための分岐を本体に入れない。** 試験用の差し替えは引数（依存の注入）で行う。`if (process.env.NODE_ENV === "test")` のような分岐、試験の無効化（`skip`、`todo`）、期待値を実装に合わせて緩めることをしない。
- **DB を mock しない。** サーバー側の試験は `api/test/test-db.ts` の本物の SQLite（メモリ上）を使う。書き方の約束は契約書 §13。
- **時刻の単位は秒（小数）。** 動画の先頭フレームを 0 とする。ミリ秒やフレーム番号を契約の外に出さない。
- **利用者に見える文言は日本語。** 識別子、ログ、エラーコードは英語。
- **断定しない表示。** 健康・表情・状態の値は「参考値」「〜のように見える」と表現し、必ず信頼度か根拠を添える。診断の表現（「〜病の疑い」など）を書かない。
- **個人を含むデータを試験に入れない。** リポジトリに入れてよい試験データは `fixtures/` の合成データだけ。`data/samples/` の中身をコピーして別の場所に置かない。
- **依存の向き。** `api/routes → api/modules → api/db`。モジュールどうしは `types.ts` のインターフェース経由。`web` から `api` の実装を import しない（型 `AppType` だけ可）。`workers` から `api` と `web` を import しない（`shared` は可）。

### ブラウザ専用・モデル専用の薄い層

試験環境で動かせない処理は、決まった名前の薄いファイルに閉じ込める。これらは網羅率の計算から外れるが、**判断や計算を置いてはいけない**（呼び出して結果を渡すだけにする）。

| 種類 | ファイル名 | 入れてよいもの |
| --- | --- | --- |
| ブラウザ専用（WebGL、`<video>`、MediaRecorder、EventSource） | `*.browser.ts` / `*.browser.tsx` | API の呼び出しと、純粋な関数への受け渡しだけ。1ファイル 150 行以内 |
| モデル推論（Python） | `model_*.py` | モデルの読み込みと推論の呼び出しだけ。前処理・後処理は別ファイルに置いて試験する |

## 4. 検査の実行

自分の範囲の検査は次の1コマンド。**これ以外の全体コマンド（`bun run verify`、`bun run typecheck`、`bun run test`、`bun run build`）は実行しない**（他の coder の作業中ファイルで失敗し、原因を取り違えるため）。

```sh
bun scripts/wp-check.ts <ID>          # 軽い検査（必須。何度実行してもよい）
bun scripts/wp-check.ts <ID> --heavy  # モデルを実際に動かす試験（Python の段階だけ。排他ロックで順番待ちになる）
```

| 対象 | 軽い検査の内容 | 合格の基準 |
| --- | --- | --- |
| TS / TSX | Biome（lint と整形）、型検査（自分の範囲のエラーだけを判定）、Vitest（自分の範囲の試験） | エラー 0。自分のソースの網羅率が行・分岐・関数・文すべて 95% 以上（`*.browser.*` を除く） |
| Python | `ruff check`、`ruff format --check`、`pytest -m "not heavy"` | エラー 0。網羅率 90% 以上（`model_*.py` を除く） |

- 整形の修正は `bunx biome check --write <自分のパス>`、Python は `uv run --project <自分の段階> ruff format`。
- 重い試験は `@pytest.mark.heavy` を付け、モデルの推論は `fd_common.heavy.heavy_lock()` の中で行う。初回はモデルのダウンロードで時間がかかる。
- `data/samples/` が必要な試験は `@pytest.mark.sample` を付ける。ファイルがなければ自動でスキップされる。その場合は報告に「未実施」と書く。

## 5. 詰まったとき

次の場合は、推測で進めずに作業を止めて親に報告する。

- 契約（型・ルート・props・ファイル形式）が足りない、または矛盾している
- 自分の範囲の外のファイルを変えないと完成しない
- npm パッケージの追加が必要
- モデルの重みが入手できない、ライセンスが利用条件に合わない
- 受け入れ条件の数値に届かない（試験の期待値を緩めて通さない）

## 6. 報告の形式

最後に次の形で報告する。事実だけを書く（実行していない検査を「通った」と書かない）。

```
## <ID> 完了報告
- 状態: 完了 / 一部未完了 / 中断
- 変更したファイル: （一覧）
- 検査: `bun scripts/wp-check.ts <ID>` の結果（合否と網羅率）。--heavy の結果（実行した場合）
- 受け入れ条件: 各項目の合否と、確認方法
- 未実施・未達: 項目と理由（例: data/samples/self.mp4 がなく sample 試験は未実施）
- 使ったモデル・ライブラリ: 名前、版、ライセンス、入手元
- 契約への要望: （あれば）
- 親が統合時に行うこと: （あれば。例: 依存の追加、設定の追記）
```
