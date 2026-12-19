# P1 前処理（第1波・Python）

## 目的
動画から、後続の全段階が使う共通の入力を作る: 音声の分離、対象者の顔の追跡（478 点・表情係数・頭の向き）、肩の位置、品質判定、代表フレーム。**この出力の形と符号が全段階の土台**になるので、正確さを最優先する。

## 最初に読むもの
- 契約書 §4（段階の約束）、**§5（出力の形。全項目）**、§6（結果）、§11（`fd_common`）
- `workers/common/`（`run_stage`、`video.iter_frames`、`testing`）
- `docs/work-orders/README.md` の「見本動画の台本」

## F0 で用意済みのもの（契約書 §11）
- `fd_common.facemesh.BLENDSHAPE_NAMES` が、表情係数の 52 個の並びの正本。モデルが返す名前の並びがこれと同じであることを確かめ、違う場合は名前で並べ替えてから出力する。
- 出力の形は `fd_common.prepare.check_facetrack(arrays)` と `load_prepare(dir)` で確かめられる（契約どおりでなければ問題の一覧が返る・例外になる）。自分の出力をこれに通す試験を書く。
- 合成の出力の見本は `fd_common.synthetic.build_facetrack(default_scenario())`。頭の向きの符号と左右の約束は、`fd_common.synthetic.rotation` と同じにする。

## 書いてよい場所
`workers/stages/prepare/**`

## 使うもの
| 用途 | ライブラリ・モデル |
| --- | --- |
| 顔 | `mediapipe` の Face Landmarker（`face_landmarker.task`、float16）。`running_mode=VIDEO`、`num_faces=4`、`output_face_blendshapes=True`、`output_facial_transformation_matrixes=True` |
| 肩 | `mediapipe` の Pose Landmarker（`pose_landmarker_lite.task`）。左肩 = 点 11、右肩 = 点 12 |
| 音声 | `ffmpeg`（子プロセス。パスは環境変数 `FFMPEG_PATH`、既定 `ffmpeg`） |
| 画像 | `opencv-python-headless`、`numpy` |

モデルのファイルは `ctx.models_dir` に無ければダウンロードする（`https://storage.googleapis.com/mediapipe-models/…`）。ダウンロードは一時ファイルに書いてから名前を変える。

## 実装内容

| ファイル | 内容 |
| --- | --- |
| `model_face.py` / `model_pose.py` | モデルの読み込みと、1フレームの推論の呼び出しだけ |
| `audio.py` | ffmpeg の引数の組み立てと実行 |
| `subject.py` | 複数の顔から対象者を選び、追い続ける（純粋な計算） |
| `pose.py` | 変換行列 → yaw・pitch・roll（純粋な計算） |
| `quality.py` | 1秒ごとの品質判定（純粋な計算） |
| `keyframes.py` | 代表フレームの選択と切り出し |
| `writer.py` | `meta.json`、`facetrack.npz`、`quality.json` の書き出し |
| `__main__.py` | 上をつなぐ |

処理の流れ:

1. `fd_common.video.read_meta` で情報を取り、`meta.json` の元にする。
2. 以前の分離音声があれば削除する。発話の同意がない場合は音声の分離を行わない。
3. `iter_frames` で全フレームを順に処理し、顔と肩を推論する。進捗を 1 秒に1回程度出す。
4. 対象者の選択（下記）。
5. 頭の向き、品質、代表フレームを計算する。契約 §5 の条件を満たす場合だけ、口の動きのある区間の音声を保存する（16kHz・モノラル・16bit）。映像の t=0 と揃え、他の区間には無音を入れる。保存画像では対象の顔枠の外を黒くする。
6. 結果: 区間 `prepare.unusable`（品質が使えない区間を、同じ理由で連続する範囲にまとめる）、成果物 `prepare.quality`（`quality.json`）と `prepare.track_overlay`（`debug/track_overlay.jpg`: 等間隔の 6 フレームに、対象者の枠と点、他の顔の枠を描いて並べた画像）。指標は無い。

### 対象者の選択
- 動画全体で顔が1つも検出されない → `StageSkip("no_face", …)`。
- `subject_hint` がある: 時刻 `t` に最も近いフレームで、点 (x, y) を含む顔（複数あれば中心が最も近い顔）を対象者とする。そのフレームに該当の顔が無ければ、前後 1 秒の範囲で探す。見つからなければ `StageSkip("subject_ambiguous", …)`。
- `subject_hint` が無い: 動画を通して同時に映る顔が常に1つ以下なら、その顔が対象者。2つ以上のフレームが全体の 5% を超えるなら `StageSkip("subject_ambiguous", "対象者を画面上で指定してください")`。
- 追跡は最後の顔枠との IoU が 0.3 以上の候補が一つある場合に続ける。顔枠が重なる、候補が競合する、または 1 秒を超えて見失う場合はそこで打ち切る。指定時点の顔枠が重なっている場合は対象者を確定しない。
- **対象者以外の顔の点・表情係数は、どのファイルにも保存しない。** 代表フレームは対象者の顔の枠（1.6 倍に広げる）で切り出し、切り出しの中に他の顔の枠が入る場合はその領域をぼかす。

### 頭の向きと左右
- 変換行列の回転部分から yaw・pitch・roll（度）を求め、**契約 §5 の符号**（画面の右を向くと yaw 正、上を向くと pitch 正、時計回りに傾くと roll 正）に合わせる。
- 表情係数と肩の「左・右」を、**対象者自身から見た左右**に正規化する（契約 §5）。MediaPipe の返す向きは、下の検証で確かめてから決める。思い込みで決めない。

### 代表フレーム
品質が使える区間から、時刻が均等になるよう最大 8 枚。正面に近い（|yaw| と |pitch| が小さい）ものを優先。`keyframes/keyframes.json` に `{ file, t, box }` の配列。

## 落とし穴
- **VIDEO モードの時刻は、単調に増える整数のミリ秒**を渡す。同じ値や逆行で例外になる（可変フレームレートの動画で、丸めた結果が前と同じになる場合は +1 する）。顔と肩で別々の推論器を使い、それぞれに渡す。
- **音声の先頭合わせ**: 動画によっては音声と映像の開始時刻が違う。`ffmpeg -i <入力> -vn -ac 1 -ar 16000 -c:a pcm_s16le -af "aresample=async=1:first_pts=0"` を基本にし、`read_meta` の映像の開始時刻との差があれば `-ss` または無音の付加で揃える。音声の長さと映像の長さの差が 0.1 秒以内になることを試験で確かめる。
- `iter_frames` は回転を適用した画像を返す。`meta.json` の幅と高さも回転後。MediaPipe に渡す画像は `mp.Image(image_format=mp.ImageFormat.SRGB, data=<連続した uint8 配列>)`。
- 表情係数の並びは MediaPipe が返す順（先頭は `_neutral`）。名前を自分で並べ替えない。`blendshape_names` に実際の順を保存する。
- 未検出のフレームは NaN。0 で埋めない。
- 10 分・60fps の動画は 36,000 フレーム。全フレームを Python のリストに溜めず、あらかじめ確保した配列に書き込む。画像は保持しない。
- 推論全体を `heavy_lock()` で囲む。

## 受け入れ条件
`bun scripts/wp-check.ts P1` が成功し、次の試験がある。

軽い試験（モデルを使わない。推論器は偽物に差し替える）:
1. 対象者の選択: ヒントあり・なし、複数の顔、見失いと復帰、曖昧な場合のスキップ。
2. 頭の向き: 既知の回転行列（yaw だけ +20 度、pitch だけ +15 度、roll だけ +10 度）から、契約の符号で値が出る。
3. 品質判定: 5つの理由それぞれの境界値。
4. 書き出し: `facetrack.npz` の各配列の形と型が契約どおり。`meta.json` と `quality.json` が共有の JSON Schema（`shared/generated/`）を通る。未検出のフレームが NaN。
5. 対象者以外の顔の情報がどの出力にも含まれない（2人の偽の検出を流し、もう1人の値が出力に無いことを確認）。
6. `fixtures/video/testsrc-2s.mp4`（顔なし）で `skipped`（`no_face`）。`meta.json` は残し、分離音声は作らない。

重い試験（`--heavy`、`data/samples/self.mp4` が必要。無ければ未実施と報告）:
7. 対象者の検出率（`subjectPresentRatio`）が 0.9 以上。
8. **台本の順序の検証**: 台本の 2〜8 に対応して、次の順に変化が現れる。
   - yaw が −15 度以下（自分の右を向く = 画面の左を向く）→ +15 度以上
   - pitch が +10 度以上（上）→ −10 度以下（下）
   - roll の絶対値が 8 度以上（符号は、契約の定義「時計回りが正」と、自分の右肩へ傾けた映像での見え方から導き、理由を報告に書く）
   - `eyeBlinkRight` だけが 0.5 を超える区間（`eyeBlinkLeft` は 0.3 未満）→ その後、`eyeBlinkLeft` だけが超える区間
9. `audio.wav` の長さと動画の長さの差が 0.1 秒以内。
10. `debug/track_overlay.jpg` を自分で開いて、点が顔に重なっていることを確認する（報告に結果を書く）。
