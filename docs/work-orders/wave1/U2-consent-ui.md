# U2 同意の画面（第1波・TSX）

## 目的
動画ごとの同意を記録・確認・撤回する部品 `ConsentPanel` を作る。動画の詳細ページ（F0 の `video-detail-view.tsx`）の中に置かれる。

## 最初に読むもの
- 契約書 §2（同意項目、規則）、§8（6〜9 番）、§9（`ConsentPanel` の props、データ取得の関数）
- `shared/consent-policy.ts`（文面と項目の説明。**画面の文言はここから取る**）
- `web/src/data/consents.ts`、`web/src/data/videos.ts`（F0）
- `web/src/domains/auth/login-domain.tsx`（`react-hook-form` の使い方）、`web/src/components/ui/dialog.tsx`

## F0 で用意済みのもの（契約書 §13）
- 自分の view・部品の雛形（見出しだけ）が置いてある。名前と props を変えずに、中身を実装に置き換える。
- データ取得は `web/src/data`（入口は `index.ts`）の関数と hook だけを使う。`fetch` を直接書かない。失敗は `ApiStatusError`（`status`、`message`）で届く。
- 試験は `renderWithProviders` と、`fetch` の差し替え（`vi.stubGlobal`）で書く。見本は `web/src/data/data.test.tsx` と `web/src/analysis-pages.test.tsx`。

## 書いてよい場所
`web/src/domains/consent/**`

## 実装内容

`ConsentPanel({ videoId })` は、`useVideoQuery(videoId)` の `consent` の有無で表示を切り替える。

| ファイル | 内容 |
| --- | --- |
| `consent-panel.tsx` | 切り替え（未同意 → フォーム、同意済み → 要約） |
| `consent-form.tsx` | 同意の入力フォーム |
| `consent-form-rules.ts` | フォームの規則（純粋な関数） |
| `subject-picker.tsx` | 動画の1コマ上で対象者の顔をクリックして指定する部品 |
| `subject-picker-math.ts` | クリック位置 → 0〜1 の座標（純粋な関数） |
| `consent-summary.tsx` | 同意済みの内容の表示、証拠の追加、撤回 |
| `consent-text.ts` | 取得方法の日本語名、エラーコード → 日本語 |

### フォーム（未同意のとき）
1. 同意文面（`CONSENT_POLICY` の本文）を表示する。
2. 項目のチェックボックス（題と説明は `CONSENT_POLICY.scopes` から）。**初期状態はすべて未選択。**
   - `ethnicity` は、`appearance` が選ばれていないと選べない。`appearance` を外したら `ethnicity` も外れる。説明に「見た目からの推定で、精度に偏りがあります」を含む（文面は policy 側にある）。
   - `external_api` は選べない状態で表示し、「今回の版では外部に送信しません」と添える。
3. 取得方法（本人が操作 / 書面 / 動画内の口頭同意）の選択。書面を選ぶと「登録後に証拠のファイルを追加してください。追加するまで解析は開始できません」と表示。
4. 対象者の名前（任意）。
5. 対象者の指定（任意）: `subject-picker`。動画（`videoFileUrl(videoId)`）を表示し、シークバーで時刻を選び、顔をクリックすると印が付く。「複数の人が映っている場合は必ず指定してください」と案内。取り消しもできる。
6. 申告のチェックボックス: 「映っている本人から、上で選んだ項目について了承を得ました」。**これが入るまで送信ボタンは押せない。**
7. 送信 → `useGrantConsentMutation`。`policyVersion` は `CONSENT_POLICY.version`、`attestedByOwner: true`。

### 要約（同意済みのとき）
- 同意した項目、取得方法、日時、版、対象者の指定の有無、証拠の有無。
- 取得方法が書面で証拠が無いとき、目立つ案内と、証拠の追加（`useUploadEvidenceMutation`。PDF・JPEG・PNG、10MB 以内。送る前に検査）。
- **同意を撤回**: 確認ダイアログ「同意を撤回すると、この動画・解析結果・3D モデルをすべて消去します。元に戻せません。」→ `useWithdrawConsentMutation` → 成功後は `/videos` へ移動。
- 項目を変えたい場合の案内: 「項目を変更するには、いったん撤回して動画を登録し直してください。」

### 対象者の指定（`subject-picker`）
- 動画は画面上で縮小・余白付きで表示されることがある。クリック位置は、**実際に映像が描かれている矩形**に対する割合に直す（要素の矩形ではない）。映像の矩形は、要素の大きさと `videoWidth`・`videoHeight` から計算する（`object-fit: contain` を前提）。映像の外をクリックした場合は無視する。
- 値は `{ t: 現在の再生位置（秒）, x, y }`。

## 落とし穴
- 文面や項目の説明を、部品の中に書き写さない。`shared/consent-policy.ts` を参照する（文面の版と表示がずれるのを防ぐ）。
- サーバーも同じ規則を検査する（A2）。画面の検査は使いやすさのためで、サーバーのエラー（409 `consent_exists`、422 の各コード）も日本語で表示できるようにする。
- 送信中の二重送信を防ぐ（ボタンを無効にする）。
- 撤回の成功後、`useVideoQuery` はもう 404 になる。移動してから再取得が走るようにする（F0 の mutation がキャッシュを片付ける。自分で `refetch` しない）。
- 対象者の名前は個人情報。`console.log` に出さない。
- チェックボックスとラジオには、説明文と結び付いたラベルを付ける（読み上げで項目の意味が分かること）。

## 受け入れ条件
`bun scripts/wp-check.ts U2` が成功し、次の試験がある（hook は偽物に差し替える）。

1. 初期状態で全項目が未選択、送信ボタンが無効。項目を1つ以上選び、申告にチェックを入れると有効になる。
2. `ethnicity` は `appearance` なしでは選べない。`appearance` を外すと `ethnicity` も外れる。`external_api` は選べない。
3. 送信される値が契約どおり（`policyVersion`、`scopes`、`method`、`attestedByOwner: true`、任意の項目）。
4. 座標の計算: 横長の映像が縦長の枠に入っている場合と、その逆で、映像の四隅のクリックが (0,0)・(1,1) になり、余白のクリックが無視される。
5. サーバーの各エラーコードが日本語で表示される。
6. 要約: 書面で証拠なしのときの案内、証拠の種類と大きさの検査、追加の成功。
7. 撤回: 確認で取り消すと何も起きない。実行すると撤回が呼ばれ、成功後に `/videos` へ移動する。
8. 表示される文面と項目の説明が `CONSENT_POLICY` のものと一致する。
