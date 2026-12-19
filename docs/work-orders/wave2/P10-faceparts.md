# P10 顔パーツの詳細分析（第2波・Python）

## 目的
顔の各パーツ（輪郭、目、眉、鼻、口、あご）の寸法・位置・形・色を、mm 単位の構造化データとして出す。**このプロジェクトの最終成果物**で、これを入力にして web-blender の CLI で 3D モデルを作る（モデリング自体はこの作業に含まない）。

## 最初に読むもの
- 契約書 §5（前処理の出力、左右の定義）、§6（指標 `faceparts.*`、成果物 `faceparts.*`）、**§10（座標系、縮尺、`spec.json` の全項目、特徴点の名前、`modeling-brief.md` の内容）**、§11
- `shared/schemas/faceparts.schema.ts`（F0）
- `fixtures/job-synthetic/`（標準の顔の形を既知の向きに回した合成データ。寸法の正解は `EXPECTED.md`）
- `data/samples/job-self/`（あれば）、`data/samples/self-measure.txt`（あれば。本人が定規で測った値）
- 使い手の側を知るために（読むだけ）: `../web-blender/README.md` の「CLI」、`../web-blender/docs/llm.md`、`../web-blender/examples/midnight.forma` の先頭 90 行（顔が、断面の座標の並びで作られていることを確認する）
- 参考: MediaPipe Face Mesh の点の番号の図（`mediapipe` の `face_mesh_connections` と、公開されている canonical face model の UV 図）

## F0 で用意済みのもの（契約書 §11）
- 点の番号と寸法の定義は `fd_common.facemesh` にある（`KEYPOINT_LANDMARKS`、`AUX_LANDMARKS`、`IRIS_LEFT` / `IRIS_RIGHT`、`named_points`、`measure_keypoints`）。合成データの正解も同じ定義で作ってあるので、**定義を自分で書き直さない**。定義に誤りを見つけたら親に報告する。
- 正解は `fixtures/job-synthetic/expected.json`（`measurements` と `keypoints`）。読みやすい版が `EXPECTED.md`。
- 合成データは平行投影で作ってある（遠近の歪みは無い）。実物の動画では遠近の歪みがあるので、合成データでの一致は「計算の正しさ」の確認であり、実物での精度の保証ではない。そのことを `notes` と説明書に書く。

## 書いてよい場所
`workers/stages/faceparts/**`

依存は `numpy`、`scipy`、`opencv-python-headless` だけ（学習済みモデルは使わない。`model_*.py` は無い）。

## 実装内容

| ファイル | 内容 |
| --- | --- |
| `frames.py` | 計測に使うフレームの選択 |
| `scale.py` | 虹彩の直径から縮尺（mm / 画素）を求める |
| `align.py` | 各フレームの点を、頭に固定した座標系に直す |
| `keypoints.py` | 特徴点の取り出し。**番号の表は自分で作らず、`fd_common.facemesh` の `KEYPOINT_LANDMARKS`・`AUX_LANDMARKS`・`named_points` を使う** |
| `measure.py` | 特徴点から各寸法を計算する。**寸法の定義は `fd_common.facemesh.measure_keypoints(key, aux)` が正本**（下の表はその説明）。これを呼んで、`spec.json` の形に詰め替える |
| `shape.py` | 顔の形の分類 |
| `aggregate.py` | フレームごとの値 → 中央値・標準偏差・信頼度 |
| `images.py` | 確認用画像と参照画像 |
| `brief.py` | `modeling-brief.md` の生成 |
| `__main__.py` | つなぐ |

### 1. フレームの選択
- 条件: 対象者が検出されている、前処理の品質が使える、**無表情に近い**（`jawOpen` < 0.1、`mouthSmile*` < 0.2、`eyeBlink*` < 0.2、`browDown*`・`browInnerUp` < 0.3）。
- 正面のフレーム（|yaw| < 8 度、|pitch| < 8 度、|roll| < 8 度）を最大 30 枚（時刻が散らばるように）。**10 枚未満なら `StageSkip("low_quality", "正面・無表情のフレームが足りません")`。**
- 横向きのフレーム（|yaw| が 20〜45 度）があれば、左右それぞれ最大 10 枚（奥行きの確認と参照画像に使う）。

### 2. 縮尺
- 正面のフレームごとに、左右の虹彩の横の直径（点 469 と 471、474 と 476 の距離。画素）を求め、左右の平均を取る。
- `mmPerPixel = 11.7 / 直径（画素）`。フレーム間の中央値を使う。`scale.confidence` は、ばらつき（変動係数）から決める（2% 以下 → 0.9、10% 以上 → 0.3、間は線形）。
- 虹彩の直径が 12 画素未満なら、縮尺の信頼度を 0.3 以下にし、`notes` に「顔が小さく映っているため、寸法の精度が下がります」と書く。

### 3. 頭に固定した座標系への変換
- 各フレームの点を画素の単位に直す: `X = x × 幅`、`Y = y × 高さ`、`Z = z × 幅`（MediaPipe の z は、x と同じ縮尺の相対値）。
- 頭の回転を取り除く。方法は、**全フレームの点の集まりを、正面のフレームの平均の形に剛体で位置合わせする**（回転と平行移動だけの最小二乗。拡大縮小は別に、両目の瞳孔の距離で正規化）。前処理の `head_matrix` は初期値や検算に使ってよい。
- 契約 §10 の座標系に直す: 原点は両瞳孔の中点、+x は対象者の左（＝画像の右）、+y は上（＝画像の下向きを反転）、+z は前方（＝MediaPipe の z は手前が負なので反転）。両瞳孔を結ぶ線が x 軸に平行になるよう、最後に roll を補正する。
- mm に直す（`mmPerPixel` を掛ける）。
- 特徴点ごとに、フレーム間の中央値を `keypoints` の値にする。

### 4. 寸法
特徴点の座標から計算する。**正面の寸法（幅・高さ・角度）は x と y だけを使う**（z の誤差を持ち込まない）。奥行きの寸法（`nose.tipProjection`、`jaw.chinProjection`）は z を使い、信頼度の上限を 0.4 にする。

| 項目 | 計算 |
| --- | --- |
| `face.height` | `forehead_top` 〜 `chin_tip` の y の差 |
| `face.width` / `jawWidth` / `chinWidth` | `cheek_l`〜`cheek_r`、`jaw_angle_l`〜`jaw_angle_r`、あご先の左右（口角の真下の輪郭の点）の x の差 |
| `face.thirds` | `forehead_top`〜眉の内側の中点、〜`subnasale`、〜`chin_tip` の縦の長さを、合計で割った比 |
| `face.shape` | `shape.py`: 幅 ÷ 高さ、あごの幅 ÷ 頬の幅、額の幅 ÷ 頬の幅 の3つの比から、決めた境界値の表で分類する。境界値と根拠を docstring に書く |
| `eyes.*` | 瞳孔間、目頭間、目尻間の距離。各目: 幅（目頭〜目尻）、開いた高さ（上まぶた〜下まぶた）、傾き（目頭から目尻への線の角度。**目尻が上がると正**。左右で符号の向きが揃うよう、鼻側から外側へ測る）、`irisVisibleRatio`（開いた高さ ÷ 虹彩の直径。1 を超えたら 1） |
| `brows.*` | 長さ（内側〜外側）、山の高さ（内側と外側を結ぶ線から山までの距離）、傾き（目と同じ向きの約束）、目までの距離（眉の山 〜 目の上端） |
| `nose.*` | 長さ（`nasion`〜`subnasale`）、幅（`alar_l`〜`alar_r`）、鼻筋の幅（鼻の中ほどの左右の点）、高さ（`nose_tip` の z − `subnasale` の z） |
| `mouth.*` | 幅（口角間）、上唇の高さ（`lip_top`〜`stomion`）、下唇の高さ（`stomion`〜`lip_bottom`）、人中（`subnasale`〜`lip_top`）、口角の傾き（唇の合わせ目の中央から見た口角の高さ。上がると正。左右の平均） |
| `jaw.*` | 角度（あごの角での、耳側の輪郭とあご先側の輪郭のなす角。正面から見た値）、あごの高さ（`lip_bottom`〜`chin_tip`）、あごの突出（`chin_tip` の z − `subnasale` の z） |
| `asymmetry.*` | 左右の目の高さの差、眉の高さの差、口角の高さの差（いずれも**左 − 右**、mm）、鼻先の x（顔の中心線からのずれ。左が正） |

各項目は、フレームごとに計算して中央値を `value`、標準偏差を `sd` にする。信頼度 = `scale.confidence × clip(1 − sd ÷ (|value| × 0.1 + 0.5), 0, 1)`（角度と比は、縮尺の信頼度を掛けない）。

### 5. 色
外見の段階の結果（`ctx.dep_result("appearance")`）があれば、`detail.hex` を `colors` に写す（肌、髪、瞳。唇は `complexion_redness` の `detail.lipLab` を sRGB に直す）。無い項目は `null`。**この段階で色を測り直さない。**

### 6. 画像
- `faceparts.overlay`: 最も正面に近いフレームに、特徴点（名前の頭文字つき）と主な寸法の線（顔の幅・高さ、瞳孔間、鼻の長さと幅、口の幅）と mm の値を描く。
- `faceparts.reference_front`: 正面のフレームのうち最も無表情なものを、両瞳孔が水平・中央に来るよう回転し、顔の高さの 1.5 倍の正方形に切り出して 512×512 にする。**切り出しに他の人の顔が入る場合は、その領域をぼかす**（前処理の `box` は対象者のものだけなので、他の顔の位置は分からない。そこで、動画の `faceCountMax` が 2 以上のときは、切り出しを対象者の顔の枠の 1.2 倍に狭める）。
- `faceparts.reference_side`: 横向きのフレームがあれば、|yaw| が最大のものを同じ方法で。無ければ作らない（成果物にも登録しない）。

### 7. 説明書（`modeling-brief.md`）
契約 §10 に挙げた内容を、決まった見出しで出す。値は `spec.json` と一致させる（説明書の数値は `spec.json` から生成し、手で書かない）。

```
# 顔パーツの計測結果（モデリング用）
## この資料について        … 参考値であること、縮尺の仮定（虹彩 11.7mm）、測った枚数
## 座標系                  … 契約 §10 の定義。web-blender の原稿の座標系とは別なので、対応づけが必要なこと
## 全体                    … 顔の高さ・幅・形・縦の比
## 目 / 眉 / 鼻 / 口 / あご  … 寸法の表（項目、値、単位、信頼度）
## 左右差
## 色                      … 肌・髪・瞳・唇の 16 進表記
## 特徴点の座標            … 名前、x、y、z（mm）
## 信頼度が低い項目        … 信頼度 0.5 未満の項目の一覧と理由
## 測っていないもの        … 耳、頭の後ろ、髪型、まぶたの細部、歯
## 添付                    … spec.json、参照画像のファイル名
## web-blender での使い方  … 契約 §10 に書いた手順
```

### 8. 結果
指標 `faceparts.face_shape`（`detail.ratios` に3つの比）、`faceparts.frames_used`（`detail.yawRangeDeg`）。成果物は `faceparts.spec`（`spec.json`）、`faceparts.brief`、`faceparts.overlay`、`faceparts.reference_front`、あれば `faceparts.reference_side`。

## 落とし穴
- **左右を取り違えやすい。** 座標系の +x は対象者の左で、画像では右側。MediaPipe の点の番号は、対象者の右目が 33（目尻）〜133（目頭）、左目が 362（目頭）〜263（目尻）の系列。番号の表を作ったら、`faceparts.overlay` を自分で開いて、名前の頭文字が正しい位置にあることを確かめる（`data/samples/job-self/` がある場合）。合成データでも、左右で値を変えた試験（試験 4）で確かめる。
- y の向き（画像は下が正、座標系は上が正）と z の向き（MediaPipe は手前が負）の反転を忘れない。
- 縦横の比: 正規化された x と y を、そのまま距離の計算に使わない（幅と高さを掛けて画素に直してから）。
- 表情があるフレームを混ぜると、口・目・眉の寸法が変わる。無表情の条件を緩めない。足りなければスキップする。
- 生え際は MediaPipe の点には無い（額の上端の点 10 は、顔の輪郭の上端）。`face.height` は「額の上端の点まで」であることを、説明書の該当行に明記する。
- 耳、頭の後ろ、首は測れない。測っていないものを推測で埋めない（`null` にし、「測っていないもの」に書く）。
- 眼鏡があると虹彩の点がずれることがある。左右の虹彩の直径の差が 15% を超えるフレームは、縮尺の計算から除く。
- 参照画像は個人の顔そのもの。段階のディレクトリの外に書かない。ログに出さない。
- 角度は度。比は 0〜1（または無次元）。単位を `measure.unit` に必ず入れる。

## 受け入れ条件
`bun scripts/wp-check.ts P10` が成功し、次の試験がある。

1. 縮尺: 虹彩の直径が既知の合成の点で、`mmPerPixel` が ±1%。直径の小さい入力で信頼度が下がる。左右差の大きいフレームが除かれる。
2. 座標系: 正面の合成の点で、両瞳孔が x 軸上で原点対称、対象者の左目の x が正、眉の y が正、鼻先の z が正。
3. 回転の除去: 同じ顔の形を yaw ±30 度、pitch ±15 度、roll ±10 度に回して投影した点から、正面と同じ特徴点の座標（誤差 1mm 以内）が得られる。
4. **`fd_common.testing.fixture_job(tmp_path)` で段階全体を実行し、`fixtures/job-synthetic/expected.json` の `measurements` と、長さは ±3%、角度は ±1.5 度、比は ±0.02 で一致する。`keypoints` は 1.5mm 以内。** さらに、`Scenario.scale_x = 1.2`（対象者の左半分だけ横に伸ばす）で作った `synthetic_job` で、`eyes.left.width` が `eyes.right.width` の約 1.2 倍になる（左右を取り違えていないこと）。
5. 顔の形の分類: 各分類の代表的な比で、その分類になる。境界の近くで不安定にならない（境界値の前後の入力）。
6. 無表情の条件: 表情のあるフレームが除かれる。正面のフレームが 10 枚未満で `skipped`。
7. 信頼度: フレーム間のばらつきが大きい項目の信頼度が下がる。奥行きの寸法が 0.4 を超えない。
8. 色: 外見の結果がある場合に写され、無い場合に `null`。
9. 説明書: 決まった見出しがすべてあり、表の数値が `spec.json` と一致する。信頼度 0.5 未満の項目が「信頼度が低い項目」に載る。
10. `spec.json` と結果が共有の JSON Schema を通る。横向きのフレームが無いとき、`reference_side` が成果物に無い。
11. （`data/samples/job-self/` があれば）段階を実行し、`overlay` と参照画像を自分で開いて確認した結果を報告に書く。`self-measure.txt` があれば、瞳孔間距離と顔の幅を比べ、差（%）を報告に書く。
