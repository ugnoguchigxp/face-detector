# R1 ランナー（第1波・TS / Bun）

## 目的
API から解析ジョブを1件ずつ取得し、段階を順に子プロセスとして起動し、結果を API に届ける常駐プログラムを作る。利用者が `bun run worker` で起動する（あなたは起動しない）。

## 最初に読むもの
- 契約書 §3（段階の表）、§4（manifest と段階の起動の約束）、§6（結果）、§8（18〜21 番、貸し出し期限）
- `shared/schemas/stages.ts`（段階の定義: 必要な同意項目、必須の入力、制限時間、コマンド）

## F0 で用意済みのもの
- `workers/runner/main.ts` と `main.test.ts` は雛形。実装に置き換える。`main.ts` は `if (import.meta.main) { … }` で起動するだけの薄い入口にし、判断は別ファイルに置いて試験する（入口の分岐は試験で通らないため、行数を最小にする）。
- 段階の起動コマンドは `shared/schemas/stages.ts` の `stageCommand(stage, jobDir)`、制限時間と必須の入力は `STAGE_DEFINITIONS`、同意項目の再確認は `missingScopes` を使う（自分で表を作らない）。
- 段階（Python）は、想定外の例外でも `failed`（`crashed`）の `result.json` を書いて終了コード 0 で終わる。終了コードが 0 以外になるのは、起動できなかった場合と中止（SIGTERM、143）の場合。モデルの推論中は SIGTERM がすぐには効かないことがあるので、制限時間切れと中止のどちらでも、SIGTERM の 5 秒後に SIGKILL する。

## 書いてよい場所
`workers/runner/**`

## 実装内容

| ファイル | 内容 |
| --- | --- |
| `main.ts` | 設定の読み込み（`API_URL`、`WORKER_TOKEN`、既定値は契約 §12）と `runLoop` の開始、SIGINT / SIGTERM の受け取り。薄くする |
| `api-client.ts` | 18〜21 番を呼ぶ関数。`fetch` は引数で受け取る。応答は共有スキーマで検証 |
| `loop.ts` | 取得 → 実行 → 完了の繰り返し。ジョブが無いときは 2 秒待つ。API に接続できないときは 5 秒待って再試行（落ちない） |
| `job.ts` | 1ジョブの実行（下記） |
| `stage-process.ts` | 子プロセスの起動・進捗行の解釈・制限時間・停止 |

`workerId` は起動時に1つ作る（`runner-<ホスト名>-<乱数>`）。

### 1ジョブの実行

1. `jobDir` を作り、`manifest.json` を書く（`manifestSchema` で検証してから）。
2. `job.stages` を順に処理する。各段階について:
   1. **同意の再確認**: 段階の定義の「必要な同意項目」が `job.scopes` にすべて含まれるか。含まれなければ起動せず、`skipped`（`scope_missing`）の結果を自分で作る。
   2. **必須の入力の確認**: 必須の入力の段階が、このジョブで `ok` だったか。違えば起動せず `skipped`（`dependency_failed`）。
   3. `heartbeat` で段階の開始を伝え、子プロセスを起動する（コマンドは段階の定義から。作業ディレクトリはリポジトリの直下）。
   4. 標準出力を行ごとに読み、JSON として解釈できて `progress` が数値の行を進捗として扱う。それ以外の行と標準エラーは `stages/<段階>/log.txt` に追記する。
   5. 5 秒ごとに `heartbeat`（最新の進捗付き）。応答の `cancelRequested` が真なら、子プロセスに SIGTERM、5 秒後にまだ生きていれば SIGKILL。
   6. 終了を待つ。制限時間を超えたら同じ方法で止めて `failed`（`timeout`）。
   7. 終了コード 0 なら `stages/<段階>/result.json` を読み、`stageResultSchema` で検証し、`stage` が一致することを確認する。読めない・形式違反・不一致は `failed`（`invalid_result`）。0 以外は `failed`（`crashed`、`message` に標準エラーの末尾 20 行）。
   8. 結果を 20 番で送る。
3. 全段階の後、21 番で完了を送る。中止された場合は `canceled`、ランナー自身の例外は `failed`（`error` に内容）。

自分で作る結果（skipped / failed）も `stageResultSchema` を満たすこと（`models`・`metrics`・`segments`・`artifacts` は空配列）。作る処理は1つの関数にまとめる。

### 止め方
ランナーが SIGINT / SIGTERM を受けたら、新しいジョブを取らず、実行中の子プロセスを止め、そのジョブを `failed`（`error: "runner_stopped"`）で完了させてから終了する。

## 落とし穴
- **同意の再確認を省かない。** API も検査しているが、ランナーは最後の関門。段階と同意項目の対応は `shared/schemas/stages.ts` からだけ取る（自分で表を書かない）。
- 子プロセスの起動は `Bun.spawn` に**配列で**引数を渡す（シェルの文字列を組み立てない）。`jobDir` に空白が入っても壊れないこと。
- 進捗の行が大量に来ても、API には 5 秒に1回しか送らない。
- 標準出力・標準エラーを読み切らないと、子プロセスがパイプの詰まりで止まる。両方を必ず読み続ける。
- 20 番の送信が一時的に失敗したら、間隔を空けて 3 回まで再送する。409 `not_owner`（貸し出しを失った）なら、子プロセスを止めてそのジョブを放棄する（完了も送らない）。
- `uv` の初回実行は環境の構築で数分かかることがある。これは制限時間に含まれる（契約どおり）。
- 段階を並列に動かさない。1ジョブの中は直列、ジョブも1件ずつ。

## 受け入れ条件
`bun scripts/wp-check.ts R1` が成功し、次の試験がある（子プロセスは、試験用の小さな Bun スクリプトを一時ディレクトリに作って差し替える。`fetch` は偽物）。

1. 正常系: 2段階のジョブで、manifest が書かれ、段階が順に起動され、結果が2回、完了が1回送られる。
2. 同意項目が足りない段階は**子プロセスが起動されず**、`skipped`（`scope_missing`）が送られる。
3. 必須の入力が失敗した段階は起動されず、`skipped`（`dependency_failed`）。
4. 終了コード 1 → `failed`（`crashed`）で、`message` に標準エラーの内容が入る。
5. `result.json` が無い・壊れている・`stage` が違う → `failed`（`invalid_result`）。
6. 制限時間の超過 → 子プロセスが止まり `failed`（`timeout`）（試験では制限時間を 1 秒にする）。
7. `cancelRequested` → 子プロセスが止まり、完了が `canceled` で送られる。
8. 進捗の行が `heartbeat` に反映され、JSON でない行は `log.txt` に入る。
9. `not_owner` を受けたら、子プロセスを止めて完了を送らない。
10. API に接続できない間、落ちずに再試行する。
