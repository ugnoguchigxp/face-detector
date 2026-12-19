# face-detector

face-detector は、本人が了承した動画を手元の PC で解析する Web アプリです。動画をアップロードするかブラウザーで録画し、心拍や呼吸の変化、表情や発話の時系列、顔パーツの寸法などを確認できます。顔パーツの計測結果と参照画像は、別のツールで 3D モデルを作るときの資料として書き出せます。

## 用途と結果の読み方

| 用途 | 確認できること |
| --- | --- |
| 動画から健康指標を観察する | 顔の色の微小な変化から心拍を、肩などの動きから呼吸を推定します。瞬目、閉眼の割合、実験的な心拍変動も確認できます。照明や被写体の動きの影響を受けるため、医療上の診断には使えません。 |
| 外見と表情を記録する | 瞳・髪・肌の色、目の下と頬の色の差や血色の目安、顔の筋肉の動き、モデルが分類した表情を確認できます。表情や声の分類は、本人の内面を判定するためのものではありません。 |
| 発話を振り返る | 文字起こし、声の高さや強さ、モデルによる声の分類、口の動きと音声のずれを確認できます。映像だけから発話を推定する読唇は英語のみの実験機能で、信頼度の低い候補は表示しません。 |
| 3D モデリングの資料を作る | 目・眉・鼻・口・あご・輪郭の概算寸法、特徴点の座標、参照画像を確認できます。虹彩の直径を 11.7 mm と仮定した寸法で、特に奥行きは誤差が大きくなります。`spec.json`、`modeling-brief.md`、参照画像を別のモデリングツールに渡せます。 |
| 解析結果をまとめる | 取得できた値から規則に基づく所見を作ります。条件がそろえば、画像や解析結果を入力にした説明文もローカルで生成します。 |
| 人種分類モデルの出力を研究する | 既定では無効です。「外見」と個別の「人種の推定」の両方に本人が同意した場合に、FairFace の 7 分類のスコアを表示します。分類には偏りがあり、本人の出自や自認を示しません。監視、本人確認、採用、与信など人に関する判断には使わないでください。 |

撮影条件や入力品質によって推定できる範囲は変わります。結果には利用できる信頼度や注意事項を添え、推定できない項目には理由を表示します。

## セットアップ

一通りの解析をローカルで動かすには、Apple Silicon 搭載の Mac、Bun 1.4.5、uv、`ffmpeg` と `ffprobe` が必要です。文字起こしと説明文の生成には、各自が用意したモデルを同じ PC で動かす OpenAI 互換の API も必要です（[解析段階とモデル](#解析段階とモデル)）。解析用の Python 3.12 は uv が管理します。開発時のテストには [.node-version](.node-version) に記載の Node.js を使います。初回は依存パッケージとモデルの取得にインターネット接続が必要です。モデルのキャッシュには数 GB の空き容量を見込んでください。

ソースを取得し、リポジトリのルートで実行します。

```sh
bun install --frozen-lockfile
bun run bootstrap
bun run auth:create-admin -- --email admin@example.com --name "Local Admin"
```

`bootstrap` は `.env` と SQLite データベースを用意します。管理者作成時は対話でパスワードを入力します。

```sh
# ターミナル 1
bun run dev

# ターミナル 2
bun run worker
```

ブラウザーで [http://localhost:5173](http://localhost:5173) を開き、作成したアカウントでログインします。設定項目は [Hono Standard の環境変数](docs/hono-standard.md#環境変数) と [解析パイプラインの契約](docs/work-orders/01-contracts.md) を参照してください。

## 動画を解析する

1. 本人だけが映る動画を使います。「動画」から MP4・MOV・WebM をアップロードするか、ブラウザーで録画します。アップロード上限は既定で 10 分、500 MiB です。
2. 動画の詳細で本人の同意を記録し、許可された解析項目を選びます。書面で同意を得た場合は、証拠のファイルを添付します。
3. 音声を解析するときは、動画に解析対象者以外の声が入っていないことを確認します。「解析を開始」を押すと、ランナーが動画を前処理し、同意項目に応じた解析を実行します。初めて使うモデルの取得には時間がかかることがあります。
4. 結果の概要、発話、顔パーツの各画面で、動画と照らし合わせながら値や時系列を確認します。顔パーツの画面から、計測結果と参照画像を書き出せます。

顔パーツの書き出しを使って 3D モデルを作る手順は、`modeling-brief.md` に記載しています。[モデリング用の別プロジェクト web-blender](https://github.com/ugnoguchigxp/web-blender)

推論はローカルで行い、動画、音声、同意記録、解析結果を外部の解析 API へ送信しません。既定では `data/videos/<videoId>/` に動画や解析ファイルを、`data/sqlite.db` に同意やジョブの記録を保存します。元の動画には音声も含まれます。発話を選択した場合に限り、対象者の顔と口の動きが確認できた区間の音声を別に保存します。複数の顔を検出した動画から音声を分離しません。話者を自動的に識別できないため、画面外の声にもご注意ください。

同意の撤回や動画の削除により、アプリ内の動画、同意記録と証拠、解析結果を削除します。動画と所有者の ID、消去理由、同意文の版、同意項目、同意日時、消去日時が消去履歴に残ります。書き出したファイル、外部で作成した 3D モデル、バックアップは保存先で管理してください。

## 技術スタック

| 領域 | 技術と役割 |
| --- | --- |
| Web UI | TypeScript、React、Vite、Tailwind CSS。TanStack Router が画面遷移、TanStack Query が API データ、TanStack Table が表を扱います。React Hook Form は入力フォーム、Lucide はアイコンに使います。 |
| API・認証・保存 | Bun 上で Hono が API を提供します。jose と HttpOnly Cookie でログイン状態を扱い、Drizzle ORM と SQLite でアカウント、動画のメタデータ、同意、ジョブの状態を管理します。Zod の共有スキーマから Python 向けの JSON Schema を生成します。 |
| 動画・信号処理 | FFmpeg / ffprobe と PyAV でメディアを読み取り、OpenCV・Pillow で画像を加工します。NumPy、SciPy、scikit-image、scikit-learn、librosa で時系列、色、幾何、音声を処理します。 |
| 推論 | Bun のランナーが、uv で分離した Python 3.12 の解析段階を起動します。MediaPipe Tasks、ONNX Runtime、PyTorch / torchaudio、timm、FunASR を使います。文字起こしと説明文の生成は、同じ PC で動かす OpenAI 互換のモデル API を呼び出します。読唇には SentencePiece 形式の語彙を使います。 |
| 開発・検証 | Biome、TypeScript、Vitest、Testing Library、Playwright、Ruff、pytest。GitHub Actions で検証を実行します。付属の Docker 構成は Hono API と Web UI の土台用です。 |

土台は **hono-standard** の `sqlite-v1.7.0` です。構成と運用は [Hono Standard](docs/hono-standard.md)、[運用手順](docs/operations.md)、[リポジトリの構成](LLM_CONTEXT.md#project-map) を参照してください。

## 解析段階とモデル

| 段階 | モデル・手法 | 用途 |
| --- | --- | --- |
| `prepare` | MediaPipe Face Landmarker、Pose Landmarker Lite（ともに float16 v1） | 解析対象の顔の追跡、顔・姿勢の特徴点の抽出、音声の分離、入力品質の確認 |
| `speech` | Silero VAD v5、利用者が用意する文字起こしモデル（モデル API 経由） | 発話区間の検出、文字起こし、言語の推定 |
| `vitals` | rPPG の POS・CHROM、肩の動きの信号処理、目の開きの比率（EAR） | 心拍・呼吸・瞬目などの推定 |
| `appearance` | MediaPipe Selfie Multiclass Segmenter（256 × 256）、Lab 色空間、ITA°、Monk Skin Tone Scale | 髪の領域の抽出と色、くま、血色の推定 |
| `ethnicity` | FairFace race7 ConvNeXt-Nano（`wesjos/fairface-arrowhead-cnano-race7-224`） | 個別同意がある場合の 7 分類のスコア |
| `expression` | HSEmotion `enet_b0_8_va_mtl`（ONNX）、顔の特徴点と動きの係数 | 表情の分類、モデルが推定する快・不快と活性度、顔の動きの目安 |
| `voice` | librosa による音響分析、emotion2vec+ base | 声の高さ・強さと声の調子の分類。「音声・発話・読唇」と「表情と状態」の両方への同意が必要 |
| `lipsync` | 口の開きと音量変化の相互相関、Auto-AVSR の視覚専用モデル | 口の動きと音声の同期の確認、英語の読唇 |
| `faceparts` | 前処理で得た顔の特徴点、虹彩の直径を基準にした幾何計算 | 顔パーツの概算寸法、特徴点、参照画像の書き出し |
| `report` | 所見の規則、利用者が用意する画像・言語モデル（モデル API 経由） | 根拠付きの所見、画像や取得済みの結果をもとにした説明文 |

推論用の重みは初回利用時などに取得し、通常は `data/models/<段階>/` に保存します。

文字起こしと説明文の生成に使うモデルは同梱せず、自動でダウンロードもしません。各自がモデルを用意し、同じ PC の上で OpenAI 互換の API（`/v1/audio/transcriptions` と `/v1/chat/completions`）として動かしてください。ワーカーを起動する環境で次の変数を指定します。動画・音声・画像を PC の外へ出さないため、API の宛先は localhost（`127.0.0.1`、`localhost`、`::1`）だけを受け付けます。

| 変数 | 内容 |
| --- | --- |
| `FD_MODEL_API_URL` | API の基点。例 `http://127.0.0.1:8080/v1` |
| `FD_ASR_MODEL` | 文字起こしに使うモデル名。単語の時刻付きの `verbose_json` を返せること |
| `FD_VLM_MODEL` | 説明文に使う画像・言語モデル名。画像入力に対応していること |
| `FD_MODEL_API_KEY` | 任意。API が求める場合のキー |
| `FD_MODEL_API_TIMEOUT` | 任意。1 回の要求の待ち時間（秒）。既定 300 |

API がない、または設定がない場合、発話の段階は `model_unavailable` で終わります。所見は規則に基づくものだけを作成します。入手先、ライセンス、再配布や商用利用の確認事項は [第三者のソフトウェア・モデル・データ](docs/third-party.md) に記載しています。

## 参考文献と出典

| 本プロジェクトでの参照箇所 | 論文・資料 |
| --- | --- |
| 脈波の推定。肌の色の時間変化を使う POS と CHROM | Wang et al. (2017), [Algorithmic Principles of Remote PPG](https://doi.org/10.1109/TBME.2016.2609282)。de Haan & Jeanne (2013), [Robust Pulse Rate From Chrominance-Based rPPG](https://doi.org/10.1109/TBME.2013.2266196)。手法比較の調査には Liu et al. (2023), [rPPG-Toolbox](https://arxiv.org/abs/2210.00716) も参照。 |
| 瞬目。目の開きを表す EAR | Soukupová & Čech (2016), [Real-Time Eye Blink Detection Using Facial Landmarks](https://vision.fe.uni-lj.si/cvww2016/proceedings/papers/05.pdf)。 |
| 顔・姿勢の特徴点。MediaPipe のモデルと顔の標準形状 | Kartynnik et al. (2019), [Real-time Facial Surface Geometry from Monocular Video on Mobile GPUs](https://arxiv.org/abs/1907.06724)。Bazarevsky et al. (2020), [BlazePose](https://arxiv.org/abs/2006.10204)。 |
| 肌の色の指標と見本 | Chardon, Crétois & Hourseau (1991), [Skin colour typology and suntanning pathways](https://doi.org/10.1111/j.1467-2494.1991.tb00561.x)。Dr. Ellis Monk / Google LLC, [Monk Skin Tone Scale](https://skintone.google/get-started)。 |
| 表情モデルと学習データ | Savchenko (2022), [Frame-level Prediction of Facial Expressions, Valence, Arousal and Action Units for Mobile Devices](https://arxiv.org/abs/2203.13436)。Mollahosseini et al., [AffectNet](https://arxiv.org/abs/1708.03985)。 |
| 文字起こしと声の調子 | Radford et al., [Whisper](https://arxiv.org/abs/2212.04356)。[Silero VAD](https://github.com/snakers4/silero-vad)。Ziyang Ma et al., [emotion2vec](https://arxiv.org/abs/2312.15185)。 |
| 口の動きと音声の同期に関する設計調査、視覚のみの読唇モデル | Chung & Zisserman (2016), [Out of Time: Automated Lip Sync in the Wild](https://www.robots.ox.ac.uk/~vgg/publications/2016/Chung16a/)。Pingchuan Ma et al. (2023), [Auto-AVSR](https://arxiv.org/abs/2303.14307)。 |
| 人種分類モデルの学習データと分類の背景 | Kärkkäinen & Joo (2021), [FairFace](https://openaccess.thecvf.com/content/WACV2021/html/Karkkainen_FairFace_Face_Attribute_Dataset_for_Balanced_Race_Gender_and_Age_WACV_2021_paper.html)。 |

方式の比較や 3D モデリングの調査を含む文献一覧は [設計構想の参考文献](docs/design-plan.md#6-参考文献) にあります。

## 開発と貢献

| コマンド | 内容 |
| --- | --- |
| `bun run verify` | 型、lint、整形、テストとカバレッジ、ビルド |
| `bun run verify:python` | Python 共通ライブラリと解析段階の検証 |
| `bun run smoke:pipeline` | 顔なしで前処理が終了し、後続の 8 段階がスキップされることを確認 |
| `bun run smoke:pipeline --synthetic` | 合成の前処理データを使い、9 段階の状態、心拍、呼吸、瞬目、音声の認識結果とずれ、瞳孔間距離、所見を照合 |
| `bun run smoke:pipeline --reject-vitals` | 成果物の欠落で拒否された健康指標が、所見、根拠、要約に残らないことを確認 |
| `bun scripts/evaluate-samples.ts data/samples/evaluation.json` | [撮影条件ごとの精度評価](docs/verification/analysis.md)で平均絶対誤差と欠測率を集計 |
| `bun run gen:schemas` | 共有 Zod スキーマから Python 用の JSON Schema を生成 |
| `bun run fixtures:build` | 合成のテストデータを再生成。発話の音声を差し替えるときは `-- --speech-en <wav> --speech-ja <wav>` で各自が用意した音声を渡す |
| `bun run db:generate` / `bun run db:migrate` | DB マイグレーションの生成と適用 |

変更の進め方は [CONTRIBUTING.md](CONTRIBUTING.md)、脆弱性の報告方法は [SECURITY.md](SECURITY.md) を参照してください。

## ライセンス

face-detector 本体は [MIT License](LICENSE) で公開します。hono-standard 由来のコードの MIT 表示も同ファイルに含まれます。第三者のコード、アセット、取得するモデルにはそれぞれの利用条件が適用されます。同梱物の著作権表示とモデルごとの条件は [第三者のソフトウェア・モデル・データ](docs/third-party.md) を参照してください。
