# U1 動画一覧・アップロード・録画（第1波・TSX）

## 目的
動画の一覧、ファイルのアップロード、ブラウザでの録画、削除の画面を作る。

## 最初に読むもの
- 契約書 §8（1、2、5 番）、§9（URL、`DeleteVideoButton` の props、データ取得の関数）
- `web/src/data/videos.ts`（F0。`useVideosQuery`、`uploadVideo`、`useUploadVideoMutation`、`useDeleteVideoMutation`）
- `web/src/views/protected-view.tsx`、`web/src/domains/auth/login-domain.tsx`（既存の書き方）、`web/src/components/ui/`

## F0 で用意済みのもの（契約書 §13）
- 自分の view・部品の雛形（見出しだけ）が置いてある。名前と props を変えずに、中身を実装に置き換える。
- データ取得は `web/src/data`（入口は `index.ts`）の関数と hook だけを使う。`fetch` を直接書かない。失敗は `ApiStatusError`（`status`、`message`）で届く。
- 試験は `renderWithProviders` と、`fetch` の差し替え（`vi.stubGlobal`）で書く。見本は `web/src/data/data.test.tsx` と `web/src/analysis-pages.test.tsx`。

## 書いてよい場所
`web/src/domains/videos/**`、`web/src/views/videos-view.tsx`、`web/src/views/videos-view.test.tsx`

## 実装内容

| ファイル | 内容 |
| --- | --- |
| `views/videos-view.tsx` | ページ。見出し、アップロードの領域、録画の領域、一覧 |
| `domains/videos/video-list.tsx` | 一覧（`components/ui/data-table` を使う）。列: ファイル名、長さ、解像度、音声の有無、登録日時。行から `/videos/$videoId` へ。0 件のときの案内 |
| `domains/videos/upload-panel.tsx` | ファイル選択とドラッグ＆ドロップ。進捗バー、中止、エラー表示 |
| `domains/videos/upload-rules.ts` | 送る前の検査（純粋な関数）: 種類（mp4・mov・webm）、大きさ（500MB 以内）。エラーコード → 日本語 |
| `domains/videos/record-panel.tsx` | 録画の画面（開始、停止、確認再生、撮り直し、この動画を登録） |
| `domains/videos/recorder.browser.ts` | カメラ・マイクの取得と MediaRecorder の操作だけ |
| `domains/videos/record-state.ts` | 録画の状態遷移（純粋な関数）: 待機 → 許可待ち → 準備完了 → 録画中 → 確認 → 送信中 → 完了、および各所からのエラー |
| `domains/videos/delete-video-button.tsx` | `DeleteVideoButton`。確認ダイアログ（`components/ui/dialog`）→ 削除 → `onDeleted()` |
| `domains/videos/format.ts` | 長さ（`m:ss`）、大きさ（MB）、日時の表示（純粋な関数） |

### 文言と注意書き（必ず入れる）
- アップロードと録画の領域に: 「**映っている本人の了承を得た動画だけ**を登録してください。登録後、動画ごとに同意の内容を記録します。」
- 録画の領域に: 「顔が明るく映り、肩まで入るようにしてください。録画中はできるだけ動かずにいると、心拍などの測定が安定します。」
- 削除の確認に: 「動画・同意の記録・解析結果・3D モデルをすべて消去します。元に戻せません。」
- サーバーからのエラーコード（`too_large`、`unsupported_type`、`not_a_video`、`too_long`、`job_running`）ごとの日本語の説明。`job_running` は「解析を停止しています。少し待ってからもう一度お試しください。」

### 録画
- 映像の指定: 幅 1280・高さ 720・30fps を希望値にする。音声あり。
- 形式は `MediaRecorder.isTypeSupported` で `video/mp4` → `video/webm;codecs=vp9,opus` → `video/webm` の順に選ぶ。送るときの `Content-Type` は、選んだ形式の先頭部分（`video/mp4` か `video/webm`）。
- 上限は 10 分。達したら自動で停止する。経過時間を表示する。
- 確認再生は `URL.createObjectURL`。**撮り直し・登録完了・画面を離れるときに、`revokeObjectURL` とカメラの停止（全トラックの `stop()`）を必ず行う。**
- 登録は、録画した Blob を `File` にして `useUploadVideoMutation` に渡す（ファイル名は `recording-<日時>.<拡張子>`）。

## 落とし穴
- `fetch` や `XMLHttpRequest` を直接書かない。送信は `web/src/data/videos.ts` の関数だけを使う。
- 画面を離れてもカメラのランプが点いたまま、がこの種の画面で最も多い不具合。後始末を effect の解除関数に書き、試験で `stop()` が呼ばれることを確かめる。
- カメラの許可が拒否された場合（`NotAllowedError`）と、カメラが無い場合（`NotFoundError`）で、別の案内を出す。
- アップロード中に同じファイルをもう一度選べること、中止の後に進捗が消えること。
- アップロードの成功後、一覧の再取得は hook が行う（F0 の mutation がキャッシュを無効化する）。自分で一覧の状態を持たない。
- 鏡像の表示: 録画中のプレビューは鏡像（CSS の `transform: scaleX(-1)`）にしてよいが、**記録される動画は鏡像にしない**（解析は反転していない映像を前提にしている）。その旨を小さく表示する。

## 受け入れ条件
`bun scripts/wp-check.ts U1` が成功し、次の試験がある（hook と `recorder.browser.ts` は偽物に差し替える）。

1. 一覧: 0 件の案内、複数件の表示、行のリンク先。
2. 送る前の検査: 種類違いと大きすぎるファイルが、送信されずに日本語の理由とともに拒否される。
3. アップロード: 進捗の表示、成功後に進捗が消える、サーバーの各エラーコードの文言、中止。
4. 録画の状態遷移の全経路（許可の拒否、カメラなし、10 分での自動停止、撮り直し）。
5. 後始末: 画面を外したとき、撮り直したときに、カメラの停止と `revokeObjectURL` が呼ばれる。
6. `DeleteVideoButton`: 確認で取り消すと何も起きない。実行すると削除が呼ばれ、成功後に `onDeleted` が呼ばれる。失敗時は文言を出し、`onDeleted` を呼ばない。
7. 注意書きの3つの文が表示されている。
