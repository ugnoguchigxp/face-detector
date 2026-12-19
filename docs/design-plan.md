# face-detector 設計構想

人物の動画から (A) 健康指標、(B) 外見・表情・状態、(C) 発話内容（音声＋読唇）を推定し、(D) **顔パーツの詳細分析**（寸法・特徴点・色）までを行う。操作は WebUI だけで完結させる。土台には `../hono-standard`（Bun + Hono + React/Vite + Drizzle/SQLite）を使う。解析は、映っている本人が了承した動画だけを対象にする。

**責務の境界**　このプロジェクトが担当するのは顔パーツの詳細分析まで。3D モデルの作成と表示は、分析結果を入力にして `../web-blender`（Forma Studio）の CLI で行う。

**実装上の確定事項**　分業区分・契約・作業ごとの指示書は `docs/work-orders/` にあり、この文書と食い違う場合はそちらが優先する（この文書の §1〜§2 にある「ブラウザ側での推論」「Python から内部 API を直接呼ぶ」などの記述は初期案で、確定版では「解析はすべてサーバー側の段階で行う」「ランナー（Bun）が段階を順に起動する」に変わっている）。

---

## 0. 前提：本人の了承を得た動画だけを解析する

解析対象は、**映っている本人が了承した動画に限る**。これを画面上の注意書きではなく、仕組みとして守る。

| 仕組み | 内容 |
| --- | --- |
| 同意の記録 | `consents` に、誰が・いつ・どの文面（版番号）に・どの項目について同意したかを残す。同意の取り方（本人が操作 / 書面 / 動画冒頭での口頭同意）と証拠ファイルも記録する。 |
| 項目ごとの同意 | ①健康指標 ②外見の属性 ③人種の推定 ④音声・発話・読唇 ⑤3D モデル化 ⑥外部 API への送信、を別々に選べるようにする。同意のない項目は解析段階ごと実行しない。 |
| サーバー側での強制 | `api/modules/analysis` のジョブ作成時に同意を検査する。UI を通らない API 呼び出しでも、同意のない解析は始まらない。 |
| 対象者の限定 | 本人だけが映る動画を使う。保存画像では顔枠の外を消す。顔が交差したときや長い中断後は位置だけで追跡を再開しない。発話の解析前には本人以外の声がないことを確認する。 |
| 撤回と削除 | 動画、同意と証拠、解析結果をアプリ内から削除する。消去履歴は残る。書き出し済みのファイル、外部の 3D モデル、バックアップは削除できない。 |
| ログイン | 顔・声・健康の情報を扱うので、hono-standard の認証あり版を使い、データを所有者ごとに分ける。 |

### 同意があっても残る注意点

| 項目 | 方針 |
| --- | --- |
| 人種の推定 | 日本の個人情報保護法では「要配慮個人情報」にあたり、本人の同意があれば取得できる（法20条2項）。**独立した同意項目にして、既定ではオフ**にする。FairFace 系の分類器で「見た目からの推定」として確率付きで出し、本人の自己申告欄を並べる。精度には偏りがあることを明示する。なお EU では、同意があっても生体データからの人種推定は禁止されている（AI 規制法 第5条1項(g)）ので、EU の利用者に提供する場合はこの項目を外す。 |
| 心理状態 | 表情から内面を確実には読めない（Barrett et al., 2019）。「観察された表情（AU）・声の調子・発話内容」を根拠として示し、信頼度を添える。 |
| 健康指標 | 「ウェルネス参考値」として扱い、診断しない（診断をうたうと医療機器の規制対象になりうる）。SpO2・血圧は RGB カメラでは精度が足りないため出さない。 |

---

## 1. 全体アーキテクチャ

「WebUI で完結」を、**ユーザー操作はブラウザだけ**という意味で設計する。推論はブラウザとサーバーの両方で分担する。

```
┌──────────────────────── Browser (React / Vite) ────────────────────────┐
│ 動画アップロード / カメラ収録                                           │
│ ・MediaPipe Face Landmarker (478点 + 52 blendshapes + 頭部姿勢)   ← WASM/WebGPU │
│ ・rPPG(POS/CHROM)・瞬目・呼吸(簡易) をリアルタイムプレビュー         │
│ ・transformers.js Whisper (任意, WebGPU) で即時字幕                  │
│ ・three.js で 3D ビューア (web-blender 方式の GLB + 対応表)          │
└───────────────┬──────────────────────────────────────▲────────────────┘
                │ upload / REST(hc<AppType>)            │ SSE (進捗・結果)
┌───────────────▼──────────────────────────────────────┴────────────────┐
│ Hono on Bun (hono-standard)                                            │
│  api/routes/videos|analyses|assets.route.ts                            │
│  api/modules/analysis/  ジョブ状態遷移・結果統合・レポート            │
│  SQLite (Drizzle, single writer)  ← DB に書き込むのは Hono だけ       │
│  data/uploads, data/artifacts (動画・音声・時系列・glb/ply)          │
└───────────────┬──────────────────────────────────────▲────────────────┘
                │ GET /internal/jobs/next (取得・処理中ロック) │ POST /internal/jobs/:id/result
┌───────────────▼──────────────────────────────────────┴────────────────┐
│ Python Inference Worker (uv, PyTorch / MPS or CUDA, MLX on Mac)        │
│  ffmpeg 前処理 → face track → rPPG(深層) → ASR/話者分離 → VSR          │
│  → 表情AU/SER → VLM → 顔パーツの計測                                    │
└────────────────────────────────────────────────────────────────────────┘
```

### 設計上のポイント
- **SQLite の書き込みは1接続だけ**という hono-standard の前提を守る。Python worker は DB に直接触らず、Hono の内部 API（専用トークンで保護）経由で結果を書き戻す。こうすれば複数プロセスの構成にしても DB の前提が崩れない。
- **契約は Zod から生成する。** `shared/schemas/analysis.schema.ts` を正本とし、`z.toJSONSchema()`（Zod v4）で JSON Schema を出力する。Python 側はそこから pydantic モデルを作って検証する。
- **進捗は SSE で配信する**（Hono の `streamSSE`）。前処理・各モジュール・3D の段階ごとに通知する。
- **すべての指標を共通形式で返す。** `{ value, unit, confidence, quality: {...}, method, modelVersion, window: [t0, t1] }` の形にし、品質が悪いときは値を出さない。
- **Mac（Apple Silicon）で動く構成にする。** ASR と VLM は利用者が同じ PC で動かす OpenAI 互換のモデル API を呼ぶ（モデルは一か所に集める）。PyTorch は MPS を使う。3DGS の学習だけは CUDA マシンかクラウド GPU を前提にする。

### ディレクトリ案（hono-standard の配置ルールに合わせる）
```
api/routes/        videos.route.ts, analyses.route.ts, assets.route.ts, internal-jobs.route.ts
api/modules/
  media/           アップロード検証・ffprobe・保存
  analysis/        ジョブ状態遷移(queued→preprocessing→running→done/failed)・結果統合
  report/          VLM/LLM による所見文生成（数値を根拠に与える）
shared/schemas/    video.schema.ts, analysis.schema.ts (指標ごとの Zod)
web/src/domains/
  capture/         カメラ収録・品質ガイド(明るさ/顔サイズ/動き)
  vitals/          rPPG 波形・HR/RR グラフ
  appearance/      目・髪・肌色パレット
  speech/          字幕タイムライン・ASR と VSR の比較表示
  avatar3d/        three.js ビューア（web-blender の animation/ を取り込む）
  consent/         同意の取得・確認・撤回
web/src/views/     analysis-view.tsx, report-view.tsx, avatar-view.tsx
workers/inference/ Python (uv)。stages/*.py をパイプラインとして実行
```

### DB（Drizzle / SQLite）
- `videos`（所有者、パス、長さ、fps、解像度、sha256、同意 ID）
- `consents`（対象者、同意した項目、文面の版、取得方法、証拠ファイル、撤回日時）
- `analysis_jobs`（状態、段階、進捗、エラー、worker のロック期限）
- `analysis_results`（job、モジュール、スキーマ版、JSON の値、信頼度）
- `artifacts`（種類：timeseries / transcript / glb / ply / thumbnail、パス、サイズ）

時系列データ（rPPG 波形、blendshape 列）は量が多いので、ファイル（Parquet、JSON.gz、Float32 バイナリ）に保存し、DB にはその参照だけを置く。

---

## 2. 解析パイプライン

### 2.1 前処理（すべての解析で共通）
1. ffprobe/ffmpeg で、**音声は 16kHz mono wav**、**映像は元の fps のまま**分離する。rPPG は圧縮に弱いので、再エンコードは極力しない。
2. 顔の検出と追跡：MediaPipe Face Landmarker（478点、虹彩、52 blendshapes、4x4 頭部姿勢）を使う。複数人いる場合は SCRFD/InsightFace の追跡で ID を割り当てる。
3. 品質ゲートで区間ごとに「解析に使える／使えない」を判定し、UI で理由を示す。見る項目は、顔のサイズ（両目間の距離が 60px 以上）、明るさと白飛び、頭部の動きの速さ、fps が 24 以上か、ビットレート。

### 2.2 (A) 健康指標

| 指標 | 手法 | 実装場所 | 注意 |
| --- | --- | --- | --- |
| **心拍数 (HR)** | 頬・額の ROI の RGB 平均 → **POS**（Wang 2017）/ **CHROM**（de Haan 2013）→ 帯域通過 0.7–3.5Hz → FFT のピーク。サーバー側では深層モデル（EfficientPhys、PhysFormer、RhythmFormer/PhysMamba 系）とアンサンブルする。 | ブラウザ（POS）+ worker（深層） | 実装と評価には **rPPG-Toolbox** を使う。窓は 10–30 秒。動き・照明・肌色によって SNR が下がる。 |
| **心拍変動 (HRV)** | rPPG 波形のピーク間隔から RMSSD/SDNN を出す | worker | 精度が低いので実験的な扱いにする。 |
| **呼吸数 (RR)** | ① 肩・胸の Farneback オプティカルフロー（上下運動）② rPPG の基線・振幅・周波数の変調（RIIV/RIAV/RIFV）③ BigSmall（HR と RR を同時推定するマルチタスクモデル）。0.1–0.5Hz 帯の結果を融合する。 | worker | 胸が映っていると精度が大きく上がる。収録ガイドで上半身を入れるよう案内する。 |
| **瞬目・眠気** | EAR（Soukupová & Čech 2016）または blendshape の eyeBlink から瞬目回数と PERCLOS を出す | ブラウザ | |
| **くま** | 目の下 ROI と頬 ROI の CIELAB 差（ΔL*、Δa*、Δb*）。色素型（茶）と血管型（青紫）を b* と a* で分ける。 | worker | **色の校正が必須。** グレーカードやカラーチャートを写し込むか、白目・歯で白点を推定する。 |
| **血色・顔色** | 頬・唇の a*（赤み）、ITA°。肌色を**ヘモグロビンとメラニンに分離**する（Tsumura et al., 2003：濃度空間での独立成分分析）。 | worker | 照明の色温度に強く依存する。同じ人の時系列で相対比較するのが現実的。 |
| 疲労・ストレス（参考） | HR、HRV、瞬目、表情、声の調子を組み合わせた**説明付きスコア** | report | 診断と誤解させる表現にしない。 |

**精度の検証**：Polar H10（胸ベルト）やパルスオキシメータを同時に記録し、MAE、RMSE、Bland-Altman で評価する。公開データセットは UBFC-rPPG、PURE、**MMPD**（スマホで収録、肌色が多様）、UBFC-Phys を使う。結果は Monk スケール別にも集計し、肌色による偏りを確認する。

### 2.3 (B) 外見・表情・状態

| 項目 | 手法 |
| --- | --- |
| **目の色** | MediaPipe の虹彩ランドマーク（468–477）で虹彩の円を取り、瞳孔・反射・まぶたを除いた画素を Lab で k-means にかけ、色カテゴリと代表色（HEX）を出す。 |
| **髪の色** | MediaPipe の Hair Segmenter / Multiclass Selfie Segmenter で髪領域を取り、Lab k-means で代表色とカテゴリを出す。白髪率も併せて出す。 |
| **肌の色** | 頬・額の ROI から ITA°、**Monk Skin Tone（10段階）**、代表色を出す。Fitzpatrick の推定は参考値に留める。 |
| **人種の推定**（個別同意・既定オフ） | FairFace 系の分類器で、見た目からの推定を確率付きで出す。本人の自己申告欄を並べ、精度の偏りを明示する。 |
| **表情** | MediaPipe の 52 blendshapes（ブラウザ）で表情を追い、**FACS の Action Unit** は OpenFace 2.0 / LibreFace（worker）で出す。valence/arousal は EmoNet / HSEmotion で推定する。 |
| **声の調子** | emotion2vec または SenseVoice で音声から感情を推定し、ピッチ・話速・ポーズ（librosa / parselmouth）も計測する。 |
| **現在の状態（総合）** | 表情 AU の時系列、声の調子、発話内容（LLM による感情分析）、HR の変化を**証拠付きで**統合し、「緊張しているように見える根拠：AU4/AU7 が増加、話速が上昇、HR +12bpm」のように示す。 |
| **場面の記述** | ローカルの VLM に顔枠外を隠した代表画像を渡す。顔の照明・向き・画質について、検証した選択肢を文章に変換する。説明文は計測済みの値を含む候補から選択する。 |

### 2.4 (C) 発話・読唇

| 段階 | 手法 |
| --- | --- |
| 発話区間の検出 | Silero VAD |
| 音声認識 | **Whisper**（large-v3 / turbo）。日本語なら **kotoba-whisper** や ReazonSpeech 系も候補にする。単語単位のタイムスタンプと話者分離は **WhisperX**（wav2vec2 によるアライメント + pyannote）で行う。 |
| 誰が話しているか | **Active Speaker Detection**（TalkNet、Light-ASD）と **SyncNet**（口と音声のずれ）で、画面上の人物と発話を対応づける。 |
| **読唇 (VSR)** | 口元の ROI（96x96、ランドマークで位置合わせ）を **Auto-AVSR**、**AV-HuBERT**、**VSP-LLM**（VSR の出力を LLM で補正）に入力する。音声と映像を組み合わせた **AVSR** は騒音下で効果が大きい。 |
| 比較表示 | ASR の結果、VSR の結果、AVSR の結果をタイムラインで並べ、差分を強調する。口パクや吹き替えのずれも検出できる。 |

**読唇の限界を明示する**：主要なモデルは英語（LRS3）で学習されており、日本語の VSR は学習データが少なく実用的な精度は期待しにくい。さらに 2026 年の研究（"The Lipreading Gap"）では、VSR は映像そのものより学習データの言語的な事前知識に頼っていると指摘されている。そこで、**音声がある場合は AVSR で頑健性を上げる**ことを主目的にし、無音動画からの読唇は「英語・正面・高解像度」に限った実験機能にする。

---

## 3. (D) 顔パーツの詳細分析（3D モデリングへの入力）

### 3.1 責務の分担

| 担当 | 内容 |
| --- | --- |
| **face-detector** | 顔の各パーツの寸法・位置・形・色を、mm 単位の構造化データとして出す。モデリング用の説明書と参照画像を添える |
| **web-blender（Forma Studio）** | 上の分析結果を入力に、CLI（`wb scene` / `propose` / `apply` / `export`）でパラメトリックな 3D モデルを作り、表示する |

face-detector は 3D ビューア、GLB の生成、動きの書き出しを持たない。

### 3.2 分析の内容

| 区分 | 項目 |
| --- | --- |
| 全体 | 顔の高さ・幅、あごの幅、幅 ÷ 高さ、縦の比（額・鼻・口元）、顔の形の分類 |
| 目 | 瞳孔間・目頭間・目尻間の距離、左右それぞれの幅・開いた高さ・傾き |
| 眉 | 長さ、山の高さ、傾き、目までの距離 |
| 鼻 | 長さ、小鼻の幅、鼻筋の幅、高さ（奥行き。信頼度は低い） |
| 口 | 幅、上唇・下唇の高さ、人中、口角の傾き |
| あご | 角度、あごの高さ、突出（奥行き。信頼度は低い） |
| 左右差 | 目・眉・口角の高さの差、鼻のずれ |
| 色 | 肌・髪・瞳・唇（外見の解析結果から） |
| 特徴点 | 名前付きの 32 点の 3 次元座標（頭に固定した座標系、mm） |

### 3.3 方法

- MediaPipe の顔の点（478 点）を使う。正面・無表情のフレームを最大 30 枚選び、頭の回転を取り除いて、点ごとに中央値を取る。
- 縮尺は虹彩の直径（人でほぼ一定の約 11.7mm）から決める。この仮定で全寸法に ±5% 程度の誤差が乗る。
- 各寸法に、信頼度とフレーム間のばらつきを添える。奥行きの寸法は、単眼の映像からの推定なので信頼度を低く抑える。
- 耳、頭の後ろ、髪型、まぶたの細部は測れない。測っていないものは、その旨を出力に書く。

### 3.4 出力

| ファイル | 内容 |
| --- | --- |
| `spec.json` | 全寸法と特徴点の座標（機械が読む） |
| `modeling-brief.md` | 人、または web-blender の CLI を操作する LLM が読む説明書（座標系、寸法の表、信頼度が低い項目、使い方） |
| 参照画像 | 正面（位置合わせ済み）、横（横を向いたフレームがある場合）、計測の確認用 |

web-blender の人物モデル（`examples/midnight.forma`）は、顔を断面の座標の並びで作っている。分析結果の寸法と特徴点は、その座標を本人に合わせて調整する材料になる。

### 3.5 後続の候補（今回は作らない）

- 表情や頭の動きの書き出し（`.motion3.json`。web-blender のアニメーションモードへの入力）
- 顔の形の精密な 3D 復元（FLAME など。利用登録が要る）

---

## 4. 技術選定のまとめ

| 層 | 採用（実装したもの。詳細は `docs/third-party.md`） |
| --- | --- |
| Web 基盤 | hono-standard（認証あり版、SQLite）、TanStack Router/Query、Tailwind v4 |
| 解析の実行 | ランナー（Bun）が、段階ごとの Python（uv、3.12）を子プロセスで起動。ブラウザでの推論は行わない |
| 前処理 | ffmpeg、MediaPipe Face Landmarker / Pose Landmarker（顔 478 点、表情係数 52、頭の向き、肩） |
| 健康指標 | POS / CHROM（rPPG）、肩の動きによる呼吸、表情係数による瞬目（学習済みモデルなし） |
| 外見 | Lab 色空間での計測、MediaPipe の髪の分割 |
| 表情・声 | 表情係数からの AU、HSEmotion、emotion2vec+ |
| 発話 | Silero VAD、Whisper large-v3-turbo（MLX）、口の動きと音声の相互相関、Auto-AVSR（読唇、英語のみ・実験的） |
| 所見 | 規則による所見 + 同じ PC のモデル API で動かす VLM（利用者が用意するモデル）。クラウドの API は使わない |
| 顔パーツ | 虹彩の直径を基準にした縮尺、頭の向きの除去、寸法と特徴点の計測（学習済みモデルなし） |
| 3D | face-detector では扱わない（web-blender の CLI に分析結果を渡す） |

---

## 5. ロードマップ

分業区分と順序は `docs/work-orders/README.md` を参照。

| 段階 | 内容 |
| --- | --- |
| F0 土台 | hono-standard から生成し、契約（型・DB・ルート・検査の道具・試験データ）を確定する |
| 第1波（10 並列） | 動画の保存と消去、同意、解析ジョブ、ランナー、前処理、音声認識、画面部品、基本画面 |
| 第2波（11 並列） | 健康指標、外見、表情、声の調子、口の動きと読唇、所見レポート、人種の推定、**顔パーツの詳細分析**、結果画面 |
| 関門 | 統合、全体の検証、動画 1 本の通し確認、独立レビュー 1 回 |

## 6. 参考文献

**rPPG・バイタル**
- Verkruysse et al., "Remote plethysmographic imaging using ambient light", Optics Express 2008（GREEN）
- Poh et al., Optics Express 2010（ICA）
- de Haan & Jeanne, "Robust pulse rate from chrominance-based rPPG", IEEE TBME 2013（CHROM）
- Wang et al., "Algorithmic Principles of Remote PPG", IEEE TBME 2017（POS）
- Chen & McDuff, DeepPhys, ECCV 2018 / Yu et al., PhysNet, BMVC 2019 / Liu et al., TS-CAN, NeurIPS 2020
- Yu et al., PhysFormer, CVPR 2022 / Liu et al., EfficientPhys, WACV 2023 / Narayanswamy et al., BigSmall, WACV 2024
- Liu et al., **rPPG-Toolbox**, NeurIPS 2023（arXiv:2210.00716）
- Tang et al., MMPD（arXiv:2302.03840）
- Soukupová & Čech, "Real-Time Eye Blink Detection using Facial Landmarks", CVWW 2016
- Tsumura et al., "Image-based skin color and texture analysis/synthesis by extracting hemoglobin and melanin information in the skin", SIGGRAPH 2003

**顔・表情・属性**
- Kartynnik et al., "Real-time Facial Surface Geometry from Monocular Video on Mobile GPUs"（arXiv:1907.06724, MediaPipe Face Mesh）
- Baltrušaitis et al., OpenFace 2.0, FG 2018 / Chang et al., LibreFace, WACV 2024
- Mollahosseini et al., AffectNet, 2017 / Toisoul et al., EmoNet, Nature Machine Intelligence 2021
- Barrett et al., "Emotional Expressions Reconsidered", Psychological Science in the Public Interest 2019
- Kärkkäinen & Joo, FairFace, WACV 2021（偏りの議論として参照）
- Monk Skin Tone Scale（Google, 2022）

**音声・読唇**
- Radford et al., Whisper（arXiv:2212.04356）/ Bain et al., WhisperX（arXiv:2303.00747）
- Gao et al., SenseVoice / FunAudioLLM（arXiv:2407.04051）/ Ma et al., emotion2vec（arXiv:2312.15185）
- Chung & Zisserman, "Out of Time: automated lip sync in the wild"（SyncNet, ACCV-W 2016）
- Tao et al., TalkNet, ACM MM 2021 / Liao et al., Light-ASD, CVPR 2023
- Assael et al., LipNet（arXiv:1611.01599）/ Shi et al., AV-HuBERT（arXiv:2201.02184）
- Ma et al., **Auto-AVSR**（arXiv:2303.14307）/ Yeo et al., **VSP-LLM**（arXiv:2402.15151）
- VALLR（arXiv:2503.21408）/ PV-ASR（arXiv:2507.18863）/ LinProVSR（AAAI 2026）
- "The Lipreading Gap"（arXiv:2606.07435, INTERSPEECH 2026）

**3D 顔・アバター**（調査時の参考。このプロジェクトでは実装していない）
- Li et al., FLAME, SIGGRAPH Asia 2017
- Feng et al., DECA（arXiv:2012.04012）/ Danecek et al., EMOCA（arXiv:2204.11312）
- Zielonka et al., MICA（arXiv:2204.06607）/ Filntisis et al., SPECTRE（arXiv:2207.11094）/ Retsinas et al., SMIRK（arXiv:2404.04104）
- Kerbl et al., 3D Gaussian Splatting（arXiv:2308.04079）
- Qian et al., GaussianAvatars（arXiv:2312.02069）/ Xiang et al., FlashAvatar（arXiv:2312.02214）
- GAF（arXiv:2412.10209）/ GTAvatar（arXiv:2512.09162）/ DipGuava（arXiv:2603.28003）

**規制**
- EU AI Act 第5条（禁止される AI の使い方）: https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-5
- 個人情報保護法 第2条3項・第20条2項（要配慮個人情報）
