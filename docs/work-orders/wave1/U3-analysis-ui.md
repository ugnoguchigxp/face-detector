# U3 解析の開始と進捗（第1波・TSX）

## 目的
解析の開始、進捗の表示、中止、過去の解析の一覧を行う部品 `AnalysisPanel` を作る。動画の詳細ページ（F0 の `video-detail-view.tsx`）の中に置かれる。

## 最初に読むもの
- 契約書 §3（段階）、§6（理由コード）、§7（状態）、§8（10〜14 番、`JobDetail`）、§9（`AnalysisPanel` の props、データ取得の関数）
- `web/src/data/analyses.ts`（F0。`useJobsQuery`、`useJobQuery`、`useCreateJobMutation`、`useCancelJobMutation`、`useJobEvents`）
- `shared/schemas/stages.ts`（`planStages`）、`shared/consent-policy.ts`（項目の題）

## F0 で用意済みのもの（契約書 §13）
- 自分の view・部品の雛形（見出しだけ）が置いてある。名前と props を変えずに、中身を実装に置き換える。
- データ取得は `web/src/data`（入口は `index.ts`）の関数と hook だけを使う。`fetch` を直接書かない。失敗は `ApiStatusError`（`status`、`message`）で届く。
- 試験は `renderWithProviders` と、`fetch` の差し替え（`vi.stubGlobal`）で書く。見本は `web/src/data/data.test.tsx` と `web/src/analysis-pages.test.tsx`。

## 書いてよい場所
`web/src/domains/analysis/**`

## 実装内容

`AnalysisPanel({ videoId })`。

| ファイル | 内容 |
| --- | --- |
| `analysis-panel.tsx` | 全体。同意の有無で案内を切り替える |
| `start-form.tsx` | 開始のフォーム |
| `job-progress.tsx` | 実行中・待機中のジョブの進捗 |
| `job-history.tsx` | 過去のジョブの一覧 |
| `progress-math.ts` | 全体の進み具合の計算（純粋な関数） |
| `stage-text.ts` | 段階の日本語名、状態の日本語名、エラーコード → 日本語 |

### 表示の切り替え
| 状況 | 表示 |
| --- | --- |
| 同意が無い | 「解析を始めるには、先に同意を記録してください。」（フォームは出さない） |
| 書面の同意で証拠が無い | 「同意の証拠のファイルを追加すると、解析を開始できます。」 |
| `queued` か `running` のジョブがある | `job-progress`（開始フォームは出さない） |
| それ以外 | `start-form` と `job-history` |

### 開始フォーム
- 同意済みの項目だけをチェックボックスで表示（初期状態は全選択）。題は `CONSENT_POLICY.scopes` から。
- 言語の選択: 自動 / 日本語 / 英語（初期値は自動）。同意に `speech` が無いときは出さない。
- 選んだ項目から `planStages` で実行される段階を求め、「実行される処理」として日本語名で一覧表示する（選択を変えると即座に更新）。
- 項目が 0 個なら開始ボタンは無効。
- 開始 → `useCreateJobMutation`。

### 進捗
- `useJobEvents(jobId)` を呼ぶ（F0 の hook が、届いた状態を `useJobQuery` のキャッシュに入れる）。表示は `useJobQuery(jobId)` の値から行う。
- 段階ごとに、名前・状態・進み具合（`running` のときは棒と `note`）・終了した段階の理由（`skipped` / `failed` のとき）を表示。
- 全体の進み具合 = 終了した段階の数 + 実行中の段階の `progress`、を段階の総数で割る。
- `queued` のときは「順番を待っています（解析プログラムが起動していない場合は開始されません）」。
- 中止ボタン → 確認 → `useCancelJobMutation`。`cancelRequested` が真の間は「停止しています…」と表示し、ボタンを無効にする。
- ジョブが終了状態になったら、結果ページ（`/analyses/$jobId`）へのリンクを目立たせる。`failed` のときは `error` の日本語の説明を出す（`worker_lost`: 「解析プログラムとの接続が切れました」、`prepare_failed`: 「前処理に失敗しました」、`runner_stopped`: 「解析プログラムが停止されました」）。

### 履歴
- 新しい順。日時、項目、状態、結果ページへのリンク。0 件なら出さない。

## 落とし穴
- **同意していない項目を選べるようにしない。** サーバーも拒否するが（422）、画面に出さないこと。
- SSE の接続そのもの（EventSource）は F0 の hook の中にある。この部品では EventSource を直接扱わない。
- 段階の一覧は `job.stages`（サーバーが決めた計画）を表示する。開始前の予告だけ `planStages` を使う。両者を混ぜない。
- `skipped` は失敗ではない。「この動画では実行されませんでした」と理由（例: 音声が無い）を、落ち着いた色で出す。`failed` と区別する。
- 開始の失敗（409 `job_active`、`no_consent`、`evidence_required`、422 `scope_not_consented`）を日本語で表示する。
- 進み具合の棒には、数値（%）と読み上げ用の属性（`role="progressbar"`、`aria-valuenow`）を付ける。

## 受け入れ条件
`bun scripts/wp-check.ts U3` が成功し、次の試験がある（hook は偽物に差し替える）。

1. 表示の切り替えの4状況。
2. 開始フォーム: 同意済みの項目だけが出る。選択を変えると「実行される処理」が `planStages` の結果どおりに変わる。0 個で開始できない。送信される値が契約どおり。
3. 進み具合の計算（全段階 pending = 0%、半分終了 + 実行中 50% など、境界を含む）。
4. 進捗の表示: `running` の段階の `note`、`skipped` と `failed` の区別と理由の文言（全理由コードを網羅していることを列挙型から確かめる）。
5. 中止: 確認 → 呼び出し。`cancelRequested` の間の表示。
6. 終了状態ごとの表示（`succeeded`、`failed` の各 `error`、`canceled`）と結果ページへのリンク。
7. 開始の各エラーコードの文言。
