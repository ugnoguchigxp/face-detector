# P4 表情（第2波・Python）

## 目的
顔の筋肉の動き（Action Unit）と、表情の分類・快不快・覚醒度を時系列で出す。**内面の感情を断定しない。観察された表情として出す。**

## 最初に読むもの
- 契約書 §5、§6（指標 `expression.*`、区間 `expression.episode`、成果物 `expression.*`）、§11
- `fixtures/job-synthetic/`、`data/samples/job-self/`（あれば）
- 背景: Barrett et al., "Emotional Expressions Reconsidered"（2019）、Savchenko, HSEmotion（2022）

## F0 で用意済みのもの（契約書 §11）
- `src/fd_<段階>/__main__.py` は雛形（`StageSkip("model_unavailable", "未実装")` を返す）。`tests/test_skeleton.py` とともに実装に置き換える。
- 同意項目と必須の入力の確認、例外時の `failed` の記録、結果の検証は `run_stage` が行う。自分で書かない。
- 試験は `fd_common.testing` の `synthetic_job`（台本を自分で作れる）、`fixture_job`（全段階の見本の結果付き）、`run_main` を使う。`fixtures/job-synthetic` の各段階の `result.json` は見本の値で、正解は `expected.json` と `EXPECTED.md`。

## 書いてよい場所
`workers/stages/expression/**`

## 使うもの
| 用途 | ライブラリ・モデル |
| --- | --- |
| 表情の分類と快不快・覚醒度 | `hsemotion-onnx`（モデル `enet_b0_8_va_mtl`。8 分類 + valence + arousal）、`onnxruntime` |
| Action Unit | 学習済みモデルは使わない。前処理の表情係数から下の表で求める |

## 実装内容

| ファイル | 内容 |
| --- | --- |
| `model_emotion.py` | モデルの読み込みと、顔画像 1 枚の推論だけ |
| `au.py` | 表情係数 → AU の強さ |
| `crop.py` | 顔の切り出し（位置合わせ） |
| `episodes.py` | 時系列 → 区間 |
| `summary.py` | 全体の指標 |
| `__main__.py` | つなぐ |

### Action Unit（表情係数からの対応）
左右があるものは平均。値は 0〜1。

| AU | 意味 | 表情係数 |
| --- | --- | --- |
| AU01 | 眉の内側を上げる | `browInnerUp` |
| AU02 | 眉の外側を上げる | `browOuterUpLeft/Right` |
| AU04 | 眉を下げる・寄せる | `browDownLeft/Right` |
| AU05 | 上まぶたを上げる | `eyeWideLeft/Right` |
| AU06 | 頬を上げる | `cheekSquintLeft/Right` |
| AU07 | まぶたを緊張させる | `eyeSquintLeft/Right` |
| AU09 | 鼻にしわを寄せる | `noseSneerLeft/Right` |
| AU10 | 上唇を上げる | `mouthUpperUpLeft/Right` |
| AU12 | 口角を上げる | `mouthSmileLeft/Right` |
| AU14 | えくぼを作る | `mouthDimpleLeft/Right` |
| AU15 | 口角を下げる | `mouthFrownLeft/Right` |
| AU17 | あごを上げる | `mouthShrugLower` |
| AU20 | 唇を横に引く | `mouthStretchLeft/Right` |
| AU23 | 唇を固く結ぶ | `mouthPressLeft/Right` |
| AU25 | 唇を開く | `max(mouthLowerDownLeft/Right の平均, jawOpen × 0.5)` |
| AU26 | あごを下げる | `jawOpen` |
| AU45 | 瞬目 | `eyeBlinkLeft/Right` |

名前で引く（番号を固定で書かない）。成果物 `expression.au`（10Hz に間引いた全 AU の時系列）。

### 分類と快不快・覚醒度
1. 5fps で、対象者の顔が検出され品質が使えるフレームを選ぶ。
2. 顔の枠を 1.3 倍に広げて正方形に切り出し、両目を結ぶ線が水平になるよう回転してから、モデルの入力の大きさにする。
3. モデルで 8 分類の確率と valence・arousal を得る。分類名は `neutral`、`happy`、`sad`、`surprise`、`fear`、`disgust`、`anger`、`contempt`（モデルの出力名をこの綴りに対応させる）。
4. 確率と valence・arousal を、1 秒の窓の移動平均で平滑化する。
5. 成果物 `expression.valence_arousal`。

### 区間（`expression.episode`）
- 平滑化した確率の最大の分類が、0.5 以上で 1 秒以上続く範囲を1つの区間にする。`neutral` の区間は出さない。
- `label` は分類名、`confidence` は区間内の確率の平均、`data` は `{ valence, arousal, topAus }`（区間内で平均が大きい AU を上位 3 つ、`[{ au: "AU12", mean: 0.6 }, …]`）。
- **話している間の口の動きを表情と誤りやすい。** 区間内の AU25・AU26 の時間方向の標準偏差が 0.1 を超える（＝話している）場合、`confidence` に 0.7 を掛け、`data.speaking: true` を付ける。

### 全体の指標
- `expression.dominant`: `neutral` を含めた、時間の割合が最大の分類。`detail.distribution` に各分類の時間の割合。`confidence` は null。解析可能率は `quality.usableRatio` に格納する。
- `expression.valence` / `expression.arousal`: 平滑化した値の平均。`confidence` は null。解析できたフレームの割合は `quality.usableRatio` に格納する。
- 解析できたフレームが 5 秒分（25 枚）未満なら `StageSkip("low_quality", …)`。

## 落とし穴
- モデルの出力の並び（分類の順）は、ライブラリの定義から取る。自分で順番を仮定しない。valence・arousal の値の範囲（−1〜1）も、ライブラリの出力を確認して合わせる。
- 切り出しは RGB のまま渡す（`iter_frames` は RGB。OpenCV の関数は BGR を前提にするものがある。変換の有無を1か所にまとめる）。
- 横顔（|yaw| > 30 度）のフレームは分類にかけない（精度が落ちる）。
- 結果の `message` や `notes` に「怒っている」「悲しんでいる」のような、内面を断定する文を書かない。「怒りの表情に分類された区間」のように書く。
- 文化差・個人差があることを、`notes` の固定文として `expression.dominant` に入れる。
- 推論は `heavy_lock()` で囲む。1 枚ずつではなく、まとめて（32 枚ずつ）推論する。

## 受け入れ条件
`bun scripts/wp-check.ts P4` が成功し、次の試験がある。

1. AU の対応: 各表情係数だけを 1 にした入力で、対応する AU だけが期待値になる。名前が無い場合は内容の分かる例外。
2. 区間の作成: 合成の確率列（0〜3 秒 neutral、3〜6 秒 happy 0.8、6〜6.5 秒 surprise 0.9、…）で、happy の区間が 1 つ出て、0.5 秒の surprise は出ない。`neutral` の区間が出ない。
3. 話している区間で `confidence` が下がり、`speaking` が付く。
4. 全体の指標の計算。解析できたフレームが足りないとき `skipped`。
5. 切り出し: 傾いた顔の点から、両目が水平になる変換が作られる。
6. `fixtures/job-synthetic`（モデルは偽物に差し替え）で段階全体が動き、結果と時系列が共有の JSON Schema を通る。
7. （`--heavy`）モデルを実際に読み込み、灰色の画像 1 枚で、8 分類の確率（合計 1）と valence・arousal が返る。
8. （`--heavy`、`data/samples/job-self/` があれば）段階を実行し、台本の各区間での結果を報告に書く。
