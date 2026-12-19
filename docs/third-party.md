# 第三者のソフトウェア・モデル・データ

face-detector 本体には [MIT License](../LICENSE) が適用されます。以下に、同梱している素材の出典と利用条件、インストール時や実行時に取得するソフトウェア・モデルの参照先を示します。

## ソースリポジトリに同梱するもの

| 対象 | 取り込んだ範囲と表示 |
| --- | --- |
| hono-standard `sqlite-v1.7.0` | API、Web UI、認証、SQLite、検証の土台。MIT。Copyright (c) 2026 y.noguchi。元の著作権表示・許諾文は [LICENSE](../LICENSE) と同一です。[元のソース](https://github.com/ugnoguchigxp/hono-standard/tree/sqlite-v1.7.0) |
| MediaPipe canonical face model | The MediaPipe Authors。Apache-2.0。[`canonical_face_model.obj`](../workers/common/src/fd_common/data/canonical_face_model.obj) は元のファイルと同一です。合成テストデータでは、これに虹彩の点を足して投影した顔の座標を使います。[元のファイル](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/modules/face_geometry/data/canonical_face_model.obj)・[ライセンス本文](../workers/common/src/fd_common/data/LICENSE-MediaPipe.txt) |
| Auto-AVSR / ESPnet | 読唇のモデル定義・探索コードと、トークン番号に対応する語彙の一覧を Auto-AVSR から同梱しています。コードは Apache-2.0。Copyright 2023 Imperial College London (Pingchuan Ma)。ESPnet に由来するファイルには個別の著作権表示を保持しています。[取り込み元とファイル一覧](../workers/stages/lipsync/vendor/README.md)・[同梱ライセンス本文](../workers/stages/lipsync/vendor/auto_avsr/LICENSE)・[ESPnet のライセンス](https://github.com/espnet/espnet/blob/master/LICENSE) |
| Monk Skin Tone Scale | Dr. Ellis Monk が作成し、Google LLC が [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) で提供しています。公開されている 10 色の sRGB 値を変更せず [外見解析のコード](../workers/stages/appearance/src/fd_appearance/color.py) に収録し、色差の計算に使用します。[元の色見本](https://skintone.google/get-started) |

[`fixtures/audio/`](../fixtures/audio) と合成ジョブの `audio.wav` は、Kokoro-82M v1.0（hexgrad、Apache-2.0）の `af_bella` と `jf_alpha` で生成し、16 kHz のモノラルに変換した音声です。Kokoro の学習データについては、配布元が Koniwa `tnc`（CC BY 3.0）と SIWIS（CC BY 4.0）のクレジットを掲載しています。[Kokoro モデルカードと学習データの表示](https://huggingface.co/hexgrad/Kokoro-82M)。リポジトリには音声合成のコードやモデルを含めません。音声を差し替えるときは、各自が用意した音声を `bun run fixtures:build -- --speech-en <wav> --speech-ja <wav>` で取り込み、この記載をその音声の出典に改めてください。

## 実行時に使う学習済みモデル

推論用の重みは、初回利用時などに配布元から取得します。Silero VAD の ONNX ファイルは `pysilero-vad` のインストールに含まれます。同梱している Auto-AVSR の語彙ファイルと、取得するモデルの重みは別のファイルです。

| 段階・モデル | 利用条件と配布元 |
| --- | --- |
| `prepare`・MediaPipe Face Landmarker、Pose Landmarker Lite（各 float16 v1） | Apache-2.0。Google の配布するモデルファイルを使います。[Face Landmarker モデルカード](https://huggingface.co/litert-community/MediaPipe-FaceLandmarker)・[Pose Landmarker Lite モデルカード](https://huggingface.co/litert-community/MediaPipe-PoseLandmarker-Lite) |
| `appearance`・MediaPipe Selfie Multiclass Segmenter（256 × 256） | Apache-2.0。Google の配布するモデルファイルを使います。[Selfie Multiclass モデルカード](https://huggingface.co/litert-community/MediaPipe-ImageSegmenter-Selfie-Multiclass) |
| `speech`・Silero VAD v5 | Silero Team、MIT。`pysilero-vad` に含まれる ONNX 版を使います。[Silero VAD](https://github.com/snakers4/silero-vad)・[pysilero-vad](https://pypi.org/project/pysilero-vad/) |
| `expression`・HSEmotion `enet_b0_8_va_mtl.onnx` | Andrey V. Savchenko。**Apache-2.0 の表示はライブラリのコードについて確認済みです。この重みの再配布・商用利用を明示する条件は確認できていません。** 学習に AffectNet が使われています。[ライブラリのライセンス](https://github.com/av-savchenko/hsemotion-onnx#license)・[重みの配布元](https://github.com/HSE-asavchenko/face-emotion-recognition/blob/main/models/affectnet_emotions/onnx/enet_b0_8_va_mtl.onnx) |
| `voice`・emotion2vec+ base | emotion2vec チーム（Ziyang Ma et al.）。モデルカードは `model-license` を案内しています。FunASR Model Open Source License v1.1 は出典・作者情報・モデル名の表示を求め、参考・学習目的との記載があります。**商用利用の可否は配布元への確認が必要です。** [モデルカード](https://huggingface.co/emotion2vec/emotion2vec_plus_base)・[FunASR モデルライセンス](https://github.com/modelscope/FunASR/blob/main/MODEL_LICENSE) |
| `lipsync`・Auto-AVSR `vsr_trlrs2lrs3vox2avsp_base.pth` | Pingchuan Ma et al.。配布元は、重みに学習データ由来の条件があり得ると記載しています。LRS2、LRS3、VoxCeleb2、AVSpeech を使った視覚専用モデルです。**研究・非商用を想定し、重みの再配布や商用利用には条件の確認が必要です。** [モデル配布元の利用条件](https://github.com/mpc001/auto_avsr/blob/182b62837773ab01052d4ac21ef1d2203ea7d267/README.md#license)・[同梱内容と対象の重み](../workers/stages/lipsync/vendor/README.md#重みリポジトリには入れない) |
| `ethnicity`・FairFace race7 ConvNeXt-Nano | wesjos、CC BY 4.0。学習データの FairFace は Kimmo Kärkkäinen と Jungseock Joo によるもので、配布元のデータセット表示も CC BY 4.0 です。個別の画像には元のライセンスがあります。[使用するモデルの版](https://huggingface.co/wesjos/fairface-arrowhead-cnano-race7-224/tree/62db43b86c4dc97ea8fd6712645e621b0f779812)・[FairFace データセット](https://huggingface.co/datasets/HuggingFaceM4/FairFace) |

`vitals` と `faceparts` は、前処理の顔・姿勢の特徴点と動画から計算します。この 2 段階で別の学習済みモデルは読み込みません。

## 依存パッケージと配布物

- JavaScript / TypeScript の依存と固定バージョンは [package.json](../package.json) と [bun.lock](../bun.lock)、Python の依存は [共通ライブラリ](../workers/common) と [各解析段階](../workers/stages) の `pyproject.toml`・`uv.lock` に記載しています。
- Web と API の主要依存では、Bun、Hono、React、Vite、Tailwind CSS、TanStack の各パッケージ、React Hook Form、Zod、jose は MIT、Drizzle ORM は Apache-2.0 です。Lucide は ISC と、元の Feather アイコンに対する MIT の表示を含みます。SQLite の配布用コードはパブリックドメインです。[Bun のライセンス](https://github.com/oven-sh/bun/blob/main/LICENSE.md)・[Lucide の著作権表示](https://github.com/lucide-icons/lucide/blob/main/LICENSE)・[SQLite の著作権情報](https://www.sqlite.org/copyright.html)
- PyAV のコードは BSD-3-Clause です。FFmpeg はビルド構成により LGPL-2.1-or-later または GPL などが適用されます。OpenCV の PyPI wheel にも第三者のバイナリが含まれるため、動画処理ライブラリを再配布するときは、採用した実ファイルのライセンスを確認してください。[PyAV](https://github.com/PyAV-Org/PyAV/blob/main/LICENSE.txt)・[FFmpeg](https://ffmpeg.org/legal.html)・[OpenCV wheel のライセンス](https://github.com/opencv/opencv-python/blob/4.x/LICENSE-3RD-PARTY.txt)
- ビルド済み Web アプリ、コンテナ、Python 環境などを配布する場合は、その成果物に実際に入る依存関係の著作権表示、ライセンス本文、該当する NOTICE を添付し、適用される条件に従ってください。このページの対象はソースリポジトリです。
