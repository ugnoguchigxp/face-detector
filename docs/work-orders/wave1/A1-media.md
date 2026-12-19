# A1 動画の保存と消去（第1波・TS）

## 目的
アップロードされた動画を保存し、一覧・取得・配信・**完全な消去**を行う `MediaService` を実装する。

## 最初に読むもの
- 契約書 §1（置き場）、§7（DB）、§8（1〜5 番、`MediaService`、`FileSlice`）、§12（設定値）
- `api/modules/auth/auth.service.ts`（サービスの書き方、DB の読み書きの作法の手本）
- `api/routes/videos.route.ts`（F0。あなたのサービスを呼ぶ側）、`api/lib/storage.ts`、`api/lib/files.ts`

## F0 で用意済みのもの（契約書 §13）
- ルート（`api/routes/*.route.ts`）と、その試験の土台（偽のサービスを使った形式の試験）は F0 が書いてある。あなたは `api/modules/<自分>/index.ts` の雛形を実装に置き換える。`create…Service` の名前と必須の引数は変えない。
- 自分の所有範囲にあるルートの試験ファイルには、**実物のサービスを使った試験を追記する**（F0 が書いた試験は消さない）。未ログインで 401 になることは、`createRouteTestApp(route, { userId: null })` で確かめる。
- 所有者の確認は `requireOwnedVideo`、本文の保存は `writeStreamLimited`（上限は `env.maxUploadBytes`）、パスは `createStorage` を使う（契約書 §13「サーバー側の共通関数」）。拡張子は `Content-Type` から決める。
- DB は `createTestDb()`、設定は `createTestEnv()` を使う。DB を mock しない。複数の書き込みは同期のトランザクションでまとめる（契約書 §13 の書き方）。

## 書いてよい場所
`api/modules/media/**`（`types.ts` を除く）、`api/routes/videos.route.test.ts`

## 実装内容

`createMediaService({ db, env, jobs }, options?)` が `MediaService` を返す。`options` は試験用の差し替え（`probe`、`now`、`newId`、`sleep`）。

| メソッド | 動作 |
| --- | --- |
| `create` | ① `mediaType` が `video/mp4`・`video/quicktime`・`video/webm` 以外なら 415 `unsupported_type`。② 新しい ID を作り、`data/videos/<id>/source.<拡張子>` へ**ストリームのまま**書き込む（全体をメモリに載せない）。書きながらバイト数と SHA-256 を計算し、`maxUploadBytes` を超えた時点で中断して 413 `too_large`。③ `ffprobe` で情報を取る。映像ストリームが無ければ 422 `not_a_video`、長さが `maxVideoSeconds` を超えたら 422 `too_long`。④ `videos` に行を挿入。**②以降のどこで失敗しても、書きかけのディレクトリを消す** |
| `list` / `get` | 所有者のものだけ。`get` は他人のもの・存在しないものを 404 |
| `openFile` | 所有を確認し、`parseRange` で範囲を解釈して `FileSlice` を返す |
| `erase` | 下記の手順 |

拡張子は `mediaType` から決める（mp4 / mov / webm）。利用者が送ったファイル名は `originalName` として DB に保存するだけで、**パスには使わない**。

`ffprobe` の呼び出し: `ffprobe -v error -print_format json -show_format -show_streams <path>` を子プロセスで実行する関数を `probe.ts` に置き、JSON の解釈（長さ、fps、表示上の幅と高さ、音声の有無）は純粋な関数に分けて試験する。fps は `avg_frame_rate`（`"30000/1001"` の形）から計算する。回転（`side_data_list` の `rotation`、または `tags.rotate`）が ±90 のときは幅と高さを入れ替える。

### 消去の手順（`erase`）

1. 所有を確認（他人のものは 404）。
2. `jobs.cancelAllForVideo(videoId)` を呼ぶ。
3. `jobs.hasRunningForVideo(videoId)` が偽になるまで、0.5 秒おきに最大 30 秒待つ。まだ実行中なら 409 `job_running`（何も消さない）。
4. `data/videos/<id>` を `data/trash/<id>-<時刻>` に移動する（同じディスク上の移動なので一瞬で終わる）。
5. 書き込みトランザクション1つの中で、`erasure_log` に挿入（同意があれば `policyVersion`・`scopes`・`grantedAt` を写す。氏名とファイル名は入れない）し、`videos` の行を削除する（同意・ジョブ・段階・成果物は外部キーの連鎖で消える）。
6. トランザクションが失敗したら、4 で移動したディレクトリを元に戻してからエラーを投げる。
7. 成功したら `data/trash/<id>-<時刻>` を再帰的に削除する。削除に失敗した場合は、構造化ログに記録してエラーを投げる（DB 上は消去済み。`sweepTrash()` を公開し、次回の `erase` の最初に残りを掃除する）。

## 落とし穴
- `c.req.raw.body` は一度しか読めない。ルートは既にストリームを渡してくるので、サービス側で `formData()` や `arrayBuffer()` を呼ばない。
- Bun のファイル書き込みは `Bun.file(path).writer()` を使い、チャンクごとに `write` → 最後に `end()`。エラー時に `end()` を忘れるとファイルが開いたままになる。
- SQLite の外部キー連鎖は、接続で外部キーが有効なときだけ働く（hono-standard は有効にしている）。**試験で実際に子の行が消えることを確かめる。**
- `erasure_log` に個人を特定できる文字列（氏名、元のファイル名、メールアドレス）を入れない。
- `data/` の絶対パスは `env.dataDir` を `path.resolve` したもの。作業ディレクトリに依存した相対パスを DB に保存しない（DB には拡張子だけがあり、パスは `api/lib/storage.ts` で組み立てる）。

## 受け入れ条件
`bun scripts/wp-check.ts A1` が成功し、次の試験がある。

1. 正常なアップロード（`fixtures/video/testsrc-2s.mp4` を実際に `ffprobe` に通す結合試験。`ffprobe` が無い環境ではスキップ）で、行とファイルができ、長さ約 2 秒・30fps・音声ありと記録される。
2. 上限超過（413）、種類違い（415）、映像なし・長すぎ（422）のそれぞれで、**ディレクトリが残らない**。
3. 他人の動画に対する `get`・`openFile`・`erase` が 404。
4. `Range: bytes=0-99` で 100 バイト、範囲外で 416。
5. 消去の後、`videos`・`consents`・`analysis_jobs`・`job_stages`・`artifacts` に該当の行が無く、`data/videos/<id>` が無く、`erasure_log` に1行ある。
6. ジョブが実行中のまま（`hasRunningForVideo` が真を返し続ける偽物）だと 409 で、ファイルも行も残っている。
7. トランザクションが失敗したとき、ディレクトリが元の場所に戻っている。
8. ルートの試験（`videos.route.test.ts`）: 1〜5 番が、未ログインで 401、ログイン済みで契約どおりの状態コードと形を返す（サービスは実物、`probe` は差し替え）。
