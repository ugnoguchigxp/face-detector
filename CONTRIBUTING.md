# face-detector への貢献

不具合の報告や改善提案は GitHub Issue、変更は Pull Request で受け付けます。脆弱性の報告には [SECURITY.md](SECURITY.md) の連絡先を使ってください。動画、音声、顔の画像、同意書、認証情報を公開 Issue や Pull Request に添付しないでください。再現用の入力には [合成のテストデータ](fixtures/) を使えます。

## 開発と検証

開発環境と起動手順は [README](README.md#セットアップ)、実装とテストの配置は [LLM_CONTEXT.md](LLM_CONTEXT.md) にあります。

- 基本の検証は `bun run verify` です。Python の解析段階や共有スキーマを変更した場合は `bun run verify:python` も実行します。
- 共有スキーマを変更した場合は `bun run gen:schemas` で生成物を更新してください。マイグレーションを追加した場合は空のデータベースへの適用も確認してください。
- モデル、参照データ、第三者のコードを追加・更新する場合は、名前、バージョン、出典、利用条件を [第三者のソフトウェア・モデル・データ](docs/third-party.md) に記録してください。論文に基づく方式を採用した場合は README の参考文献も更新してください。
- Pull Request には変更理由、利用者への影響、実行した検証を書いてください。破壊的変更、マイグレーション、セキュリティ修正は [CHANGELOG.md](CHANGELOG.md) の `Unreleased` に記載してください。
