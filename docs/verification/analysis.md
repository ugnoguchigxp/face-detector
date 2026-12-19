# 解析結果の検証

## 回帰試験

- `bun run verify:python` は通常試験と Ruff、各プロジェクトのカバレッジを検査する。CI の Python ジョブも同じコマンドを使う。
- `bun run verify:python --heavy` は実モデル試験も実施する。対応する Apple Silicon の Mac を使う。モデルがない場合はダウンロードが発生する。文字起こしと説明文の試験は、モデル API を `FD_MODEL_API_URL`、`FD_ASR_MODEL`、`FD_VLM_MODEL` で指定したときだけ実行し、未指定ならスキップする。既知の英語発話を使う読唇試験には、本人が了承した口元のグレースケール画像列 `data/samples/mouth-en.npy`（25 fps、uint8、形状はフレーム数 × 96 × 96）と、同名の `mouth-en.txt` に正解の英文を用意する。文の信頼度が採用基準以上で、単語誤りがゼロの場合に限り成功。単なる矩形を描いた合成動画の試験は、モデルの登録と読唇結果の棄却を検査する。
- `bun run test:e2e --project=chromium --project=mobile-chromium` はテスト用サーバーを一時起動する。動画登録、健康指標と発話の同意、話者の確認、ジョブ実行、結果表示、撤回とファイル削除を検査する。推論の出力には見本を使う。
- `bun run smoke:pipeline`、`bun run smoke:pipeline --synthetic`、`bun run smoke:pipeline --reject-vitals` はそれぞれ、顔なし、合成の前処理データを使う正常系、成果物欠落で健康指標だけが拒否される場合を検査する。通常の HTTP エラー処理を通り、後続の Python を実行する。実写での精度は別途評価する。
- 成果物欠落の試験では、拒否した健康指標が所見にないこと、受理した発話割合が結果にあること、説明文の音声と映像のずれが受理値と合うことを個別に検査する。前処理の消音そのものは、口が止まった区間に音を足した合成信号を使い、保存音声と一致率が変わらないことを結合試験で確認する。

## 実写での照合

本人が評価に同意し、本人だけが映っている動画を使う。発話を解析する場合は、画面外も含め本人以外の声が入っていないことを確認する。同意の記録と、根拠になる実測値を管理する。動画や実測値はリポジトリに追加しない。

修正後のランナーで完了したジョブごとに、測定区間をそろえた正解値と撮影条件を `data/samples/evaluation.json` に記録する。`jobDir` はこの JSON からの相対パスまたは絶対パス。以下は書式例で、値は架空。

```json
[
  {
    "jobDir": "../videos/<videoId>/jobs/<jobId>",
    "consented": true,
    "lighting": "室内・正面光",
    "distance": "1 m",
    "pose": "正面",
    "reference": {
      "heartRateBpm": 72,
      "respRatePerMin": 15,
      "blinkCount": 5,
      "interpupillaryMm": 63,
      "avOffsetMs": 0
    }
  }
]
```

`bun scripts/evaluate-samples.ts data/samples/evaluation.json` を実行する。指標ごとに実測できた項目だけを `reference` に入れる。正解値のある試料を分母として、照明・距離・向きの組み合わせ別に件数 `total`、欠測数 `missing`、欠測率 `missingRate`（0〜1）、平均絶対誤差 `mae`（入力と同じ単位）を出す。失敗、スキップ、結果や値の欠落は欠測とし、誤差には算入しない。全件欠測なら `mae` は `null` になる。形式違反や段階名の不一致はエラーにする。

評価用の JSON やテスト用のコピーはアプリの撤回処理の対象外。不要になった時点や撤回時には別途削除する。
