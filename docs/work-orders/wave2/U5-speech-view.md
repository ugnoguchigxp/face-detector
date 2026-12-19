# U5 発話の画面（第2波・TSX）

## 目的
発話内容（音声認識）、声の調子、口の動きと読唇の結果を、動画と同期した時間軸で表示する。

## 最初に読むもの
- 契約書 §6（`speech.*`、`voice.*`、`lipsync.*` の指標・区間・成果物）、§9（データ取得、取り出し関数、汎用部品）
- `web/src/components/analysis/`（W2）、`web/src/data/analyses.ts`、`shared/schemas/result-select.ts`
- `fixtures/job-synthetic/stages/{speech,voice,lipsync}/result.json`

## F0 で用意済みのもの（契約書 §13）
- 自分の view・部品の雛形（見出しだけ）が置いてある。名前と props を変えずに、中身を実装に置き換える。
- データ取得は `web/src/data`（入口は `index.ts`）の関数と hook だけを使う。`fetch` を直接書かない。失敗は `ApiStatusError`（`status`、`message`）で届く。
- 試験は `renderWithProviders` と、`fetch` の差し替え（`vi.stubGlobal`）で書く。見本は `web/src/data/data.test.tsx` と `web/src/analysis-pages.test.tsx`。

## 書いてよい場所
`web/src/domains/speech/**`、`web/src/views/speech-view.tsx`、`web/src/views/speech-view.test.tsx`

## 実装内容

`SpeechView({ jobId })`。

| ファイル | 内容 |
| --- | --- |
| `views/speech-view.tsx` | ページ。左に動画、右に文字起こし、下に時間軸と図 |
| `domains/speech/transcript-panel.tsx` | 文字起こし（発話の一覧） |
| `domains/speech/transcript-model.ts` | 区間 → 表示用の行、現在の発話・語の判定、読唇との対応づけ（純粋な関数） |
| `domains/speech/speech-timeline.tsx` | 時間軸（発話、音声と口の動きが重なる区間、声の感情、読唇） |
| `domains/speech/voice-section.tsx` | 声の調子 |
| `domains/speech/lipsync-section.tsx` | 口の動きと読唇 |
| `domains/speech/labels.ts` | 分類・状態の日本語名 |

### 文字起こし
- `speech.utterance` を時刻順に並べる。各行: 開始時刻（`m:ss`）、文、信頼度（低いものは印）。
- 行をクリックすると動画がその時刻へ。再生中は、現在の発話の行を強調し、表示範囲に入るよう自動でスクロールする（利用者が手でスクロールした直後の 3 秒間は自動スクロールしない）。
- 現在の語の強調: `speech.word` のうち、現在の時刻を含む語を、その発話の文の中で強調する。語と文の対応は、発話の区間に含まれる語を順に並べて作る（`transcript-model.ts`）。語を連結した文字列が発話の文と一致しない場合は、語の強調をやめて文だけを表示する（落とさない）。
- 上部に: 言語、語数（または文字数）、話す速さ、動画全体に占める検出発話の割合（`MetricCard`）。
- 文字起こしの全文をコピーするボタン（時刻つき / なし）。

### 時間軸（`SegmentTimeline`）
行: 「発話」（`speech.utterance`）、「音声と口の動きが重なる区間」（`lipsync.speaking`）、「声の感情」（`voice.emotion`。分類の日本語名）、「読唇」（`lipsync.utterance`。あるときだけ）。`useMediaClock()` の `clock` を動画と共有する。

### 声の調子
カード: 声の高さの中央値（Hz。ばらつきは半音）、間の割合（%）、声の感情（最も多い分類）。図: 声の高さと音量（`voice.pitch`）。注意書き「声の調子の分類であり、内面の感情を示すものではありません」。

### 口の動きと読唇
- カード: 音声と映像のずれ（ms。「音声が遅れている / 進んでいる」を言葉で添える。**正 = 音声が遅れている**）、同期の信頼度、抽出音声と口の動きの一致率。音声の抽出条件と、話者を識別できないことを添える。旧方式の値は旧方式と表示する。
- 図: 口の動きと音声の大きさ（`lipsync.mouth_audio`）を重ねて表示。
- 一致率が 0.5 未満のときは、音声と口の動きが重なる時間が少ない旨を表示する。
- 読唇（`lipsync.vsr_state`）:

| 状態 | 表示 |
| --- | --- |
| `ok` | 「実験的な機能」の表示つきで、音声認識の文と読唇の文を、時間帯の重なりで対応づけて左右に並べる。語の単位で違いを強調する。`detail.werVsAsr` があれば一致率として表示 |
| `unsupported_language` | 「読唇は英語にだけ対応しています」 |
| `low_quality` | 「口元が小さい、または横を向いている時間が長いため、読唇を行いませんでした」 |
| `model_unavailable` | 「読唇のモデルが用意されていません」 |

### 状態ごとの表示
- `speech` が `skipped`（`no_audio`、`no_speech`）: 文字起こしの場所に `StageNotice`。声の調子と口の動きは、それぞれの段階の状態に従う（音声が無くても、読唇だけ結果があることがある）。
- ジョブの `scopes` に `speech` が無い: ページ全体を「発話の解析は、解析の対象に含まれていません」にする。
- `voice` は `speech` と `expression` の両方が要る。無ければ、声の調子の場所に「声の調子の解析には、発話と表情の両方の同意が必要です」。

## 落とし穴
- 発話が数百行になることがある。行の高さを一定にし、強調の切り替えで全行を描き直さない（現在の行の番号だけを状態に持つ）。
- 現在の発話の判定は、毎フレームの線形探索にしない（時刻順なので二分探索）。
- 自動スクロールは `scrollIntoView({ block: "nearest" })`。jsdom には無いので、存在を確かめてから呼ぶ。
- 文と語の違いの強調（読唇の比較）は、語の単位の最長共通部分列で行う。純粋な関数にして試験する。大文字小文字と記号の違いは無視する。
- 読唇の文は誤りが多い。「実験的」と「誤りを含みます」を必ず表示し、音声認識の文より目立たせない。
- 文字起こしの文面を `console.log` に出さない。
- コピーは `navigator.clipboard.writeText`。使えない環境では、ボタンを出さない。

## 受け入れ条件
`bun scripts/wp-check.ts U5` が成功し、次の試験がある（hook は偽物、`fixtures/job-synthetic` の結果を使う）。

1. 発話が時刻順に並び、行のクリックで `clock.seek(t0)` が呼ばれる。
2. 現在の時刻に応じて、強調される行と語が変わる（発話の間の無音では、どの行も強調されない）。
3. 語と文が対応しない発話で、語の強調が無効になり、文は表示される。
4. 時間軸の4行。読唇の区間が無いとき、その行が無い。
5. ずれの表示: +120 → 「音声が約 120ms 遅れています」、−80 → 「進んでいます」、値なし → 理由。
6. 読唇の4状態の表示。`ok` のとき、対応づけと違いの強調（最長共通部分列の試験を含む）。
7. 状態ごとの表示: 音声なし、発話なし、同意項目なし、`voice` の条件。
8. 話している割合が低いときの案内。
9. コピーされる文字列（時刻つき / なし）。
10. 注意書き（声の調子、読唇）が表示される。
