# 分業計画と指示書の索引

face-detector を、多数の coder を並列に動かして作るための分業区分と指示書。
設計の背景は `docs/design-plan.md`、実装上の確定事項は**この `work-orders/` が優先**する。

## 1. 進め方（4段階）

| 段階 | 担当 | 並列数 | 内容 |
| --- | --- | --- | --- |
| **F0 土台** | 親（オーケストレーター）1人 | 1 | hono-standard から生成し、契約（型・DB・ルート・雛形・検査スクリプト・テスト用データ）を**コードとして確定**する。指示書は `WP-F0-foundation.md` |
| **第1波** | coder | 10 | 互いに依存しない末端の部品（API のサービス、ランナー、前処理、音声認識、画面部品、基本画面） |
| **関門1** | 親 | 1 | 所有範囲の監査、全体の型検査、前処理を本人の動画に実行して第2波用の実データを作る |
| **第2波** | coder | 11 | 前処理の出力や第1波の部品に依存するもの（各解析段階、顔パーツの詳細分析、結果画面） |
| **関門2** | 親 | 1 | 共有ファイルの統合、`bun run verify`、動画1本の通し確認、独立レビュー1回、修正1回 |

2つの波に分けた理由は、解析段階の大半が「前処理（P1）の出力」を入力にするため。P1 が実物になる前に書かせると、想像で入力を扱うことになり間違いが増える。

## 2. 作業単位（WP）一覧

書いてよい場所は `ownership.json` が正本（検査スクリプトが読む）。下表はその要約。

### 第1波（10）

| ID | 名前 | 言語 | 書いてよい場所 | 指示書 |
| --- | --- | --- | --- | --- |
| A1 | 動画の保存と消去 | TS | `api/modules/media/` | `wave1/A1-media.md` |
| A2 | 同意 | TS | `api/modules/consent/` | `wave1/A2-consent.md` |
| A3 | 解析ジョブ | TS | `api/modules/analysis/` | `wave1/A3-analysis.md` |
| R1 | ランナー | TS(Bun) | `workers/runner/` | `wave1/R1-runner.md` |
| P1 | 前処理（顔追跡・音声分離） | Python | `workers/stages/prepare/` | `wave1/P1-prepare.md` |
| P5 | 音声認識 | Python | `workers/stages/speech/` | `wave1/P5-speech.md` |
| W2 | 解析結果の画面部品 | TSX | `web/src/components/analysis/` | `wave1/W2-ui-kit.md` |
| U1 | 動画一覧・アップロード・録画 | TSX | `web/src/domains/videos/`、`web/src/views/videos-view*` | `wave1/U1-videos.md` |
| U2 | 同意の画面 | TSX | `web/src/domains/consent/` | `wave1/U2-consent-ui.md` |
| U3 | 解析の開始と進捗 | TSX | `web/src/domains/analysis/` | `wave1/U3-analysis-ui.md` |

### 第2波（11）

| ID | 名前 | 言語 | 書いてよい場所 | 依存 | 指示書 |
| --- | --- | --- | --- | --- | --- |
| P2 | 健康指標（心拍・呼吸・瞬目） | Python | `workers/stages/vitals/` | P1 | `wave2/P2-vitals.md` |
| P3 | 外見（目・髪・肌・くま・血色） | Python | `workers/stages/appearance/` | P1 | `wave2/P3-appearance.md` |
| P4 | 表情 | Python | `workers/stages/expression/` | P1 | `wave2/P4-expression.md` |
| P6 | 声の調子 | Python | `workers/stages/voice/` | P1, P5 | `wave2/P6-voice.md` |
| P7 | 口の動きと読唇 | Python | `workers/stages/lipsync/` | P1, P5 | `wave2/P7-lipsync.md` |
| P8 | 所見レポート | Python | `workers/stages/report/` | 全段階の結果形式 | `wave2/P8-report.md` |
| P9 | 人種の推定（個別同意） | Python | `workers/stages/ethnicity/` | P1 | `wave2/P9-ethnicity.md` |
| P10 | 顔パーツの詳細分析 | Python | `workers/stages/faceparts/` | P1 | `wave2/P10-faceparts.md` |
| U4 | 結果の概要画面 | TSX | `web/src/domains/results/`、`web/src/views/results-view*` | W2 | `wave2/U4-results.md` |
| U5 | 発話の画面 | TSX | `web/src/domains/speech/`、`web/src/views/speech-view*` | W2 | `wave2/U5-speech-view.md` |
| U6 | 顔パーツの詳細分析の画面 | TSX | `web/src/domains/faceparts/`、`web/src/views/faceparts-view*` | W2 | `wave2/U6-faceparts-view.md` |

## 3. 間違いを防ぐ仕組み

| 仕組み | 内容 |
| --- | --- |
| 契約はコードで確定済み | 型、DB、API のルート、サービスのインターフェース、画面部品の props は F0 が書き終えている。coder はその中身を実装するだけで、契約を変えない |
| 書く場所が重ならない | 1ファイルの所有者は1人。`ownership.json` に定義し、`bun scripts/wp-audit.ts` で違反を検出する |
| 自分の範囲だけを検査する1コマンド | `bun scripts/wp-check.ts <ID>`。他の coder の作業中ファイルで型検査が落ちても、自分の範囲だけで合否を出す |
| 重い推論は直列にする | モデルを動かす試験は `--heavy` 付きで実行し、排他ロックで1つずつ走らせる（メモリ 32GB を奪い合わないため） |
| Python は段階ごとに独立 | 段階ごとに別の `pyproject.toml` と仮想環境。依存の衝突も、共有ファイルの取り合いも起きない |
| 同意の二重検査 | API がジョブ作成時に検査し、ランナーも起動前に再検査する。段階と同意項目の対応表は1か所（`shared/schemas/stages.ts`） |
| 偽の出力の禁止 | モデルが入手できない・品質が足りない場合は `skipped` か値 `null` と理由を返す。固定値や乱数で埋めない |

## 4. coder の起動方法

各 coder には次の文面を渡す（`<ID>` と `<波>` と指示書の名前を置き換える）。

```
あなたは face-detector の作業単位 <ID> の担当です。作業場所はこのリポジトリのチェックアウト（複製せず、ここで直接作業する）。
次の順に読んでから実装してください。
1. docs/work-orders/00-common-rules.md（全員共通のルール。必ず守る）
2. docs/work-orders/01-contracts.md（契約。変更禁止）
3. docs/work-orders/wave<波>/<指示書>.md（あなたの作業）
書いてよいのは docs/work-orders/ownership.json の <ID> の paths だけです。
完了条件は `bun scripts/wp-check.ts <ID>` の成功と、指示書の「受け入れ条件」です。
サーバーの起動・停止、git の commit / push / checkout / reset、他人のファイルの変更・削除、worktree の作成はしないでください。
最後に 00-common-rules.md の「報告の形式」で報告してください。
```

波の中の coder は、1つのメッセージでまとめて起動する（同時に走らせる）。

## 5. 最初の一括構築に含めないもの

次は利用者の手続きや別の機材が要るか、土台ができてからのほうが安全なので、後続に回す。

| 項目 | 理由 |
| --- | --- |
| 3D モデルの作成・表示・動きの付与 | **このプロジェクトの責務ではない。** face-detector は顔パーツの詳細分析（寸法・特徴点・色・参照画像・モデリング用の説明書）までを担当し、モデリングは web-blender の CLI で行う。動きの書き出し（`.motion3.json` やアニメーション付き GLB）も作らない |
| ブラウザ内のリアルタイム解析（カメラ映像からその場で心拍など） | サーバー側と同じ計算を別言語で二重に持つことになる。まず「録画 → アップロード → 解析」に一本化する |
| 深層学習による心拍推定 | 学習済み重みのライセンスと入手方法の確認が要る。まず信号処理（POS/CHROM）で作る |
| 話者分離（誰が話したか） | 実装対象外。P7 は抽出音声と口の動きが重なる区間を出す |
| 顔の形の精密な 3D 復元（FLAME など） | モデルの利用登録が要る（非商用ライセンス）。P10 は MediaPipe の点に基づく計測にとどめる |
| 外部 API（クラウドの VLM）への送信 | 初回はすべて手元の PC で処理する。同意項目の枠だけ用意する |

## 6. 利用者に用意してもらうもの

| いつまでに | もの |
| --- | --- |
| F0 の前 | 基準コミットを作る許可（`git init` と、F0・各波の後のコミット）。所有範囲の監査が `git status` を使うため |
| 第1波の前 | 本人が映った約 60 秒の動画を `data/samples/self.mp4` に置く。下の台本どおりに撮る。P1 の重い試験（向きと左右の符号の検証）と、関門1での実データ作成に使う。可能なら、定規で測った自分の瞳孔間距離・顔の幅（mm）を `data/samples/self-measure.txt` に書く（P10 の精度の確認に使う） |
| 関門2 | 開発サーバーとランナーの起動（`bun run dev`、`bun run worker`）。coder と親は起動しない |

### 見本動画の台本（`data/samples/self.mp4`）

向きや左右の符号は取り違えやすいので、決まった順番の動きを撮って自動で検証する。**左右反転（鏡像）していない動画**で、上半身（肩まで）が入り、顔が明るく映るようにする。各動作の間は正面に戻って1秒ほど止まる。

| 順 | 動作（自分から見た向き） | 目安 |
| --- | --- | --- |
| 1 | 正面を向いて静止（心拍・呼吸の測定に使う。話さない） | 20 秒 |
| 2 | 顔を**自分の右**へ向ける → 正面 | 3 秒 |
| 3 | 顔を**自分の左**へ向ける → 正面 | 3 秒 |
| 4 | 顔を**上**へ向ける → 正面 | 3 秒 |
| 5 | 顔を**下**へ向ける → 正面 | 3 秒 |
| 6 | 頭を**自分の右肩**の方へ傾ける → 正面 | 3 秒 |
| 7 | **右目**だけを閉じる（2秒）→ 開く | 3 秒 |
| 8 | **左目**だけを閉じる（2秒）→ 開く | 3 秒 |
| 9 | 日本語で2〜3文話す（例:「今日は十二月十六日です。これは解析の試験用の動画です。」） | 10 秒 |
| 10 | 英語で1〜2文話す（例: "This is a test video for the analysis pipeline."） | 8 秒 |

話した文は `data/samples/self.txt` に書いておく（音声認識の確認に使う）。
