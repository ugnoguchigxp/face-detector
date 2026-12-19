# 契約（全 coder 共通・変更禁止）

F0 がこの文書のとおりにコードを書く。**実装と食い違ったら、コード（`shared/schemas/` など）が正**で、この文書の誤りとして親に報告する。

目次: §1 配置 / §2 同意項目 / §3 解析段階 / §4 ジョブの置き場と段階の起動 / §5 前処理の出力 / §6 段階の結果 / §7 DB / §8 API / §9 画面 / §10 顔パーツの詳細分析 / §11 Python 共通ライブラリ / §12 設定値と試験データ / §13 試験の道具

---

## §1 配置

```
api/app/                  構成・環境変数・サーバー起動              [F0]
api/db/                   スキーマ・マイグレーション                [F0]
api/lib/storage.ts        保存先のパスを作る関数                    [F0]
api/lib/files.ts          範囲外アクセスを防ぐパス解決と Range 応答 [F0]
api/routes/*.route.ts     ルート（検証 → サービス呼び出し → 応答） [F0]
api/routes/*.route.test.ts                                          [A1 A2 A3]
api/modules/media/        動画の保存・配信・消去                    [A1]  types.ts は F0
api/modules/consent/      同意                                      [A2]  types.ts は F0
api/modules/analysis/     ジョブ・段階・結果・進捗の配信            [A3]  types.ts は F0
shared/schemas/           Zod の型（API・段階の結果・前処理の出力） [F0]
shared/consent-policy.ts  同意文面と項目の説明                      [F0]
web/src/data/             API を呼ぶ関数と React Query の hook      [F0]
web/src/routes/           URL と view の対応                        [F0]
web/src/views/            ページ                                    [U1 U4 U5 U6]（合成だけの view は F0）
web/src/domains/<名前>/   ドメインごとの部品                        [U1〜U6]
web/src/components/analysis/  解析結果の汎用部品                    [W2]  types.ts は F0
workers/runner/           ジョブを取得して段階を順に起動（Bun）     [R1]
workers/common/           Python 共通ライブラリ fd_common           [F0]
workers/stages/<段階>/    Python の段階（段階ごとに独立した環境）   [P1〜P10]
fixtures/                 合成の試験データ                          [F0]
scripts/wp-check.ts, wp-audit.ts  検査                              [F0]
data/                     実行時のデータ（git 管理外）
```

### 実行時のデータの置き場（`data/`）

```
data/sqlite.db
data/models/<段階>/…             ダウンロードした重み
data/samples/self.mp4            利用者が置く本人の動画
data/samples/job-self/           関門1で親が作る、前処理の実出力
data/trash/                      消去中の一時退避
data/videos/<videoId>/
  source.<拡張子>                アップロードされた元の動画（再圧縮しない）
  consent/evidence.<拡張子>      同意の証拠（任意）
  jobs/<jobId>/
    manifest.json
    stages/<段階>/result.json
    stages/<段階>/…              その段階の成果物
    stages/<段階>/log.txt        段階の標準エラー出力
```

**1本の動画に関するファイルは、すべて `data/videos/<videoId>/` の下に置く。** 消去はこのディレクトリを消すことで完了する。別の場所に個人のデータを書かない（一時ファイルも段階のディレクトリ内に作る）。

ID はすべて UUID（`crypto.randomUUID()`）。

---

## §2 同意項目

```ts
// shared/schemas/consent.schema.ts
export const scopeSchema = z.enum([
  "vitals",       // 健康指標（心拍・呼吸・瞬目）
  "appearance",   // 外見（目・髪・肌の色、くま、血色）
  "ethnicity",    // 人種の推定（appearance が必要。既定はオフ）
  "expression",   // 表情と状態
  "speech",       // 音声・発話内容・口の動きと読唇
  "faceparts",    // 顔パーツの詳細分析（3D モデルを作るための計測）
  "external_api", // 外部 API への送信（今回は付与できない。枠だけ）
]);
export type Scope = z.infer<typeof scopeSchema>;

export const consentMethodSchema = z.enum(["self", "written", "verbal_recorded"]);
// self: 本人が操作 / written: 書面 / verbal_recorded: 動画内の口頭同意

export const subjectHintSchema = z.object({
  t: z.number().min(0),          // 秒
  x: z.number().min(0).max(1),   // 表示上の左端を 0、右端を 1
  y: z.number().min(0).max(1),   // 上端を 0、下端を 1
});

export const consentGrantInputSchema = z.object({
  policyVersion: z.string(),
  scopes: z.array(scopeSchema).min(1),
  method: consentMethodSchema,
  attestedByOwner: z.literal(true),       // 「本人の了承を得た」ことの申告
  subjectName: z.string().trim().max(100).optional(),
  subjectHint: subjectHintSchema.optional(),
});

export const consentSchema = z.object({
  id: z.string(), videoId: z.string(),
  policyVersion: z.string(), scopes: z.array(scopeSchema), method: consentMethodSchema,
  subjectName: z.string().nullable(), subjectHint: subjectHintSchema.nullable(),
  hasEvidence: z.boolean(), grantedAt: z.string(),   // ISO 8601
});
```

規則（A2 が強制する）:

1. 1本の動画に有効な同意は1件。既にあれば 409。
2. `policyVersion` が現行（`shared/consent-policy.ts` の `CONSENT_POLICY.version`）と違えば 422。
3. `ethnicity` を含むなら `appearance` も含むこと。違えば 422。
4. `external_api` を含むと 422（今回は付与できない）。
5. `method` が `written` のとき、証拠ファイルが付くまでジョブを作れない（A3 が 409 `evidence_required`）。
6. 本人だけが映る動画を使う。元動画は音声を含めて保存される。発話を含むジョブの作成時には、本人以外の声が入っていないことを毎回確認する（§8 の 11 番）。画面外の話者や同時発話を自動的に識別する機能はない。
7. 撤回は「同意の行の削除」ではなく**動画ごとの消去**（§8 の 9 番）。消去履歴には動画と所有者の ID、消去理由、同意文の版、同意項目、同意日時、消去日時が残る。書き出し済みのファイル、外部の 3D モデル、バックアップは消去対象外。

---

## §3 解析段階

```ts
// shared/schemas/stages.ts
export const stageNameSchema = z.enum([
  "prepare", "speech", "vitals", "appearance", "ethnicity",
  "expression", "voice", "lipsync", "faceparts", "report",
]);
```

| 段階 | 担当 | 必要な同意項目（すべて必要） | 必須の入力 | あれば使う入力 | 制限時間(秒) |
| --- | --- | --- | --- | --- | --- |
| `prepare` | P1 | なし（ジョブは同意項目が1つ以上あるときだけ作られる） | — | — | 1800 |
| `speech` | P5 | `speech` | prepare | — | 1800 |
| `vitals` | P2 | `vitals` | prepare | — | 900 |
| `appearance` | P3 | `appearance` | prepare | — | 600 |
| `ethnicity` | P9 | `appearance` と `ethnicity` | prepare | — | 600 |
| `expression` | P4 | `expression` | prepare | — | 900 |
| `voice` | P6 | `speech` と `expression` | prepare | speech | 900 |
| `lipsync` | P7 | `speech` | prepare | speech | 1800 |
| `faceparts` | P10 | `faceparts` | prepare | appearance | 900 |
| `report` | P8 | なし | prepare | speech、vitals、appearance、expression、voice、lipsync（ethnicity と faceparts は使わない） | 1800 |

- 実行順は表の上から下。1ジョブの中では直列に実行する。
- `planStages(scopes: Scope[]): StageName[]`（`shared/schemas/stages.ts`、F0）が、同意項目から実行する段階を決める。**API もランナーもこの関数だけを使う。** 表を別の場所に書き写さない。
- 必須の入力の段階が `ok` でなければ、その段階は起動せず `skipped`（理由 `dependency_failed`）。
- 「あれば使う入力」は、無い・失敗している場合でも動くこと。

---

## §4 ジョブの置き場と段階の起動

### manifest.json（ランナーが書く）

```ts
// shared/schemas/job.schema.ts
export const manifestSchema = z.object({
  version: z.literal(1),
  jobId: z.string(), videoId: z.string(),
  videoPath: z.string(),      // 絶対パス
  jobDir: z.string(),         // 絶対パス
  dataDir: z.string(),        // 絶対パス
  modelsDir: z.string(),      // 絶対パス（data/models）
  scopes: z.array(scopeSchema),
  stages: z.array(stageNameSchema),   // このジョブで実行する段階
  subjectHint: subjectHintSchema.nullable(),
  language: z.enum(["auto", "ja", "en"]),
});
```

### 段階の起動（ランナー → 段階）

コマンド（作業ディレクトリはリポジトリの直下）: `uv run --project workers/stages/<段階> python -m fd_<段階> --job-dir <jobDir>`

段階の約束:

1. 入力は `<jobDir>/manifest.json` と、他の段階のディレクトリ `<jobDir>/stages/<他の段階>/`（読み取りだけ）。
2. 出力は自分のディレクトリ `<jobDir>/stages/<自分>/` の中だけ。
3. 終了時に `result.json`（§6）を書く。**終了コード 0 は「result.json を書いた」ことを意味する**（`status` が `skipped` や `failed` でも、判断できたなら 0）。
4. 進捗は標準出力に1行1件の JSON で書く: `{"progress": 0.42, "note": "顔を追跡中"}`（`progress` は 0〜1）。それ以外の出力は標準エラーへ。
5. 0 以外で終了、制限時間の超過、`result.json` が無い・形式違反の場合、ランナーがその段階を `failed`（理由 `crashed` / `timeout` / `invalid_result`）として記録する。
6. 後続段階の起動前に、ランナーが API の受理した内容で `result.json` を原子的に置き換える。成果物の欠落などで拒否された場合も、再送して受理された失敗結果だけを渡す。保存に失敗したらジョブを止める。
7. 中止は SIGTERM で届く。受け取ったら速やかに終了する（後始末は自分のディレクトリ内だけ）。
8. 段階は起動時に、自分に必要な同意項目が `manifest.scopes` に揃っているかを確認し、足りなければ何も処理せず `skipped`（理由 `scope_missing`）を返す。Python は `fd_common.run_stage` がこれを行う。

---

## §5 前処理（`prepare`）の出力

`<jobDir>/stages/prepare/` に次を置く。他の段階はこれを入力にする。

| ファイル | 内容 |
| --- | --- |
| `meta.json` | 動画の情報（下記） |
| `audio.wav` | 16kHz・モノラル・16bit PCM。**サンプル 0 が映像の t=0 と同時刻**。音声があり、ジョブが `speech` を含み、同時検出数の最大値が 1 で、対象者の口の動きがある場合だけ作る。他の区間は無音にする |
| `facetrack.npz` | フレームごとの顔の情報（下記） |
| `quality.json` | 1秒ごとの品質判定 |
| `keyframes/kf_00.jpg` … | 対象者の顔の切り出し。最大 8 枚。`keyframes.json` に時刻と領域 |
| `debug/track_overlay.jpg` | 追跡結果を重ねた確認用の画像（1枚） |

保存する確認画像と参照画像は、全段階で対象者の顔枠の外側の画素を消してから加工する。未検出では全画面を隠す。顔枠の交差、候補の競合、1 秒を超える中断で追跡を止める。別の区間を解析するには動画を再登録して区間内の顔を指定する。

音声トラックの有無は元動画の属性として保持する。複数の顔を検出した場合は音声を使わず、対象者と対応する音声がない場合も文字起こしや声の分析を行わない。初めから音声トラックがない動画では、英語の実験的読唇だけを試みることができる。

### フレームの数え方（全段階共通）

フレームは **`fd_common.video.iter_frames(path)` が返す順番と番号**で数える（PyAV で表示順に全フレームを復号し、回転の指定を適用した RGB 画像）。`facetrack.npz` の配列の添字はこの番号。画素が必要な段階は必ずこの関数を使う（OpenCV の `VideoCapture` などを直接使うと、フレーム数がずれる動画がある）。

### meta.json

```ts
// shared/schemas/prepare.schema.ts
export const prepareMetaSchema = z.object({
  version: z.literal(1),
  durationSec: z.number(), frameCount: z.number().int(),
  fps: z.number(),                    // 平均。可変フレームレートの場合もある
  width: z.number().int(), height: z.number().int(),   // 回転を適用した後の表示サイズ
  hasAudio: z.boolean(), videoCodec: z.string(), bitrateKbps: z.number().nullable(),
  subjectPresentRatio: z.number(),    // 対象者の顔が検出されたフレームの割合
  faceCountMax: z.number().int(),     // 同時に映った顔の最大数
});
```

### facetrack.npz（N = frameCount）

| 配列 | 型と形 | 内容 |
| --- | --- | --- |
| `t` | float64 [N] | 各フレームの時刻（秒）。先頭フレームが 0 |
| `present` | bool [N] | 対象者の顔を検出したか |
| `landmarks` | float32 [N, 478, 3] | MediaPipe Face Landmarker の点。x・y は表示画像に対する 0〜1（x は右向き、y は下向き）。z は MediaPipe の相対値。未検出のフレームは NaN |
| `blendshapes` | float32 [N, 52] | MediaPipe の表情係数（0〜1）。並びは `blendshape_names`。未検出は NaN |
| `blendshape_names` | str [52] | MediaPipe が返す順（先頭は `_neutral`） |
| `head_matrix` | float32 [N, 4, 4] | MediaPipe の顔の変換行列（行優先）。未検出は NaN |
| `head_euler` | float32 [N, 3] | 頭の向き（度）。順に yaw・pitch・roll。未検出は NaN |
| `box` | float32 [N, 4] | 顔の外接矩形 x0, y0, x1, y1（0〜1）。未検出は NaN |
| `shoulders` | float32 [N, 2, 3] | 左肩・右肩の位置（MediaPipe Pose。x・y は 0〜1、3つ目は可視度）。未検出は NaN |

**頭の向きの符号**（映像を見る人の視点）:

- yaw: 顔が画面の**右**を向くと正
- pitch: 顔が**上**を向くと正
- roll: 頭が**時計回り**に傾くと正
- 正面を向いて直立しているとき、3つとも約 0

**左右の定義**（全段階共通）:

- 動画は**左右反転していない**（鏡像でない）ものとして扱う。したがって、画面の右側に映っている目が対象者の左目。
- 前処理の出力（`blendshapes` の `…Left` / `…Right`、`shoulders` の左・右）は、**対象者自身から見た左右**に正規化済みである（MediaPipe の返す左右がこれと逆だった場合は、P1 が入れ替えてから出力する）。後続の段階は、この前提だけを信じてよい。
- 顔の点（`landmarks`）の番号は MediaPipe の定義のまま（入れ替えない）。

### quality.json

```ts
export const qualitySchema = z.object({
  version: z.literal(1),
  segments: z.array(z.object({
    t0: z.number(), t1: z.number(),             // 1秒刻み
    usable: z.boolean(),
    eyeDistancePx: z.number().nullable(),       // 両目の間隔（画素）
    brightness: z.number().nullable(),          // 顔領域の平均輝度 0〜255
    motion: z.number().nullable(),              // 顔の中心の移動量（顔幅に対する比 / 秒）
    reasons: z.array(z.enum(["no_face", "face_too_small", "too_dark", "too_bright", "too_much_motion", "low_fps"])),
  })),
});
```

判定の基準: 両目の間隔 60px 未満 → `face_too_small`、輝度 50 未満 → `too_dark`、220 超 → `too_bright`、移動量 0.5 超 → `too_much_motion`、動画の fps が 20 未満 → `low_fps`。理由が1つでもあれば `usable: false`。

---

## §6 段階の結果（`result.json`）

```ts
// shared/schemas/stage-result.schema.ts
export const stageResultSchema = z.object({
  schemaVersion: z.literal(1),
  stage: stageNameSchema,
  status: z.enum(["ok", "skipped", "failed"]),
  reason: reasonCodeSchema.nullable(),     // ok のときは null
  message: z.string().nullable(),          // 利用者に見せてよい日本語の説明
  startedAt: z.string(), finishedAt: z.string(),   // ISO 8601
  models: z.array(z.object({ name: z.string(), version: z.string(), license: z.string(), source: z.string() })),
  metrics: z.array(metricSchema),
  segments: z.array(segmentSchema),
  artifacts: z.array(artifactSchema),
});

export const reasonCodeSchema = z.enum([
  "scope_missing", "dependency_failed", "no_face", "subject_ambiguous", "no_audio", "no_speech",
  "too_short", "low_quality", "unsupported_language", "model_unavailable",
  "crashed", "timeout", "invalid_result", "canceled",
]);

export const metricSchema = z.object({
  key: metricKeySchema,                         // 下の登録表にあるものだけ
  value: z.union([z.number(), z.string()]).nullable(),   // 出せないときは null
  unit: unitSchema,
  confidence: z.number().min(0).max(1).nullable(),
  window: z.object({ t0: z.number(), t1: z.number() }).nullable(),   // 値の根拠になった区間
  method: z.string(),                           // 例: "pos+welch"
  quality: z.object({ usableRatio: z.number().min(0).max(1).nullable(), notes: z.array(z.string()) }),
  detail: z.record(z.string(), z.unknown()),    // 登録表の「detail」に書いた項目
});

export const segmentSchema = z.object({
  kind: segmentKindSchema,
  t0: z.number(), t1: z.number(),
  label: z.string(),
  confidence: z.number().min(0).max(1).nullable(),
  data: z.record(z.string(), z.unknown()),
});

export const artifactSchema = z.object({
  kind: z.enum(["timeseries", "image", "report", "json", "text"]),
  name: z.string(),          // 下の登録表の名前
  path: z.string(),          // 段階のディレクトリからの相対パス。絶対パス、".."、"."、空の要素（"a//b"）は不可
  mediaType: z.string(),     // 種類/細目 の形（例: image/jpeg、text/markdown; charset=utf-8）
  description: z.string(),   // 日本語
});
```

`status` の使い分け:

| 状態 | 意味 |
| --- | --- |
| `ok` | 段階として動いた。個々の指標は `value: null` のことがある（その場合 `quality.notes` に理由） |
| `skipped` | 前提が満たされず、何も推定しなかった（例: 音声が無い、同意項目が無い、モデルが無い） |
| `failed` | 想定外の失敗。`message` に原因 |

### 指標の登録表（`metricKeySchema`）

登録表に無い指標は出せない。追加が必要なら親に報告する。

| key | 段階 | value | unit | detail に入れるもの |
| --- | --- | --- | --- | --- |
| `vitals.heart_rate` | vitals | 数値 | `bpm` | `snrDb`, `windowsUsed` |
| `vitals.hrv_rmssd` | vitals | 数値 | `ms` | `beats`, `experimental: true` |
| `vitals.resp_rate` | vitals | 数値 | `breaths_per_min` | `sources`（使った信号） |
| `vitals.blink_rate` | vitals | 数値 | `per_min` | `count` |
| `vitals.perclos` | vitals | 数値 0〜1 | `ratio` | — |
| `appearance.eye_color` | appearance | 分類名 | `category` | `hex`, `lab` |
| `appearance.hair_color` | appearance | 分類名 | `category` | `hex`, `lab`, `grayRatio` |
| `appearance.skin_tone` | appearance | 1〜10（Monk） | `monk_scale` | `hex`, `lab`, `itaDeg` |
| `appearance.dark_circle` | appearance | 数値（ΔL*） | `delta_l` | `deltaA`, `deltaB`, `type`, `left`, `right` |
| `appearance.complexion_redness` | appearance | 数値（a*） | `lab_a` | `cheekLab`, `lipLab`, `hemoglobinIndex`, `melaninIndex`, `calibrated` |
| `ethnicity.estimate` | ethnicity | 分類名 | `category` | `probabilities`, `caveat` |
| `expression.dominant` | expression | 分類名 | `category` | `distribution` |
| `expression.valence` | expression | −1〜1 | `score` | — |
| `expression.arousal` | expression | −1〜1 | `score` | — |
| `speech.language` | speech | `ja` / `en` など | `category` | `probability` |
| `speech.speech_ratio` | speech | 0〜1 | `ratio` | — |
| `speech.word_count` | speech | 数値 | `count` | — |
| `speech.speech_rate` | speech | 数値 | `words_per_min` または `chars_per_min` | — |
| `voice.pitch_mean` | voice | 数値 | `hz` | `sdSemitones` |
| `voice.pause_ratio` | voice | 0〜1 | `ratio` | — |
| `voice.emotion_dominant` | voice | 分類名 | `category` | `distribution` |
| `lipsync.av_offset` | lipsync | 数値（正 = 音声が遅れている） | `ms` | — |
| `lipsync.sync_confidence` | lipsync | 0〜1 | `score` | — |
| `lipsync.subject_speaking_ratio` | lipsync | 抽出音声と口の動きの一致率（0〜1）。音声時間が得られなければ null | `ratio` | — |
| `lipsync.vsr_state` | lipsync | `ok` / `model_unavailable` / `unsupported_language` / `low_quality` | `category` | `werVsAsr` |
| `faceparts.face_shape` | faceparts | 分類名（`oval` `round` `square` `heart` `long`） | `category` | `ratios` |
| `faceparts.frames_used` | faceparts | 数値 | `count` | `yawRangeDeg` |
| `report.finding_count` | report | 数値 | `count` | — |

`unitSchema` は上の表の unit 列に出てくる値の列挙。

### 区間の登録表（`segmentKindSchema`）

| kind | 段階 | label | data |
| --- | --- | --- | --- |
| `prepare.unusable` | prepare | 理由コード（§5 の reasons） | — |
| `speech.utterance` | speech | 発話の文 | `language`, `words`（その発話の語の数） |
| `speech.word` | speech | 語 | `probability` |
| `expression.episode` | expression | 表情の分類名 | `valence`, `arousal`, `topAus` |
| `voice.emotion` | voice | 声の感情の分類名 | `distribution` |
| `lipsync.speaking` | lipsync | `speaking` | `mouthActivity` |
| `lipsync.utterance` | lipsync | 読唇で得た文 | `language` |

### 成果物の登録表（`kind` と `name`）

| name | 段階 | kind | 形式 |
| --- | --- | --- | --- |
| `prepare.quality` | prepare | `json` | §5 の quality.json |
| `prepare.track_overlay` | prepare | `image` | JPEG |
| `vitals.pulse_wave` | vitals | `timeseries` | 系列 `pulse` |
| `vitals.heart_rate` | vitals | `timeseries` | 系列 `bpm`, `snrDb` |
| `vitals.resp_wave` | vitals | `timeseries` | 系列 `resp` |
| `vitals.roi_overlay` | vitals | `image` | 使った領域を重ねた確認用画像 |
| `appearance.roi_overlay` | appearance | `image` | 同上 |
| `appearance.swatches` | appearance | `image` | 抽出した色の見本 |
| `expression.au` | expression | `timeseries` | 系列 `AU01` … |
| `expression.valence_arousal` | expression | `timeseries` | 系列 `valence`, `arousal` |
| `voice.pitch` | voice | `timeseries` | 系列 `f0Hz`, `energyDb` |
| `lipsync.mouth_audio` | lipsync | `timeseries` | 系列 `mouth`, `audio` |
| `faceparts.spec` | faceparts | `json` | §10 の計測結果（`spec.json`） |
| `faceparts.brief` | faceparts | `text` | モデリング用の説明書（Markdown。`modeling-brief.md`） |
| `faceparts.overlay` | faceparts | `image` | 計測した線と点を重ねた確認用画像 |
| `faceparts.reference_front` | faceparts | `image` | 正面・無表情の顔の参照画像（位置合わせ済み、512px） |
| `faceparts.reference_side` | faceparts | `image` | 横向きの参照画像（横を向いたフレームがある場合だけ） |
| `report.report` | report | `report` | 下記 |

### 時系列の形式（`kind: "timeseries"`）

```ts
export const timeseriesSchema = z.object({
  version: z.literal(1),
  name: z.string(), unit: z.string(),
  t: z.array(z.number()),                                   // 秒。昇順
  series: z.record(z.string(), z.array(z.number().nullable())),   // 各系列の長さは t と同じ。欠測は null
});
```

1つの時系列は 30Hz 以下・2万点以下に間引く。

### レポートの形式（`report.report`）

```ts
// shared/schemas/report.schema.ts
export const reportSchema = z.object({
  version: z.literal(1),
  generatedAt: z.string(),
  findings: z.array(z.object({
    id: z.string(),                                  // 例: "tension_signs"
    title: z.string(),                               // 日本語
    statement: z.string(),                           // 断定しない言い回し
    confidence: z.number().min(0).max(1),
    evidence: z.array(z.object({
      source: z.string(),                            // 指標の key か区間の kind
      text: z.string(),                              // 例: "心拍が平均より 12bpm 高い区間（12.0〜18.5 秒）"
      t0: z.number().nullable(), t1: z.number().nullable(),
    })).min(1),
  })),
  scene: z.object({                                  // 顔枠内の観察。無ければ null
    clothing: z.string(), environment: z.string(), lighting: z.string(), camera: z.string(),
  }).nullable(),
  narrative: z.string().nullable(),                  // 数値を根拠にした説明文。作れなければ null
  disclaimer: z.string(),                            // 「参考値であり診断ではない」旨の固定文
});
```

---

## §7 DB（`api/db/schema.ts`、F0）

時刻は `integer(mode: "timestamp_ms")`（ミリ秒）、JSON は `text(mode: "json")`。「新しい順」は `createdAt` の降順、同じ時刻なら `id` の降順。ランナーへの割り当て（古い順）は `createdAt` の昇順、同じ時刻なら `id` の昇順。

| テーブル | 列 |
| --- | --- |
| `videos` | `id` PK, `ownerId` → users(cascade), `originalName`, `ext`, `mediaType`, `sizeBytes`, `sha256`, `durationSec`, `fps`, `width`, `height`, `hasAudio`, `createdAt` |
| `consents` | `id` PK, `videoId` → videos(cascade) **unique**, `ownerId`, `policyVersion`, `scopes` JSON, `method`, `subjectName` null可, `subjectHint` JSON null可, `evidenceExt` null可, `grantedAt` |
| `analysis_jobs` | `id` PK, `videoId` → videos(cascade), `ownerId`, `consentId`, `singleSpeakerConfirmedAt` null可, `scopes` JSON, `language`, `status`, `error` null可, `workerId` null可, `leaseExpiresAt` null可, `cancelRequested` bool, `createdAt`, `startedAt` null可, `finishedAt` null可 |
| `job_stages` | PK(`jobId`, `stage`), `jobId` → analysis_jobs(cascade), `position` int, `status`, `progress` real, `note` null可, `result` JSON null可, `startedAt` null可, `finishedAt` null可 |
| `artifacts` | `id` PK, `jobId` → analysis_jobs(cascade), `stage`, `kind`, `name`, `path`, `mediaType`, `sizeBytes`, `description` |
| `erasure_log` | `id` PK, `videoId`, `ownerId`, `reason`, `policyVersion` null可, `scopes` JSON null可, `grantedAt` null可, `erasedAt`（外部キーなし。氏名やファイル名を入れない） |

書き込みは必ず `dbRuntime.client.write.execute((db) => …)`、読み取りは `dbRuntime.client.read` を使う（hono-standard の約束）。

状態の値:

```ts
export const jobStatusSchema = z.enum(["queued", "running", "succeeded", "failed", "canceled"]);
export const stageStatusSchema = z.enum(["pending", "running", "ok", "skipped", "failed"]);
```

ジョブの最終状態: ランナーが計画した段階をすべて処理し終えたら `succeeded`（個々の段階の失敗は段階ごとに記録する）。`prepare` が `ok` でない、またはランナーが落ちた場合は `failed`。

---

## §8 API

- すべて `/api` の下。**メソッドは GET と POST だけ**（hono-standard の CORS 設定に合わせる）。
- 1〜16 はログイン必須（`requireAuth`）。**他人の動画・ジョブは 404**（存在を知らせない）。
- エラーは `HttpError(status, message)`（`api/app/http-error.ts`）を投げる。応答は `{ message }`。機械向けのコードが要る箇所は、表に書いた英語のコードを `message` に入れる。

### 公開 API

| # | メソッドとパス | 入力 | 成功 | 主な失敗 |
| --- | --- | --- | --- | --- |
| 1 | GET `/videos` | — | 200 `{ videos: Video[] }`（新しい順） | |
| 2 | POST `/videos` | 本文 = 動画のバイト列そのもの。ヘッダー `Content-Type`（`video/mp4` `video/quicktime` `video/webm`）、`X-Filename`（URL エンコードした元のファイル名） | 201 `{ video }` | 413 `too_large`、415 `unsupported_type`、422 `not_a_video` `too_long` |
| 3 | GET `/videos/:videoId` | — | 200 `{ video, consent: Consent \| null }` | 404 |
| 4 | GET `/videos/:videoId/file` | `Range` ヘッダー（任意） | 200 / 206 動画のバイト列 | 404、416 |
| 5 | POST `/videos/:videoId/delete` | — | 204（消去） | 404、409 `job_running` |
| 6 | GET `/consent-policy` | — | 200 `ConsentPolicy` | |
| 7 | POST `/videos/:videoId/consent` | `consentGrantInputSchema` | 201 `{ consent }` | 404、409 `consent_exists`、422（§2 の規則） |
| 8 | POST `/videos/:videoId/consent/evidence` | 本文 = ファイルのバイト列。`Content-Type` は `application/pdf` `image/jpeg` `image/png`。10MB 以内 | 200 `{ consent }` | 404、409 `no_consent`、413、415 |
| 9 | POST `/videos/:videoId/consent/withdraw` | — | 204（同意の撤回 = 動画ごとの消去。理由 `consent_withdrawn`） | 404、409 `job_running` |
| 10 | GET `/videos/:videoId/analyses` | — | 200 `{ jobs: Job[] }`（新しい順） | 404 |
| 11 | POST `/videos/:videoId/analyses` | `{ scopes?: Scope[], singleSpeakerConfirmed?: true, language?: "auto"\|"ja"\|"en" }`（scopes 省略時は同意した全項目。空の配列は 400。speech を含む場合は singleSpeakerConfirmed が必須） | 201 `{ job: JobDetail }` | 404、409 `no_consent` `evidence_required` `job_active`、422 `scope_not_consented` `single_speaker_confirmation_required` |
| 12 | GET `/analyses/:jobId` | — | 200 `{ job: JobDetail }` | 404 |
| 13 | POST `/analyses/:jobId/cancel` | — | 200 `{ job: JobDetail }` | 404、409 `already_finished` |
| 14 | GET `/analyses/:jobId/events` | — | SSE。イベント名 `job`、データは `JobDetail` の JSON。接続直後に現在の状態を1回送り、以後は変化のたびに送る。終了状態を送ったら閉じる | 404 |
| 15 | GET `/analyses/:jobId/results` | — | 200 `{ results: StageResult[] }`（結果のある段階だけ。§3 の順） | 404 |
| 16 | GET `/analyses/:jobId/artifacts/:stage/*` | `Range`（任意） | 200 / 206 ファイルのバイト列 | 404（登録されていないパスも 404） |

```ts
// shared/schemas/video.schema.ts / job.schema.ts
export const videoSchema = z.object({
  id: z.string(), originalName: z.string(), mediaType: z.string(), sizeBytes: z.number(),
  durationSec: z.number(), fps: z.number(), width: z.number(), height: z.number(),
  hasAudio: z.boolean(), createdAt: z.string(),
});
export const jobSchema = z.object({
  id: z.string(), videoId: z.string(), scopes: z.array(scopeSchema),
  language: z.enum(["auto", "ja", "en"]), status: jobStatusSchema, error: z.string().nullable(),
  cancelRequested: z.boolean(),
  createdAt: z.string(), startedAt: z.string().nullable(), finishedAt: z.string().nullable(),
});
export const jobDetailSchema = jobSchema.extend({
  stages: z.array(z.object({
    stage: stageNameSchema, status: stageStatusSchema,
    progress: z.number().min(0).max(1), note: z.string().nullable(),
    reason: reasonCodeSchema.nullable(), message: z.string().nullable(),
    startedAt: z.string().nullable(), finishedAt: z.string().nullable(),
  })),
});
```

### 内部 API（ランナー専用）

`/api/internal` の下。`Authorization: Bearer <WORKER_TOKEN>` が必須（違えば 401）。ログインの Cookie は使わない。

| # | メソッドとパス | 入力 | 成功 | 主な失敗 |
| --- | --- | --- | --- | --- |
| 18 | POST `/internal/jobs/claim` | `{ workerId }` | 200 `{ job: ClaimedJob }` / 204（待ちジョブなし） | |
| 19 | POST `/internal/jobs/:jobId/heartbeat` | `{ workerId, stage?, progress?, note? }` | 200 `{ cancelRequested: boolean }` | 404、409 `not_owner` |
| 20 | POST `/internal/jobs/:jobId/stages/:stage/result` | `{ workerId, result: StageResult }` | 204 | 404、409 `not_owner`、422 `invalid_result` |
| 21 | POST `/internal/jobs/:jobId/complete` | `{ workerId, status: "succeeded"\|"failed"\|"canceled", error?: string }` | 204 | 404、409 `not_owner` |

```ts
export const claimedJobSchema = z.object({
  id: z.string(), videoId: z.string(),
  videoPath: z.string(), jobDir: z.string(), dataDir: z.string(), modelsDir: z.string(),   // 絶対パス
  scopes: z.array(scopeSchema), stages: z.array(stageNameSchema),
  subjectHint: subjectHintSchema.nullable(), language: z.enum(["auto", "ja", "en"]),
});
```

- 貸し出し期限: 取得と生存通知のたびに「現在 + 60 秒」に延ばす。ランナーは 5 秒ごとに生存通知を送る。
- 発話を含むジョブは作成時に `singleSpeakerConfirmed: true` を要求し、同じ書き込みで確認日時を保存する。取得時に同意がなければ `consent_missing`、発話を含み確認日時がなければ `single_speaker_confirmation_required` でジョブを終了し、次の候補に進む。未実行の段階は `skipped / dependency_failed` とする。
- 期限が切れた `running` のジョブは、次に `claim` か `get` が呼ばれたときに `failed`（`error: "worker_lost"`）にする。

### サービスのインターフェース（`api/modules/*/types.ts`、F0）

ルートはこれらを呼ぶだけ。A1〜A3 はこの中身を実装する。

```ts
// api/lib/files.ts（F0。実装済み）
export type FileSlice = { path: string; start: number; end: number; size: number; mediaType: string };
export function resolveInside(root: string, relative: string): string;   // 外に出るパスは HttpError(404)
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null;  // 不正は HttpError(416)
export function fileResponse(slice: FileSlice, partial: boolean): Response;

// api/modules/consent/types.ts
export interface ConsentService {
  policy(): ConsentPolicy;
  get(ownerId: string, videoId: string): Promise<Consent | null>;          // 動画が他人のものなら HttpError(404)
  grant(ownerId: string, videoId: string, input: ConsentGrantInput): Promise<Consent>;
  attachEvidence(ownerId: string, videoId: string, file: { mediaType: string; stream: ReadableStream<Uint8Array> }): Promise<Consent>;
}

// api/modules/analysis/types.ts
export interface AnalysisService {
  create(ownerId: string, videoId: string, input: { scopes?: Scope[]; singleSpeakerConfirmed?: true; language?: "auto" | "ja" | "en" }): Promise<JobDetail>;
  listForVideo(ownerId: string, videoId: string): Promise<Job[]>;
  get(ownerId: string, jobId: string): Promise<JobDetail>;
  cancel(ownerId: string, jobId: string): Promise<JobDetail>;
  results(ownerId: string, jobId: string): Promise<StageResult[]>;
  openArtifact(ownerId: string, jobId: string, stage: StageName, relativePath: string, range?: string): Promise<{ slice: FileSlice; partial: boolean }>;
  subscribe(ownerId: string, jobId: string, listener: (job: JobDetail) => void): Promise<() => void>;   // 戻り値は購読解除
  // ランナー向け
  claim(workerId: string): Promise<ClaimedJob | null>;
  heartbeat(jobId: string, workerId: string, input: { stage?: StageName; progress?: number; note?: string }): Promise<{ cancelRequested: boolean }>;
  submitStageResult(jobId: string, workerId: string, stage: StageName, result: StageResult): Promise<void>;
  complete(jobId: string, workerId: string, input: { status: "succeeded" | "failed" | "canceled"; error?: string }): Promise<void>;
  // 消去のため（A1 が呼ぶ）
  cancelAllForVideo(videoId: string): Promise<void>;
  hasRunningForVideo(videoId: string): Promise<boolean>;
}

// api/modules/media/types.ts
export interface MediaService {
  list(ownerId: string): Promise<Video[]>;
  get(ownerId: string, videoId: string): Promise<Video>;
  create(ownerId: string, upload: { filename: string; mediaType: string; stream: ReadableStream<Uint8Array> }): Promise<Video>;
  openFile(ownerId: string, videoId: string, range?: string): Promise<{ slice: FileSlice; partial: boolean }>;
  erase(ownerId: string, videoId: string, reason: "user_delete" | "consent_withdrawn"): Promise<void>;
}
```

生成の順序と依存（`api/app/hono.ts`、F0）:

```ts
const consent  = createConsentService({ db, env });
const analysis = createAnalysisService({ db, env, consent });
const media    = createMediaService({ db, env, jobs: analysis });   // jobs は cancelAllForVideo / hasRunningForVideo だけを使う
```

各 `create…Service` は、試験で差し替えるための追加の引数（時計、ID 生成、`ffprobe` の実行関数など）を**省略可能な引数**として受け取ってよい。必須の引数は上のとおりで、変えない。

---

## §9 画面

### URL と担当

| URL | view | 担当 | 内容 |
| --- | --- | --- | --- |
| `/videos` | `views/videos-view.tsx` | U1 | 一覧、アップロード、録画 |
| `/videos/$videoId` | `views/video-detail-view.tsx` | F0（合成だけ） | 動画の再生、`<ConsentPanel>`（U2）、`<AnalysisPanel>`（U3）、削除ボタン（U1 の `<DeleteVideoButton>`） |
| `/analyses/$jobId` | `views/results-view.tsx` | U4 | 概要（健康・外見・表情・所見） |
| `/analyses/$jobId/speech` | `views/speech-view.tsx` | U5 | 発話 |
| `/analyses/$jobId/faceparts` | `views/faceparts-view.tsx` | U6 | 顔パーツの詳細分析（計測値、参照画像、ダウンロード） |

- `/analyses/*` の3ページは、F0 の `views/analysis-layout.tsx`（ジョブの見出しとタブ）の中に表示される。各 view は `{ jobId: string }` を props に受け取る。
- すべてログイン必須（ルートのガードは F0）。

F0 の合成用 view が import する部品（名前と props は固定）:

| 部品 | ファイル | 担当 | props |
| --- | --- | --- | --- |
| `ConsentPanel` | `web/src/domains/consent/consent-panel.tsx` | U2 | `{ videoId: string }` |
| `AnalysisPanel` | `web/src/domains/analysis/analysis-panel.tsx` | U3 | `{ videoId: string }` |
| `DeleteVideoButton` | `web/src/domains/videos/delete-video-button.tsx` | U1 | `{ videoId: string; onDeleted: () => void }` |

### データ取得（`web/src/data/`、F0。画面はこれだけを使い、`fetch` を直接書かない）

| 関数・hook | 内容 |
| --- | --- |
| `useVideosQuery()` / `useVideoQuery(videoId)` | 1、3 番 |
| `uploadVideo(file, onProgress)` / `useUploadVideoMutation()` | 2 番（進捗付き） |
| `useDeleteVideoMutation()` | 5 番 |
| `videoFileUrl(videoId)` | 4 番の URL |
| `useConsentPolicyQuery()` | 6 番 |
| `useGrantConsentMutation(videoId)` / `useUploadEvidenceMutation(videoId)` / `useWithdrawConsentMutation(videoId)` | 7、8、9 番 |
| `useJobsQuery(videoId)` / `useJobQuery(jobId)` | 10、12 番 |
| `useCreateJobMutation(videoId)` / `useCancelJobMutation(jobId)` | 11、13 番 |
| `useJobEvents(jobId)` | 14 番。受け取った状態を `useJobQuery` のキャッシュに反映する |
| `useResultsQuery(jobId)` | 15 番 |
| `artifactUrl(jobId, stage, path)` / `useArtifactJson(jobId, stage, path, schema)` / `useArtifactText(jobId, stage, path)` | 16 番。hook には `enabled` を渡せる |

結果から値を取り出す関数（`shared/schemas/result-select.ts`、F0）:

```ts
export function findMetric(results: StageResult[], key: MetricKey): Metric | null;
export function segmentsOf(results: StageResult[], kind: SegmentKind): Segment[];
export function findArtifact(results: StageResult[], name: ArtifactName): { stage: StageName; artifact: Artifact } | null;
export function stageStatus(results: StageResult[], stage: StageName): StageResult | null;
```

### 解析結果の汎用部品（`web/src/components/analysis/`、W2。props は `types.ts`、F0）

```ts
export type MetricCardProps = {
  label: string;
  value: string | null;                 // null は「値なし」
  unit?: string;
  confidence?: number | null;           // 0〜1
  notes?: string[];                     // 品質の注記
  caption?: string;                     // 例: "参考値"
};
export type LineChartProps = {
  series: { name: string; t: number[]; y: (number | null)[] }[];
  unit?: string; height?: number;
  yDomain?: [number, number];
  duration?: number;                    // 横軸の終わり（秒）。省略時は t の最大
  currentTime?: number; onSeek?: (t: number) => void;
  ariaLabel: string;
};
export type SegmentTimelineProps = {
  duration: number;
  tracks: { id: string; label: string; segments: { t0: number; t1: number; label: string; tone?: "neutral" | "positive" | "negative" | "warning" }[] }[];
  currentTime?: number; onSeek?: (t: number) => void;
};
export type MediaClock = {
  time: number; duration: number; playing: boolean;
  seek(t: number): void; play(): void; pause(): void;
  bind(element: HTMLVideoElement | null): void;
};
export type SyncedVideoProps = { src: string; clock: MediaClock; className?: string };
export type StageNoticeProps = { result: StageResult | null; stageLabel: string };   // skipped / failed / 未実行の説明を出す
```

公開する名前: `MetricCard`、`LineChart`、`SegmentTimeline`、`SyncedVideo`、`useMediaClock()`、`StageNotice`、`ConfidenceBadge`（`{ value: number | null }`）。

---

## §10 顔パーツの詳細分析

**このプロジェクトの責務は、顔パーツの詳細分析まで。** 3D モデルの作成・表示・動きの付与は行わない。分析結果（`spec.json` と `modeling-brief.md`、参照画像）を入力にして、web-blender（Forma Studio）の CLI でモデリングする（その作業は face-detector の外）。

### 座標系と縮尺

- 頭に固定した座標系。原点は両目の瞳孔の中点。**+x は対象者自身の左、+y は上、+z は顔の前方**。単位は mm。
- 縮尺は虹彩の直径から決める（人の虹彩の横の直径はほぼ一定で、11.7mm とみなす）。この仮定による誤差（約 ±5%）が全寸法に乗ることを、結果に明記する。
- 奥行き（z）は、単眼の映像から MediaPipe が推定した値に基づく。**鼻の高さ、あごの突出などの奥行きの寸法は信頼度が低い**ものとして扱う。

### spec.json

```ts
// shared/schemas/faceparts.schema.ts
const measure = z.object({
  value: z.number().nullable(),              // 測れないときは null
  unit: z.enum(["mm", "deg", "ratio"]),
  confidence: z.number().min(0).max(1),
  sd: z.number().nullable(),                 // フレーム間の標準偏差
});
const point = z.tuple([z.number(), z.number(), z.number()]);   // [x, y, z] mm

export const facePartsSpecSchema = z.object({
  version: z.literal(1),
  coordinateSystem: z.literal("origin=pupil_midpoint; +x=subject_left; +y=up; +z=forward; unit=mm"),
  scale: z.object({ method: z.literal("iris_diameter"), irisDiameterMm: z.literal(11.7), mmPerPixel: z.number(), confidence: z.number() }),
  frames: z.object({ used: z.number().int(), yawRangeDeg: z.tuple([z.number(), z.number()]), pitchRangeDeg: z.tuple([z.number(), z.number()]) }),
  keypoints: z.record(keypointNameSchema, point),   // 名前付きの特徴点（下の表）
  face: z.object({
    height: measure,            // 生え際の推定点（MediaPipe の額の上端）〜あご先
    width: measure,             // 頬骨の位置の幅
    jawWidth: measure,          // あごの角の位置の幅
    chinWidth: measure,
    widthToHeight: measure,     // ratio
    thirds: z.object({ upper: measure, middle: measure, lower: measure }),   // 額・鼻・口元の縦の比（合計 1）
    shape: z.enum(["oval", "round", "square", "heart", "long"]),
  }),
  eyes: z.object({
    interpupillary: measure, innerDistance: measure, outerDistance: measure,
    left: eyeSchema, right: eyeSchema,      // width, openHeight, tiltDeg（目尻が上がると正）, irisVisibleRatio
  }),
  brows: z.object({ left: browSchema, right: browSchema }),   // length, archHeight, tiltDeg, toEyeDistance
  nose: z.object({ length: measure, width: measure, bridgeWidth: measure, tipProjection: measure }),
  mouth: z.object({ width: measure, upperLipHeight: measure, lowerLipHeight: measure, philtrum: measure, cornerTiltDeg: measure }),
  jaw: z.object({ angleDeg: measure, chinHeight: measure, chinProjection: measure }),
  asymmetry: z.object({ eyeHeightDiff: measure, browHeightDiff: measure, mouthCornerDiff: measure, noseDeviation: measure }),
  colors: z.object({ skin: z.string().nullable(), hair: z.string().nullable(), iris: z.string().nullable(), lip: z.string().nullable() }),   // "#RRGGBB"。外見の段階の結果があれば
  notes: z.array(z.string()),
});
```

`left` / `right` は対象者自身の左右。`eyeSchema`・`browSchema` は、コメントに書いた項目をそれぞれ `measure` で持つ。

### 特徴点の名前（`keypointNameSchema`）

`pupil_l` `pupil_r` `eye_inner_l` `eye_inner_r` `eye_outer_l` `eye_outer_r` `eye_top_l` `eye_top_r` `eye_bottom_l` `eye_bottom_r` `brow_inner_l` `brow_inner_r` `brow_peak_l` `brow_peak_r` `brow_outer_l` `brow_outer_r` `nasion`（鼻の付け根）`nose_tip` `subnasale`（鼻の下）`alar_l` `alar_r`（小鼻）`mouth_corner_l` `mouth_corner_r` `lip_top`（上唇の上端の中央）`stomion`（唇の合わせ目の中央）`lip_bottom` `chin_tip` `jaw_angle_l` `jaw_angle_r` `cheek_l` `cheek_r`（頬骨の最も外側）`forehead_top`

### modeling-brief.md

人、または web-blender の CLI を操作する LLM が読む説明書。次を含む: 座標系と縮尺の説明、寸法の表（mm・信頼度つき）、特徴点の座標の表、比率と顔の形、色、信頼度が低い項目と測っていない項目（耳、頭の後ろ、髪型、まぶたの細部）、添付の参照画像の説明、web-blender の CLI での使い方（`bun run wb scene` で現在の原稿と版を確認 → 寸法に合わせて原稿を編集 → `bun run wb propose` / `apply` → `bun run wb export`。詳細は web-blender の `docs/llm.md`）。

---

## §11 Python 共通ライブラリ（`workers/common/`、パッケージ名 `fd_common`、F0）

各段階の `pyproject.toml` は、F0 が用意した雛形のとおり `fd-common` を相対パスで参照する（`[tool.uv.sources] fd-common = { path = "../../common", editable = true }`）。Python は 3.12。

```python
from fd_common import run_stage, StageContext, StageSkip

def main(ctx: StageContext) -> None:
    prep = ctx.prepare()                      # 前処理の出力（下記）。prepare が ok でなければ run_stage が先に skipped にする
    ctx.progress(0.1, "領域を抽出中")
    ...
    ctx.metric("vitals.heart_rate", 72.4, unit="bpm", confidence=0.8,
               window=(0.0, 30.0), method="pos+welch",
               usable_ratio=0.9, notes=[], detail={"snrDb": 6.2, "windowsUsed": 5})
    ctx.segment("lipsync.speaking", 1.2, 3.4, "speaking", confidence=0.7, data={})
    ctx.write_timeseries("vitals.pulse_wave", unit="a.u.", t=t, series={"pulse": x},
                         description="脈波")           # ファイルを書いて成果物に登録する
    ctx.artifact("image", "vitals.roi_overlay", "debug/roi.jpg", "image/jpeg", "使った領域")
    ctx.model("whisper-large-v3-turbo", "…", license="MIT", source="https://…")

if __name__ == "__main__":
    run_stage("vitals", main)
```

| 名前 | 内容 |
| --- | --- |
| `run_stage(stage, main)` | 引数の解釈、manifest の読み込み、同意項目と必須入力の確認、時刻の記録、`result.json` の検証と書き出し、終了コードを担当する。`main` が正常に戻れば `ok` |
| `raise StageSkip(reason, message)` | `skipped` で終える。`reason` は §6 の理由コード |
| `ctx.manifest` | §4 の manifest（`video_path`、`scopes`、`language`、`subject_hint` など） |
| `ctx.stage_dir` / `ctx.job_dir` / `ctx.models_dir` | `Path`。`models_dir` は `data/models/<段階>` |
| `ctx.has_scope(scope)` | 同意項目の有無 |
| `ctx.prepare()` | `PrepareData`: `meta`、`t`、`present`、`landmarks`、`blendshapes`、`blendshape_names`、`head_matrix`、`head_euler`、`box`、`shoulders`、`quality`、`audio_path`（無ければ `None`）、`bs(name)`（表情係数の列を名前で取る） |
| `ctx.dep_result(stage)` | 他の段階の `result.json`（dict）。無い・`ok` でないなら `None` |
| `ctx.dep_dir(stage)` | 他の段階のディレクトリ（読み取りだけ） |
| `ctx.progress(p, note="")` | 進捗を出力 |
| `ctx.metric(key, value, *, unit, confidence=None, window=None, method, usable_ratio=None, notes=(), detail=None)` | 指標の登録。登録表に無い key、他の段階の key、§6 の表と違う unit、NaN、同じ key の二重登録は例外。値なしは `None` |
| `ctx.segment(kind, t0, t1, label, *, confidence=None, data=None)` | 区間の登録 |
| `ctx.artifact(kind, name, path, media_type, description)` | 自分のディレクトリに書いたファイルを成果物として登録（ファイルが無い、パスが外に出る・正規化されていない、`kind` が §6 の表と違う、は例外） |
| `ctx.write_timeseries(name, *, unit, t, series, description)` | 時系列を `<name のドット以降>.json` に書いて登録。NaN は null になる |
| `ctx.write_json(kind, name, path, value, description, *, schema=None)` | JSON を書いて登録。`schema` に `"report"` `"faceparts"` などを渡すと契約で検証する |
| `ctx.write_text(kind, name, path, text, media_type, description)` | 文字のファイル（Markdown など）を書いて登録 |
| `ctx.model(name, version, *, license, source)` | 使ったモデルの記録 |
| `fd_common.video.iter_frames(path, start=0, stop=None, step=1)` | `Frame(index, t, rgb)` を順に返す。**画素を読む唯一の方法** |
| `fd_common.video.read_meta(path)` | 動画の情報（`frameCount` `durationSec` `fps` `width` `height` `hasAudio` `videoCodec` `bitrateKbps`） |
| `fd_common.heavy.heavy_lock()` | 重い推論を排他にする文脈管理。モデルの読み込みから推論の終わりまでを囲む |
| `fd_common.facemesh` | 顔の点の番号の正本。`BLENDSHAPE_NAMES`（52 個の並び）、`IRIS_LEFT` / `IRIS_RIGHT`（`center` と `ring`。`ring[0]` と `ring[2]` が横の両端）、`KEYPOINT_LANDMARKS`（§10 の特徴点 → 点の番号）、`AUX_LANDMARKS`（寸法の計算用の補助の点）、`named_points(points)`、`measure_keypoints(key, aux)`（§10 の全寸法の定義）、`canonical_points()`（標準の顔の形。mm、§10 の座標系） |
| `fd_common.synthetic` | 合成データ。`Scenario`（台本。`yaw` `pitch` `roll` `jaw_open` `blink` `present` をフレームごとに持つ。`scale_x` で対象者の左半分だけ横に伸ばせる）、`default_scenario()`、`build_facetrack(scenario)`、`rotation(yaw, pitch, roll)`、`expected_measurements()`、`write_pulse_video(path, scenario)`、`read_wav` / `write_wav` |
| `fd_common.testing.synthetic_job(tmp_path, *, scopes=全項目, scenario=None, audio=None, video=False, language="auto")` | 合成の前処理出力を持つジョブのディレクトリを作って返す（前処理の `result.json` 付き）。`video=True` で台本に対応する動画も書く |
| `fd_common.testing.fixture_job(tmp_path)` | `fixtures/job-synthetic`（全段階の結果が揃ったジョブ）を写して返す |
| `fd_common.testing.set_stage_result(job_dir, stage, result)` | 他の段階の `result.json` を置く・消す（`None`） |
| `fd_common.testing.run_main(stage, main, job_dir)` | 試験から段階を実行し、結果の dict を返す |

`run_stage` の動作（全段階共通。自分で実装しない）:

- 同意項目が足りなければ `skipped`（`scope_missing`）、必須の入力（§3）の段階が `ok` でなければ `skipped`（`dependency_failed`）にして、`main` を呼ばない。
- 読み書きの場所は `--job-dir` で渡されたディレクトリ（`manifest.json` の `jobDir` は記録用）。
- `detail` / `data` に JSON にできない値（set、bytes など）を入れると、`failed`（`invalid_result`）になる。
- `main` が例外を投げたら、`failed`（`crashed`、`message` に例外の型と文）の `result.json` を書いて終了コード 0 で終わる（スタックトレースは標準エラー）。
- 結果が契約に合わなければ `failed`（`invalid_result`）に置き換える。
- SIGTERM を受けたら、`result.json` を書かずに終了コード 143 で終わる。
- `ctx.dep_result(stage)` は、相手が `ok` のときだけ dict を返す。任意の入力（§3 の「あれば使う入力」）は、これが `None` かどうかで分岐する。

---

## §12 設定値と試験データ

### 環境変数（`api/app/env.ts`、F0。既定値は `api/config/appDefaults.ts`）

| 変数 | 既定値 | 用途 |
| --- | --- | --- |
| `DATA_DIR` | `data` | 実行時のデータの置き場 |
| `WORKER_TOKEN` | 開発用の既定値（本番では 32 文字以上が必須） | 内部 API の認証 |
| `MAX_UPLOAD_BYTES` | 524288000（500MB） | アップロードの上限 |
| `MAX_VIDEO_SECONDS` | 600 | 動画の長さの上限 |
| `FFPROBE_PATH` / `FFMPEG_PATH` | `ffprobe` / `ffmpeg` | |
| `API_URL`（ランナー） | `http://127.0.0.1:5173` | ランナーが呼ぶ API |
| `FD_MODEL_API_URL`（解析段階 `speech`・`report`） | なし | 利用者が同じ PC で動かす OpenAI 互換のモデル API の基点。localhost だけを受け付ける。未指定なら文字起こしは `model_unavailable`、説明文は作らない |
| `FD_ASR_MODEL` / `FD_VLM_MODEL` | なし | API に渡す文字起こし・画像言語モデルの名前 |
| `FD_MODEL_API_KEY` / `FD_MODEL_API_TIMEOUT` | なし / 300 | 任意。API のキーと 1 回の待ち時間（秒） |

`AppEnv` には `dataDir`、`workerToken`、`maxUploadBytes`、`maxVideoSeconds`、`ffprobePath`、`ffmpegPath` として入る。

### 合成の試験データ（`fixtures/`、F0。人物は映っていない）

| パス | 内容 | 期待値 |
| --- | --- | --- |
| `fixtures/video/testsrc-2s.mp4` | ffmpeg のテストパターン。2 秒、30fps、音声付き | — |
| `fixtures/video/pulse-72bpm-20s.mp4` | 肌色の矩形の色が 1.2Hz で微小に変わり、下部の帯が 0.25Hz で上下する。20 秒、30fps | 心拍 72bpm、呼吸 15 回/分 |
| `fixtures/audio/say-en.wav` / `say-ja.wav` | 文面を読み上げた発話（16kHz モノラル）。音声は利用者が用意し、`fixtures:build -- --speech-en/--speech-ja` で取り込む。英語は 4 秒以内 | `fixtures/audio/expected.json` に文面 |
| `fixtures/job-synthetic/` | 全段階（人種の推定を除く 9 段階）の `result.json` と成果物が揃ったジョブ。前処理の出力は合成: 顔の点は MediaPipe の標準の顔の形（虹彩の直径 11.7mm）を、既知の向きに回して平行投影したもの。台本は `EXPECTED.md`（正面で静止 → 左右に 30 度 → 発話 → 顔なし、決まった時刻の瞬目）。音声は `say-en.wav` を 15 秒の位置に置いたもので、口の開きは音声の大きさに同期。各段階の `result.json` は**見本の値**（契約どおりの形。画面と所見レポートの試験用）で、実際の推定結果ではない | `EXPECTED.md`、機械が読む版は `expected.json`（寸法と特徴点の正解、発話、心拍など） |

実物の動画を使う試験は `data/samples/self.mp4`（第1波）と `data/samples/job-self/`（第2波。前処理の実出力）を使う。無ければスキップする。

---

## §13 試験の道具（F0）

### サーバー側（TypeScript）

Vitest は Node で動く。DB を使う試験は、**mock を作らず、本物の SQLite（メモリ上）を使う**。

| 道具 | 内容 |
| --- | --- |
| `api/test/test-db.ts` | `createTestDb()` が、全マイグレーションを適用した `{ client, db, close }` を返す。`client` はサービスに渡す `AppDatabaseClient`。`db` は試験の準備と確認のための直接の入口。`insertTestUser(testDb, id?)`、`TEST_OWNER_ID`、`OTHER_OWNER_ID` |
| `api/test/test-env.ts` | `createTestEnv(overrides?)` が、一時ディレクトリを `dataDir` にした `{ env, cleanup }` を返す |
| `api/test/route-app.ts` | `createRouteTestApp(route, { userId?, basePath? })`。ログイン済みの利用者と、本体と同じエラーの変換が付いた Hono。`userId: null` で未ログイン |

DB の書き方の約束（本番の bun:sqlite と、試験の差し替えの両方で同じに動く書き方）:

- 読み取りは `client.read`、書き込みは `client.write.execute((db) => …)` の中だけ。
- 問い合わせは `await` する（`await db.select()…`、`await db.insert()…`）。
- **複数の書き込みを1つにまとめる場合は、同期のトランザクションを使う**: `client.write.execute((db) => db.transaction((tx) => { tx.insert(…).values(…).run(); tx.update(…).set(…).where(…).run(); }))`。コールバックを `async` にしない（bun:sqlite のトランザクションは同期で、`await` をまたぐと途中で確定してしまう）。トランザクションの中の読み取りは `.get()` / `.all()` を使う。
- **`client.write.execute` の中で `client.read` を使わない。** 本番は書き込み用と読み取り専用の接続が別で、未確定の書き込みは `client.read` から見えない（試験の DB は接続が1つなので、試験では気づけない）。書き込みの中の読み取りは、渡された `db` / `tx` を使う。
- 外部キーの連鎖削除は有効（`createTestDb` も本番も `PRAGMA foreign_keys = ON`）。

ルートは F0 が実装済みで、入力の形式違反（JSON の形、必須の項目）は `zValidator` が **400** を返す。業務上の規則の違反は、サービスが `HttpError` で契約の状態コードを返す。SSE（14 番）は、変化が無い間 15 秒ごとに `: ping` を送る。

### サーバー側の共通関数（`api/lib`。自分で作り直さない）

| 関数 | 内容 |
| --- | --- |
| `requireOwnedVideo(client, ownerId, videoId)`、`requireOwnedJob(client, ownerId, jobId)`（`ownership.ts`） | **所有者の確認の唯一の入口。** 行を返す。存在しない場合も他人のものの場合も `HttpError(404)`。動画・ジョブを ID で受け取るサービスのメソッドは、最初にこれを呼ぶ |
| `writeStreamLimited(stream, destPath, maxBytes)`（`upload.ts`） | 本文を上限つきでファイルに書き、`{ sizeBytes, sha256 }` を返す。超えたら書きかけを消して 413 `too_large`。既にあるファイルには書かない。動画（`env.maxUploadBytes`）と同意の証拠（10MB）の両方で使う |
| `createStorage(env.dataDir)`（`storage.ts`） | 保存先のパス。ID は UUID、拡張子は英小文字と数字 1〜8 文字だけを受け付ける（それ以外は例外）。**拡張子は、ファイル名からではなく、検査済みの `Content-Type` から決める** |
| `resolveInside`、`sliceFile`、`fileResponse`（`files.ts`） | 範囲外に出ないパスの解決と、Range つきの応答 |

段階の結果（18〜21 番で受け取るもの）は、スキーマが次も検査する: 指標・区間・成果物の名前がその段階のものであること、指標の単位と成果物の種類が §6 の表どおりであること、`status` が `ok` のとき `reason` が null で、それ以外のとき null でないこと。

### 画面側（TSX）

- データ取得は `web/src/data`（`import { … } from "../../data"` など、入口は `index.ts`）だけを使う。失敗は `ApiStatusError`（`status` と、サーバーの `message`）。
- `@shared/…`、`@/…` の別名は、型だけでなく実行時の import にも使える（Vite と Vitest の両方に設定済み）。
- 試験は `web/test/render-with-providers.tsx` の `renderWithProviders` を使い、`fetch` を `vi.stubGlobal` で差し替える（`web/src/data/data.test.tsx` が見本）。データ取得の hook を mock するより、`fetch` を差し替える方を選ぶ。

### Python

- 網羅率の対象から、`model_*.py` と `if __name__ == "__main__":` の行は外れる（各 `pyproject.toml` に設定済み）。
- 親が全体を確かめるコマンド: `bun run verify`（TS）、`bun run verify:python`（共通ライブラリと全段階）。coder は実行しない。
