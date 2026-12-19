# P6 声の調子（第2波・Python）

## 目的
声の高さ・間の取り方と、声から分類した感情を出す。必要な同意項目は `speech` と `expression` の両方（`run_stage` が確認する）。

## 最初に読むもの
- 契約書 §5（`audio.wav`）、§6（指標 `voice.*`、区間 `voice.emotion`、成果物 `voice.pitch`）、§11
- `fixtures/audio/`、`data/samples/job-self/stages/speech/result.json`（あれば。音声認識の実出力）
- 手法: Ma et al., emotion2vec（2023）

## F0 で用意済みのもの（契約書 §11）
- `src/fd_<段階>/__main__.py` は雛形（`StageSkip("model_unavailable", "未実装")` を返す）。`tests/test_skeleton.py` とともに実装に置き換える。
- 同意項目と必須の入力の確認、例外時の `failed` の記録、結果の検証は `run_stage` が行う。自分で書かない。
- 試験は `fd_common.testing` の `synthetic_job`（台本を自分で作れる）、`fixture_job`（全段階の見本の結果付き）、`run_main` を使う。`fixtures/job-synthetic` の各段階の `result.json` は見本の値で、正解は `expected.json` と `EXPECTED.md`。

## 書いてよい場所
`workers/stages/voice/**`

## 使うもの
| 用途 | ライブラリ・モデル |
| --- | --- |
| 声の高さ | `librosa`（`pyin`） |
| 声の感情 | `funasr` と `emotion2vec_plus_base`（Hugging Face から取得: `hub="hf"`、モデル ID `emotion2vec/emotion2vec_plus_base`） |

モデルのライセンスと入手元を確認し、`ctx.model(...)` に記録する。利用条件が研究目的に限られる場合は、その旨を報告に書く。

## 実装内容

| ファイル | 内容 |
| --- | --- |
| `model_ser.py` | モデルの読み込みと、音声 1 区間の推論だけ |
| `intervals.py` | 解析する発話区間の決定 |
| `pitch.py` | 声の高さの抽出と統計 |
| `pauses.py` | 間の割合 |
| `emotion.py` | 推論結果 → 区間と指標 |
| `__main__.py` | つなぐ |

### 発話区間
- 音声認識の結果（`ctx.dep_result("speech")`）があれば、`speech.utterance` の区間を使う。
- 無ければ、エネルギーによる簡易な検出（短時間エネルギーが、全体の 10 パーセンタイル + 10dB を超える区間。0.3 秒未満の途切れは結合、0.5 秒未満の区間は捨てる）。この場合は全指標の `notes` に「音声認識の結果が無いため、簡易な発話検出を使用」と書く。
- 音声が無い → `StageSkip("no_audio", …)`。発話区間の合計が 3 秒未満 → `StageSkip("no_speech", …)`。

### 声の高さ
- `pyin`（範囲 65〜500Hz、フレーム間隔 10ms）で、発話区間の中の有声フレームの基本周波数を得る。
- `voice.pitch_mean` = 有声フレームの**中央値**（Hz）。`detail.sdSemitones` = 中央値を基準にした半音単位の標準偏差（Hz のままのばらつきは、声の高さに依存するため）。
- 有声フレームが 1 秒分未満なら `null`。
- 成果物 `voice.pitch`: `f0Hz`（無声は null）と `energyDb`、30Hz に間引く。

### 間の割合
`voice.pause_ratio` = 最初の発話の開始から最後の発話の終了までの間で、発話していない時間の割合（0.2 秒未満の途切れは発話に含める）。

### 声の感情
- 発話区間ごとに推論する。10 秒を超える区間は 10 秒ごとに分ける。1 秒未満の区間は前後と結合し、それでも 1 秒未満なら推論しない。
- モデルの分類（怒り、嫌悪、恐れ、喜び、中立、その他、悲しみ、驚き、不明）を、識別子 `anger`、`disgust`、`fear`、`happy`、`neutral`、`other`、`sad`、`surprise`、`unknown` に対応させる。
- 区間 `voice.emotion`: `label` は確率最大の分類、`confidence` はその確率、`data.distribution` は全分類の確率。
- `voice.emotion_dominant`: 区間の長さで重み付けした確率の平均が最大の分類（`other` と `unknown` は除いて選ぶ）。`detail.distribution`。

## 落とし穴
- `pyin` は遅い（音声の長さの数倍かかることがある）。発話区間だけに掛ける。10 分の音声で制限時間（900 秒）に収まること。
- 倍音や半分の周波数への誤検出（オクターブの誤り）がある。中央値から 1 オクターブ以上離れた値は外れ値として除く。
- `funasr` はモデルの取得先の既定が別のサービス。`hub="hf"` を指定する。取得できない環境では `StageSkip` ではなく、**声の感情だけを出さず**（`voice.emotion_dominant` を `null`、`notes` に理由）、声の高さと間の割合は出す。
- モデルの出力のラベルは「中国語/英語」の形の文字列のことがある。対応表は文字列の完全一致ではなく、英語の部分で引く。未知のラベルは `unknown`。
- 声の感情は、言語・録音環境・個人差の影響が大きい。`notes` に固定の注意文を入れる。「怒っている」と断定する文を書かない。
- 音声は 16kHz・モノラル。モデルが求める形式と合っているか確認する。
- 推論は `heavy_lock()` で囲む。認識した文面をログに出さない。

## 受け入れ条件
`bun scripts/wp-check.ts P6` が成功し、次の試験がある。

1. 合成音（220Hz の調波音 2 秒 → 無音 1 秒 → 330Hz 2 秒）で、有声フレームの基本周波数が ±3% に入り、`pitch_mean` と `sdSemitones` が期待値、`pause_ratio` が 0.2 前後。
2. オクターブの誤りの除去。
3. 発話区間: 音声認識の結果がある場合と無い場合（簡易検出と `notes`）。
4. 音声なし・発話が短すぎる場合の `skipped`。
5. 声の感情（モデルは偽物）: 区間の分割と結合、ラベルの対応（「生气/angry」→ `anger`、未知 → `unknown`）、全体の集計、モデルが使えないときに他の指標が出ること。
6. 結果と時系列が共有の JSON Schema を通る。
7. （`--heavy`）`fixtures/audio/say-en.wav` でモデルを実際に動かし、分類の確率（合計がほぼ 1）が返る。使ったモデルのライセンスを報告に書く。
