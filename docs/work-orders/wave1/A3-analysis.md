# A3 解析ジョブ（第1波・TS）

## 目的
解析ジョブの作成・状態遷移・結果の受け取り・進捗の配信を行う `AnalysisService` を実装する。**同意の無い解析が始まらないこと**をここで保証する。

## 最初に読むもの
- 契約書 §3（段階と `planStages`）、§6（結果）、§7（DB と状態）、§8（10〜16、18〜21 番、`AnalysisService`、貸し出し期限）
- `shared/schemas/stages.ts`、`stage-result.schema.ts`、`job.schema.ts`（F0）
- `api/routes/analyses.route.ts`、`internal-jobs.route.ts`（F0）、`api/lib/storage.ts`、`api/lib/files.ts`

## F0 で用意済みのもの（契約書 §13）
- ルート（`api/routes/*.route.ts`）と、その試験の土台（偽のサービスを使った形式の試験）は F0 が書いてある。あなたは `api/modules/<自分>/index.ts` の雛形を実装に置き換える。`create…Service` の名前と必須の引数は変えない。
- 自分の所有範囲にあるルートの試験ファイルには、**実物のサービスを使った試験を追記する**（F0 が書いた試験は消さない）。未ログインで 401 になることは、`createRouteTestApp(route, { userId: null })` で確かめる。
- 所有者の確認は `requireOwnedVideo` と `requireOwnedJob` を使う（契約書 §13「サーバー側の共通関数」）。成果物の応答は `resolveInside` と `sliceFile`。並び順の同順位の扱いは契約書 §7。
- DB は `createTestDb()`、設定は `createTestEnv()` を使う。DB を mock しない。複数の書き込みは同期のトランザクションでまとめる（契約書 §13 の書き方）。

## 書いてよい場所
`api/modules/analysis/**`（`types.ts` を除く）、`api/routes/analyses.route.test.ts`、`api/routes/internal-jobs.route.test.ts`

## 実装内容

`createAnalysisService({ db, env, consent }, options?)`（`options`: `now`、`newId`）。

### 利用者向け

| メソッド | 動作 |
| --- | --- |
| `create` | ① 動画の所有を確認（404）。② `consent.get` が `null` なら 409 `no_consent`。③ `method` が `written` で証拠が無ければ 409 `evidence_required`。④ `input.scopes` を省略したら同意した全項目。指定があり、同意に含まれない項目があれば 422 `scope_not_consented`。空なら 422。⑤ 発話を含む場合は単独話者の確認を要求し、サーバー時刻をジョブに保存する。⑥ その動画に `queued` か `running` のジョブがあれば 409 `job_active`。⑦ `planStages(scopes)` で段階を決め、`analysis_jobs` と `job_stages`（全段階 `pending`、`position` は順番）を**1つのトランザクション**で挿入 |
| `listForVideo` / `get` / `results` | 所有者のものだけ（他人は 404）。`results` は `job_stages.result` が入っている段階を §3 の順に返す |
| `cancel` | 終了済みなら 409 `already_finished`。`queued` はその場で `canceled`（`finishedAt` を記録し、未実行の段階はそのまま `pending`）。`running` は `cancelRequested` を真にする（実際の停止はランナーが行い、`complete` で `canceled` になる） |
| `openArtifact` | 所有を確認し、`artifacts` に**登録されている**（jobId・stage・path が一致する）ものだけを返す。パスは `resolveInside(段階のディレクトリ, path)` で解決する |
| `subscribe` | 登録直後に現在の `JobDetail` を1回渡し、以後は変化のたびに渡す。戻り値で購読を解除する |

### ランナー向け

| メソッド | 動作 |
| --- | --- |
| `claim(workerId)` | ① 期限切れの `running` を `failed`（`error: "worker_lost"`）にする。② 古い順に `queued` を確認する。同意なし、または発話ありで確認日時なしの場合は `failed` として通知し、未実行段階を `skipped / dependency_failed` にして次へ進む。処理できる最初の1件を `running` にし、`workerId`・`startedAt`・期限（現在 + 60 秒）を設定。**選択と更新は1つの書き込みの中で行う**（2つのランナーが同じジョブを取らない）。③ `ClaimedJob` を返す（パスは `api/lib/storage.ts` で作った絶対パス、`subjectHint` は同意から）。無ければ `null` |
| `heartbeat` | `workerId` が一致しなければ 409 `not_owner`。期限を延ばす。`stage` があれば、その段階を `running`（初回は `startedAt` を記録）にし、`progress`・`note` を更新。`{ cancelRequested }` を返す |
| `submitStageResult` | `workerId` を確認。`stageResultSchema` で検証（失敗は 422 `invalid_result`）。`result.stage` が URL の段階と一致し、その段階がジョブの計画に含まれること（違えば 422）。成果物ごとに、ファイルが段階のディレクトリ内に実在することを確認して `artifacts` に登録（無い・外に出るパスは 422）。`job_stages` を更新（`status` は結果の `status`、`progress` は 1、`finishedAt`） |
| `complete` | `workerId` を確認。ジョブを終了状態にし、`finishedAt` を記録、期限を消す。`succeeded` の指定でも、`prepare` が `ok` でなければ `failed`（`error: "prepare_failed"`）にする。まだ `pending`・`running` の段階は `skipped`（理由 `canceled` または `dependency_failed`）にする |

### 消去のため

| メソッド | 動作 |
| --- | --- |
| `cancelAllForVideo(videoId)` | その動画の `queued` を `canceled` に、`running` の `cancelRequested` を真にする |
| `hasRunningForVideo(videoId)` | `running` のジョブがあるか（期限切れは先に `failed` にしてから判定） |

### 進捗の配信
プロセス内の購読者の表（`Map<jobId, Set<listener>>`）を持ち、ジョブや段階を書き換えたメソッドの最後で、最新の `JobDetail` を読み直して通知する。購読者が 0 になったら表から消す。

## 落とし穴
- **`planStages` 以外の場所に、同意項目と段階の対応を書かない。** `create` で独自に段階を選ばない。
- 状態遷移は表にして、許されない遷移（例: `succeeded` → `running`、終了済みジョブへの `heartbeat`）を拒否する。純粋な関数 `nextJobStatus` / `canTransition` に分けて全組み合わせを試験する。
- `submitStageResult` は同じ段階に2回届くことがある（ランナーの再送）。2回目は上書きし、`artifacts` は該当段階の分を入れ直す（重複させない）。
- 成果物の `path` は段階が書いた相対パス。**そのまま連結しない**。必ず `resolveInside` を通す。
- 内部 API の認証（トークン）はルート側の middleware が行う。サービスではトークンを扱わない。
- `subscribe` の通知はメモリ上だけ。プロセスをまたいだ配信は作らない（API のプロセスは1つ）。
- 時刻はすべて `options.now()` から取る（試験で期限切れを再現するため）。`Date.now()` を直接呼ばない。

## 受け入れ条件
`bun scripts/wp-check.ts A3` が成功し、次の試験がある。

1. 同意なし 409、書面で証拠なし 409、同意していない項目 422、実行中のジョブがある 409。
2. 同意が `["vitals"]` のとき、作られる段階が `planStages(["vitals"])` と一致する。
3. 状態遷移の全組み合わせ（許可・拒否）。
4. `claim` を2つ同時に呼ぶと、ジョブを得るのは片方だけ。
5. 時計を 61 秒進めると、`running` のジョブが次の `claim` で `failed`（`worker_lost`）になる。
6. `submitStageResult`: 形式違反 422、段階の不一致 422、存在しない成果物 422、`..` を含むパス 422、正常時に `artifacts` に登録され、2回送っても重複しない。
7. `complete("succeeded")` で `prepare` が `failed` なら、ジョブは `failed`。
8. `cancel`: `queued` は即 `canceled`、`running` は `cancelRequested` が真になり、次の `heartbeat` がそれを返す。
9. `subscribe`: 登録直後に1回、段階の更新ごとに1回通知され、解除後は通知されない。
10. 他人のジョブへの `get`・`results`・`cancel`・`openArtifact`・`subscribe` が 404。登録されていない成果物のパスが 404。
11. ルートの試験: 10〜16 番が未ログインで 401。18〜21 番がトークンなし・誤りで 401、正しいトークンで契約どおり。14 番が `text/event-stream` で `event: job` を返す。
