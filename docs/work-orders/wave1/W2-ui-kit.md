# W2 解析結果の画面部品（第1波・TSX）

## 目的
結果の画面（U4〜U6）が共通で使う、表示専用の部品を作る。データの取得はしない（props で受け取るだけ）。

## 最初に読むもの
- 契約書 §9「解析結果の汎用部品」（props と公開名。**変更禁止**）
- `web/src/components/analysis/types.ts`（F0）
- `web/src/components/ui/`、`web/src/styles.css`（既存の見た目とクラスの付け方に合わせる）
- `web/test/render-with-providers.tsx`（試験の書き方）

## F0 で用意済みのもの
- `web/src/components/analysis/index.ts` が公開する名前の入口で、いまは雛形の `stubs.tsx` を再公開している。実装したら `index.ts` の再公開先を自分のファイルに変え、`stubs.tsx` を消す。公開する名前（契約 §9）は変えない。`types.ts` は変更禁止。

## 書いてよい場所
`web/src/components/analysis/**`（`types.ts` を除く）

## 実装内容

| 部品 | 内容 |
| --- | --- |
| `MetricCard` | 指標1つの表示。`value` が `null` のときは「—」と、`notes` の最初の1件を理由として出す。`confidence` があれば `ConfidenceBadge` を出す。`caption` は小さく下に |
| `ConfidenceBadge` | 信頼度を「高（0.7 以上）」「中（0.4 以上）」「低」の3段階で、数値（小数 2 桁）とともに表示。`null` は「信頼度なし」。色だけで区別しない（文字を必ず出す） |
| `LineChart` | SVG の折れ線。複数系列、欠測（null）で線を切る、縦軸の目盛り（3〜5 本）と単位、横軸は秒。`currentTime` の位置に縦線。クリックとドラッグで `onSeek`。キーボード（左右キーで 1 秒）でも動かせる |
| `SegmentTimeline` | 行ごとに区間を帯で表示。区間をクリックすると `onSeek(t0)`。`currentTime` の縦線。区間には `title` と読み上げ用の名前（ラベルと時刻） |
| `SyncedVideo` / `useMediaClock` | 動画と時刻の共有。`useMediaClock()` が返す `clock` を複数の部品に渡すと、動画の再生位置と図の縦線が連動する |
| `StageNotice` | 段階の状態の説明。`null`（未実行）、`skipped`、`failed` のとき、`message` と理由コードに応じた日本語の案内を出す。`ok` のときは何も出さない |

計算は部品から分けて、純粋な関数として試験する。

| ファイル | 内容 |
| --- | --- |
| `scale.ts` | 値 ↔ 画面座標の変換、目盛りの選び方（きりのよい値）、`yDomain` の自動決定（全系列の最小・最大に 5% の余白。全部 null なら 0〜1） |
| `path.ts` | 系列 → SVG のパス文字列（null で切る）。点が 2,000 を超えたら、画素の列ごとに最小と最大を残して間引く |
| `reason-text.ts` | 理由コード（契約 §6）→ 日本語の説明。全コードを網羅する |
| `media-clock.browser.ts` | `<video>` のイベントを `MediaClock` に結び付ける部分だけ |

### `useMediaClock` の約束
- `bind(element)` で `<video>` を結び付ける（`null` で解除）。`SyncedVideo` が内部で呼ぶ。
- `time` は再生中、`requestAnimationFrame` ごとに更新する（`timeupdate` イベントは 1 秒に 4 回程度しか来ないので、図との同期には粗い）。停止中は更新しない。
- `seek(t)` は 0〜`duration` に切り詰めて動画の位置を変え、`time` もすぐに更新する。
- 動画が結び付いていない間、`seek`・`play`・`pause` は何もしない。

## 落とし穴
- **色だけで意味を伝えない。** 状態や区間の種類は、文字か模様でも分かるようにする。
- `LineChart` の幅は親に合わせる（`viewBox` と `preserveAspectRatio="none"` を使い、文字は SVG の外に HTML で置くと、引き伸ばされても文字が歪まない）。
- 時刻の表示は `m:ss.s`。関数を1つにまとめて全部品で使う。
- jsdom には `ResizeObserver`、`requestAnimationFrame` の実時間、`<video>` の再生が無い。これらに触る部分は `media-clock.browser.ts` に閉じ込め、hook 本体は差し替え可能な形（引数で時計を受け取る）にして試験する。
- 数値の丸め: 表示用の丸めは部品の中で行い、渡された値を書き換えない。
- 利用者に見える文言は日本語。「診断」「異常」などの断定的な語を使わない。

## 受け入れ条件
`bun scripts/wp-check.ts W2` が成功し、次の試験がある。

1. `MetricCard`: 値あり、値なし（理由が出る）、信頼度の3段階。
2. `scale` と `path`: 目盛りがきりのよい値になる、null で線が切れる、全部 null でも落ちない、間引き後も最小と最大が残る。
3. `LineChart`: クリックした位置の時刻で `onSeek` が呼ばれる。左右キーで ±1 秒。`ariaLabel` が付く。
4. `SegmentTimeline`: 区間のクリックで `onSeek(t0)`。長さ 0 の区間や `duration` を超える区間でも落ちない。
5. `StageNotice`: 全理由コードで日本語の説明が出る（`reason-text.ts` が全コードを網羅していることを、列挙型から機械的に確かめる）。
6. `useMediaClock`: 偽の動画要素で、`seek` の切り詰め、未接続時に何もしないこと、`bind(null)` で解除されること。
