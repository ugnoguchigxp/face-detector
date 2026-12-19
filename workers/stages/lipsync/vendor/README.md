# vendor/auto_avsr

読唇（段階 `lipsync` の B）で使う Auto-AVSR のモデル定義のコード。ここに置いたものは lint と網羅率の対象外。

- 出典: <https://github.com/mpc001/auto_avsr>
- コミット: `182b62837773ab01052d4ac21ef1d2203ea7d267`（main、2026-12 に取得）
- ライセンス: Apache License 2.0（`LICENSE`。著作権表示 "Copyright 2023 Imperial College London (Pingchuan Ma)"）。各ファイルの先頭の表示は元のまま。
- 取り込んだもの（変更なし）:
  - `espnet/`（モデルの定義、ビームサーチ、CTC。元のリポジトリの同名のディレクトリ）
  - `spm/unigram/unigram5000_units.txt`（トークン番号に対応する語彙の一覧）
- 取り込んでいないもの: SentencePiece の学習済みモデル `unigram5000.model` と、学習・評価・データの読み込みのコード（`lightning.py`、`datamodule/` など）。前処理の正規化（中央 88×88 の切り出し、平均 0.421、標準偏差 0.165）は `src/fd_lipsync/crop.py` に、ビームサーチの設定（幅 40、CTC 重み 0.1、言語モデルなし）は `src/fd_lipsync/model_vsr.py` に、元の `lightning.py` に合わせて書いた。
- `espnet` という名前のパッケージとして読み込むため、`model_vsr.py` が `vendor/auto_avsr` を `sys.path` に加える（本物の ESPnet は依存に含めない）。

## 重み（リポジトリには入れない）

- ファイル: `vsr_trlrs2lrs3vox2avsp_base.pth`（約 1GB、MD5 `49f770f2c0d8b8d769347ee47ed1648f`）。LRS3 の視覚のみ認識で、公称の語誤り率 20.3%。
- 入手元: auto_avsr の README の Model zoo にある Google Drive のリンク。`src/fd_lipsync/weights.py` が、`data/models/lipsync/` に無ければ取得して MD5 を確かめる。
- ライセンス: 配布元は重みに個別のライセンスを付けておらず、「学習データ由来の条件があるかもしれない」とだけ書いている。学習データ（LRS3 は BBC の番組、VoxCeleb2、AVSpeech）に研究・非商用の制限があるため、商用では使わないこと。
