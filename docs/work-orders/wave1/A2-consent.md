# A2 同意（第1波・TS）

## 目的
動画ごとの同意の記録を扱う `ConsentService` を実装する。**同意の規則をサーバー側で強制する**のがこの作業の中心。

## 最初に読むもの
- 契約書 §2（同意項目と規則）、§7（`consents`）、§8（6〜8 番、`ConsentService`）
- `shared/consent-policy.ts`、`shared/schemas/consent.schema.ts`（F0）
- `api/routes/consents.route.ts`（F0）、`api/modules/auth/auth.service.ts`（書き方の手本）

## F0 で用意済みのもの（契約書 §13）
- ルート（`api/routes/*.route.ts`）と、その試験の土台（偽のサービスを使った形式の試験）は F0 が書いてある。あなたは `api/modules/<自分>/index.ts` の雛形を実装に置き換える。`create…Service` の名前と必須の引数は変えない。
- 自分の所有範囲にあるルートの試験ファイルには、**実物のサービスを使った試験を追記する**（F0 が書いた試験は消さない）。未ログインで 401 になることは、`createRouteTestApp(route, { userId: null })` で確かめる。
- 所有者の確認は `requireOwnedVideo`、証拠の保存は `writeStreamLimited`（上限 10MB）、パスは `createStorage` を使う（契約書 §13「サーバー側の共通関数」）。拡張子は `Content-Type` から決める。
- DB は `createTestDb()`、設定は `createTestEnv()` を使う。DB を mock しない。複数の書き込みは同期のトランザクションでまとめる（契約書 §13 の書き方）。

## 書いてよい場所
`api/modules/consent/**`（`types.ts` を除く）、`api/routes/consents.route.test.ts`

## 実装内容

`createConsentService({ db, env }, options?)`（`options`: `now`、`newId`）。

| メソッド | 動作 |
| --- | --- |
| `policy()` | `CONSENT_POLICY` をそのまま返す |
| `get(ownerId, videoId)` | 動画が存在しない・他人のものなら 404。同意が無ければ `null` |
| `grant(ownerId, videoId, input)` | 動画の所有を確認 → 契約 §2 の規則 1〜4 を検査 → 行を挿入して返す |
| `attachEvidence(ownerId, videoId, file)` | 同意が無ければ 409 `no_consent`。種類が `application/pdf`・`image/jpeg`・`image/png` 以外は 415。10MB を超えたら 413。`data/videos/<videoId>/consent/evidence.<拡張子>` にストリームで保存し、`evidenceExt` を更新。既にあれば置き換える |

規則の検査は、DB に触れない純粋な関数 `validateGrant(input, policyVersion): { ok: true } | { ok: false; status: 409 | 422; code: string }` に分けて、全分岐を試験する。エラーのコード: `policy_version_mismatch`、`ethnicity_requires_appearance`、`external_api_unavailable`、`consent_exists`。

`scopes` は重複を除き、契約 §2 の列挙の順に並べ替えて保存する。

応答の `hasEvidence` は `evidenceExt !== null`。`grantedAt` は ISO 8601 の文字列。

## 落とし穴
- 動画の所有確認は `videos` テーブルを直接読んでよい（`api/db` は共有の境界）。A1 の実装を import しない。
- 「1動画に1件」は、DB の一意制約と、挿入前の確認の両方で守る。**同時に2回送られた場合**も、片方が 409 になること（一意制約違反の例外を 409 に変換する）。
- 撤回のメソッドは無い。撤回はルート（9 番）が `media.erase` を呼ぶことで行われ、同意の行は動画と一緒に消える。あなたのサービスに撤回を足さない。
- `subjectName` は任意の個人情報。ログに出さない。
- 証拠ファイルの名前に、利用者が送った文字列を使わない。

## 受け入れ条件
`bun scripts/wp-check.ts A2` が成功し、次の試験がある。

1. 規則 1〜4 のそれぞれに違反する入力が、決めたコードで拒否される。`attestedByOwner` が `true` でない入力は、スキーマの検証で 400 になる（ルートの試験）。
2. 正常な付与の後、`get` が同じ内容を返し、`scopes` が列挙の順になっている。
3. 他人の動画への `get`・`grant`・`attachEvidence` が 404。
4. 同じ動画に並行して2回 `grant` すると、成功が1つ、409 が1つ。
5. 証拠の保存: 種類違い 415、10MB 超過 413（書きかけのファイルが残らない）、正常時に `hasEvidence` が真になる。
6. ルートの試験（`consents.route.test.ts`）: 6〜8 番が、未ログインで 401、ログイン済みで契約どおり。
