# U6 顔パーツの詳細分析の画面（第2波・TSX）

## 目的
顔パーツの計測結果（寸法・特徴点・色・参照画像）を表示し、web-blender の CLI でのモデリングに渡すファイルをダウンロードできるようにする。**3D の表示はしない**（3D は web-blender の担当）。

## 最初に読むもの
- 契約書 §6（`faceparts.*` の指標と成果物）、**§10（`spec.json` の全項目、座標系、特徴点の名前、説明書）**、§9（URL、データ取得、汎用部品）
- `shared/schemas/faceparts.schema.ts`（F0）
- `web/src/components/analysis/`（W2）、`web/src/data/analyses.ts`
- `fixtures/job-synthetic/stages/faceparts/`（`result.json`、`spec.json`、`modeling-brief.md`）

## F0 で用意済みのもの（契約書 §13）
- 自分の view・部品の雛形（見出しだけ）が置いてある。名前と props を変えずに、中身を実装に置き換える。
- データ取得は `web/src/data`（入口は `index.ts`）の関数と hook だけを使う。`fetch` を直接書かない。失敗は `ApiStatusError`（`status`、`message`）で届く。
- 試験は `renderWithProviders` と、`fetch` の差し替え（`vi.stubGlobal`）で書く。見本は `web/src/data/data.test.tsx` と `web/src/analysis-pages.test.tsx`。

## 書いてよい場所
`web/src/domains/faceparts/**`、`web/src/views/faceparts-view.tsx`、`web/src/views/faceparts-view.test.tsx`

## 実装内容

`FacePartsView({ jobId })`。`useResultsQuery(jobId)` で段階の結果を取り、`findArtifact(results, "faceparts.spec")` の `path` を使って `useArtifactJson(jobId, "faceparts", path, facePartsSpecSchema)` で計測結果を取得する。

| ファイル | 内容 |
| --- | --- |
| `views/faceparts-view.tsx` | ページ |
| `domains/faceparts/summary-section.tsx` | 全体（顔の形、高さ・幅、縦の比、縮尺、使ったフレーム数） |
| `domains/faceparts/part-table.tsx` | パーツごとの寸法の表 |
| `domains/faceparts/keypoint-table.tsx` | 特徴点の座標の表 |
| `domains/faceparts/face-diagram.tsx` | 特徴点を正面から見た図（SVG） |
| `domains/faceparts/reference-images.tsx` | 確認用画像と参照画像 |
| `domains/faceparts/export-panel.tsx` | ダウンロードと、web-blender での使い方 |
| `domains/faceparts/view-model.ts` | 計測結果 → 表の行、図の座標（純粋な関数） |
| `domains/faceparts/labels.ts` | 項目・特徴点・顔の形・単位の日本語名 |

### ページの構成
1. 固定文: 「動画から推定した参考値です。縮尺は虹彩の直径（11.7mm）を基準にしており、全体に ±5% 程度の誤差があります。奥行きの寸法は精度が低くなります。」
2. **全体**: 顔の形（日本語名）、高さ、幅、幅 ÷ 高さ、縦の比（額・鼻・口元を、3 色ではなく長さの比が分かる帯と数値で）、縮尺の信頼度、使ったフレーム数と向きの範囲。
3. **図**（`face-diagram`）: 特徴点を x・y で描く（+x が対象者の左なので、**図の右側が対象者の左**。「正面から見た図」と明記し、左右の表示を付ける）。主な寸法（顔の幅・高さ、瞳孔間、鼻の長さと幅、口の幅）を線と数値で。点にマウスを載せる・フォーカスすると、名前と座標を表示。
4. **パーツごとの表**: 目、眉、鼻、口、あご、左右差。列: 項目、値、単位、信頼度（`ConfidenceBadge`）、ばらつき（`sd`）。左右がある項目は「左」「右」を並べる。値が `null` は「—」。信頼度が 0.5 未満の行に印（文字つき）。
5. **色**: 肌・髪・瞳・唇の色見本と 16 進の値。`null` の項目は「外見の解析結果がありません」。
6. **特徴点の座標**: 名前（日本語名と識別子）、x、y、z（mm、小数 1 桁）。折りたたみ。CSV としてコピーするボタン。
7. **画像**: 計測の確認用画像（`faceparts.overlay`）、正面の参照画像、横の参照画像（あれば）。
8. **書き出し**（`export-panel`）:
   - ダウンロード: 計測結果（`spec.json`）、モデリング用の説明書（`modeling-brief.md`）、参照画像。`artifactUrl` を `href` にした `<a download>`。
   - 説明書の内容を表示（Markdown を整形せず、等幅の文字でそのまま。コピーのボタンつき）。説明書は `fetch` ではなく、F0 の `useArtifactText(jobId, stage, path)` で取得する（無ければ親に報告する）。
   - web-blender での使い方（固定文）:
     1. 「web-blender（Forma Studio）を起動し、モデルを開きます。」
     2. 「`bun run wb scene` で、現在の原稿と版の番号を確認します。」
     3. 「ダウンロードした説明書と計測結果を渡し、寸法に合わせて原稿を編集します（LLM に依頼する場合は、説明書をそのまま渡せます）。」
     4. 「`bun run wb propose <原稿> --base <版>` で候補を作り、確認して採用します。」
     5. 「`bun run wb export <出力先> --revision <版>` で GLB を取り出します。」
   - 注記: 「このアプリは顔パーツの分析までを行います。3D モデルの作成と表示は web-blender で行います。」

### 状態ごとの表示
- ジョブの `scopes` に `faceparts` が無い: 「顔パーツの詳細分析は、解析の対象に含まれていません」。
- 段階が `ok` でない: `StageNotice`（例: 正面・無表情のフレームが足りない）。その場合、撮り方の案内を添える: 「正面を向き、表情を変えずに 5 秒ほど静止した場面を含めてください。」

## 落とし穴
- **左右の表示を取り違えない。** データの `left` は対象者の左。正面から見た図では右側に描かれる。表の見出しは「左（本人から見て）」「右（本人から見て）」とする。
- 図の y は上が正（SVG は下が正）。反転を `view-model.ts` の 1 か所で行い、試験する。
- 単位: `mm` は小数 1 桁、`deg` は小数 1 桁に「°」、`ratio` は小数 2 桁（縦の比は %）。
- 計測結果の取得は、段階が `ok` のときだけ行う（`enabled`）。
- 参照画像は本人の顔。`<img>` には `alt`（「正面の参照画像」）を付け、画像を外部に送る機能（共有ボタンなど）を作らない。
- `useArtifactJson` はスキーマで検証する。検証に失敗した場合は、エラーの案内を出す（画面を落とさない）。
- 項目の日本語名は `labels.ts` に表で持ち、`spec.json` の全項目と特徴点の全名前を網羅する（スキーマから機械的に確かめる試験を書く）。
- ここで寸法の再計算や独自の判定（「目が大きい」など）をしない。値を表示するだけ。

## 受け入れ条件
`bun scripts/wp-check.ts U6` が成功し、次の試験がある（hook は偽物、`fixtures/job-synthetic` の `spec.json` を使う）。

1. 全体の値（顔の形の日本語名、高さ、幅、縦の比）が表示される。
2. パーツごとの表に、`spec.json` の全項目が出る（項目数をスキーマから数えて一致を確かめる）。`null` は「—」、信頼度 0.5 未満の行に印。
3. 図: 対象者の左目の点が、図の右半分にある。眉が目より上にある。主な寸法の数値が表示される。
4. 書式: mm・度・比の丸め。
5. 色: 値があるときの見本と 16 進、`null` のときの案内。
6. 特徴点の表に全名前が出る。CSV の文字列が期待どおり。
7. ダウンロードのリンクの `href` が `artifactUrl` の値で、`download` 属性がある。横の参照画像が無いとき、そのリンクと画像が無い。
8. 使い方の 5 つの手順と、注記が表示される。
9. 同意項目なし、段階が `skipped` のときの表示。そのとき計測結果の取得が行われない。
10. 計測結果が形式違反のとき、エラーの案内が出て落ちない。
11. `labels.ts` が、全項目・全特徴点・全顔の形を網羅している。
