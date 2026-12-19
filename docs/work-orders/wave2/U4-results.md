# U4 結果の概要画面（第2波・TSX）

## 目的
解析結果の最初のページ。健康指標、外見、表情、所見レポートを、**信頼度と注意書きを添えて**表示する。

## 最初に読むもの
- 契約書 §6（指標・区間・成果物の登録表、レポートの形式）、§9（URL、データ取得の関数、取り出し関数、汎用部品）
- `web/src/components/analysis/`（W2 の実装。`MetricCard`、`LineChart`、`SegmentTimeline`、`SyncedVideo`、`useMediaClock`、`StageNotice`）
- `web/src/data/analyses.ts`、`shared/schemas/result-select.ts`（F0）
- `fixtures/job-synthetic/stages/*/result.json`（表示する実際の形。試験で使う）
- `web/src/views/analysis-layout.tsx`（F0。このページはその中に表示される）

## F0 で用意済みのもの（契約書 §13）
- 自分の view・部品の雛形（見出しだけ）が置いてある。名前と props を変えずに、中身を実装に置き換える。
- データ取得は `web/src/data`（入口は `index.ts`）の関数と hook だけを使う。`fetch` を直接書かない。失敗は `ApiStatusError`（`status`、`message`）で届く。
- 試験は `renderWithProviders` と、`fetch` の差し替え（`vi.stubGlobal`）で書く。見本は `web/src/data/data.test.tsx` と `web/src/analysis-pages.test.tsx`。

## 書いてよい場所
`web/src/domains/results/**`、`web/src/views/results-view.tsx`、`web/src/views/results-view.test.tsx`

## 実装内容

`ResultsView({ jobId })`。`useJobQuery(jobId)` と `useResultsQuery(jobId)` を使う。

| ファイル | 内容 |
| --- | --- |
| `views/results-view.tsx` | ページ。上に動画（`SyncedVideo`）、下に各セクション |
| `domains/results/vitals-section.tsx` | 健康指標 |
| `domains/results/appearance-section.tsx` | 外見 |
| `domains/results/expression-section.tsx` | 表情 |
| `domains/results/report-section.tsx` | 参考集計 | 受理された発話・声の結果から、動画全体に占める検出発話の割合と声の高さの中央値を、単位・出典・区間と共に表示する。推測を含む所見の件数には含めない |
| 所見レポート |
| `domains/results/ethnicity-section.tsx` | 人種の推定（結果があるときだけ） |
| `domains/results/quality-section.tsx` | 前処理の品質（使えない区間） |
| `domains/results/view-model.ts` | 結果 → 表示用の値（純粋な関数） |
| `domains/results/labels.ts` | 指標・分類・単位の日本語名 |

### 共通の約束
- 各セクションは、対応する段階の結果を `stageStatus(results, stage)` で取り、**`ok` でなければ `StageNotice` だけを出す**（未実行・スキップ・失敗の説明）。同意していない項目のセクションは「この項目は解析の対象に含まれていません」と出す（ジョブの `scopes` で判定）。
- 指標は `MetricCard` で表示する。`value` が `null` なら値なし（理由は `quality.notes`）。数値の丸めは `view-model.ts` で行う（心拍は整数、比率は % に直す、など。指標ごとの書式の表を持つ）。
- 時系列は `useArtifactJson(jobId, stage, path, timeseriesSchema)` で取り、`LineChart` に渡す。`useMediaClock()` の `clock` を動画と全ての図で共有し、図をクリックすると動画がその時刻に移動する。
- ページの上部に固定文: 「この結果は動画から推定した参考値です。医療上の診断や、人の内面の判定ではありません。」

### 各セクション
| セクション | 表示 |
| --- | --- |
| 健康指標 | カード: 心拍（回/分）、呼吸（回/分）、瞬目（回/分）、目を閉じている割合（%）、心拍変動（「実験的」の表示つき）。図: 窓ごとの心拍（`vitals.heart_rate`）、脈波（`vitals.pulse_wave`）、呼吸波形（`vitals.resp_wave`）。確認用画像（`vitals.roi_overlay`）は折りたたみの中 |
| 外見 | 目・髪・肌の色を、色見本（`detail.hex` の四角）と分類の日本語名で。肌は Monk の段階（1〜10）と ITA°。くま（ΔL* と種類の日本語名）、血色（a*）。注意書き「照明の影響を受けます」。確認用画像は折りたたみの中 |
| 表情 | カード: 最も多い表情（分類の日本語名と時間の割合）、快・不快（−1〜1）、覚醒度（−1〜1）。帯: 表情の区間（`SegmentTimeline`）。図: 快・不快と覚醒度、主な AU（AU04、AU06、AU12、AU26 を初期表示。他は選択で追加）。注意書き「表情の分類であり、内面の感情を示すものではありません」 |
| 所見レポート | `report.report` を `useArtifactJson` で取得。所見ごとに、題・文・信頼度・根拠の一覧（根拠に時刻があれば、クリックで動画がその時刻へ）。検証済みの顔の観察と説明文（あれば）。旧版の別話者所見を除き、その所見を含む可能性がある旧説明文は非表示にする。`disclaimer` を必ず表示。所見が 0 件なら「特記する所見はありません」 |
| 人種の推定 | **結果（`ethnicity` の段階が `ok`）があるときだけ**表示する。区分ごとの確率を横棒で（値が `null` なら「はっきりした推定は得られませんでした」）。`detail.caveat` を必ず、値より目立つ位置に表示する。初期状態は折りたたみ（「個別に同意された項目です。表示する」） |
| 品質 | 使えない区間の帯（`prepare.unusable`。理由の日本語名）と、使えた割合 |

## 落とし穴
- **同意していない項目・実行されなかった段階を、空のカードや 0 として出さない。** 「値が 0」と「測っていない」は別のもの。
- 人種の推定のセクションは、ジョブの `scopes` に `ethnicity` が無ければ、**存在自体を出さない**（「含まれていません」の案内も出さない）。
- 色見本には、16 進の値と分類名を文字でも出す（色だけで伝えない）。
- 分類名は英語の識別子で届く（`brown_dark`、`happy`、`vascular` など）。日本語名は `labels.ts` に表で持ち、未知の識別子はそのまま表示する（落とさない）。
- 画像は `artifactUrl(jobId, stage, path)` を `<img>` の `src` にする。`alt` を付ける。
- 時系列のファイルは大きいことがある。折りたたまれている図のデータは、開いたときに取得する（hook の `enabled`）。
- 「診断」「異常」「正常」の語を使わない。範囲との比較は、所見レポートの文（P8 が作る）に任せ、この画面で独自の判定をしない。

## 受け入れ条件
`bun scripts/wp-check.ts U4` が成功し、次の試験がある（hook は偽物に差し替え、`fixtures/job-synthetic` の結果を読み込んで渡す）。

1. 全段階が `ok` の結果で、各セクションの主な値が表示される（心拍 72、目の色の分類名、最も多い表情、所見の題）。
2. 値が `null` の指標で、理由が表示される。0 と表示されない。
3. 段階が `skipped`・`failed`・結果なしのとき、そのセクションが `StageNotice` だけになる。
4. ジョブの `scopes` に無い項目のセクションが「含まれていません」になる。`ethnicity` が無いとき、人種の推定のセクションが DOM に存在しない。
5. 人種の推定: 折りたたみが初期状態で閉じている。開くと注意書きが確率より前にある。
6. 所見の根拠をクリックすると、`clock.seek` がその時刻で呼ばれる。
7. 書式: 丸め、% への変換、未知の分類名がそのまま出る。
8. 固定の注意文（ページ上部、表情、外見、レポートの `disclaimer`）が表示される。
9. 折りたたまれた図のデータが、開くまで取得されない。
