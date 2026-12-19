# P5 音声認識（第1波・Python）

## 目的
前処理が作った音声から、発話の文と語（時刻付き）を得る。

## 最初に読むもの
- 契約書 §4、§5（`audio.wav`）、§6（指標 `speech.*`、区間 `speech.utterance` / `speech.word`）、§11
- `fixtures/audio/`（合成音声と期待する文面）

## F0 で用意済みのもの（契約書 §11）
- `src/fd_<段階>/__main__.py` は雛形（`StageSkip("model_unavailable", "未実装")` を返す）。`tests/test_skeleton.py` とともに実装に置き換える。
- 同意項目と必須の入力の確認、例外時の `failed` の記録、結果の検証は `run_stage` が行う。自分で書かない。
- 試験は `fd_common.testing` の `synthetic_job`（台本を自分で作れる）、`fixture_job`（全段階の見本の結果付き）、`run_main` を使う。`fixtures/job-synthetic` の各段階の `result.json` は見本の値で、正解は `expected.json` と `EXPECTED.md`。

## 書いてよい場所
`workers/stages/speech/**`

## 使うもの
| 用途 | ライブラリ・モデル |
| --- | --- |
| 発話区間の検出 | `silero-vad`（ONNX 版を使う。PyTorch を入れない） |
| 音声認識 | 利用者が同じ PC で動かす OpenAI 互換のモデル API（`/audio/transcriptions`、`verbose_json`、語と文の時刻）。`FD_MODEL_API_URL`（localhost のみ）と `FD_ASR_MODEL` で指定する |

モデルは Hugging Face から取得される（認証不要）。保存先は `ctx.models_dir` を指定する（`HF_HOME` を `ctx.models_dir / "hf"` に設定してから読み込む）。

## 実装内容

| ファイル | 内容 |
| --- | --- |
| `model_vad.py` / `asr_api.py` | 発話区間の検出モデルの読み込みと推論、文字起こしの API 呼び出し |
| `vad.py` | 発話区間の整形（短い無音の結合、前後の余白）。純粋な計算 |
| `transcript.py` | 認識結果 → 区間と指標。純粋な計算 |
| `__main__.py` | つなぐ |

処理の流れ:

1. `prep.audio_path` が `None` → `StageSkip("no_audio", "この動画には音声がありません")`。
2. 発話区間を検出する。0.3 秒未満の無音は結合し、前後に 0.2 秒の余白を付ける。発話区間が無ければ `StageSkip("no_speech", …)`。
3. 言語: `manifest.language` が `ja` / `en` ならそれを指定。`auto` なら、最初の発話区間（最長 30 秒）で判定した言語を**全体に使う**。
4. 発話区間ごと（30 秒を超える区間は分割）に認識し、時刻を動画全体の時刻に直す。
5. 区間を登録する。
   - `speech.utterance`: 認識器の文の単位。`label` は文、`data` は `{ language, words }`。`confidence` は語の確率の平均。
   - `speech.word`: 語の単位。`label` は語（前後の空白を除く）、`data` は `{ probability }`。
6. 指標: `speech.language`（`detail.probability`）、`speech.speech_ratio`（発話区間の合計 ÷ 動画の長さ）、`speech.word_count`、`speech.speech_rate`（英語など空白で区切る言語は語数 ÷ 発話時間（分）で単位 `words_per_min`。日本語・中国語は記号と空白を除いた文字数 ÷ 発話時間（分）で単位 `chars_per_min`）。

## 落とし穴
- **無音や雑音から文を作り出す**のが Whisper の典型的な誤り（「ご視聴ありがとうございました」など）。発話区間の外は認識にかけない。さらに、`no_speech_prob` が 0.6 を超え、かつ `avg_logprob` が −1.0 未満の文は捨てる。捨てた数を `quality.notes` に書く。
- 発話区間ごとに認識すると、時刻は区間の先頭からの相対値になる。**必ず区間の開始時刻を足す。** 足し忘れは試験 3 で検出する。
- 日本語の「語」は Whisper のトークンのまとまりで、形態素ではない。`speech.word` はそのまま出し、語数の指標は日本語では文字数に基づく（上記）。
- 語の時刻が発話の範囲を少しはみ出すことがある。動画の長さ（`prep.meta` の `durationSec`）を超えないよう切り詰め、`t0 <= t1` を保証する。
- API の設定がない、または localhost 以外を指す場合は `StageSkip("model_unavailable", …)`。API は言語の確率を返さないため、自動判定した言語の信頼度は null。
- 推論を `heavy_lock()` で囲む。モデルの初回取得は約 1.6GB。
- 認識した文面をログ（標準エラー）に出さない。

## 受け入れ条件
`bun scripts/wp-check.ts P5` が成功し、次の試験がある。

軽い試験（モデルは偽物に差し替え）:
1. 音声なし → `skipped`（`no_audio`）。発話区間なし → `skipped`（`no_speech`）。
2. 発話区間の整形（結合、余白、30 秒超の分割）。
3. 時刻の変換: 10.0 秒から始まる発話区間の中の語（相対 1.2〜1.5 秒）が、11.2〜11.5 秒として出る。
4. 言語ごとの話速の計算（英語は語、日本語は文字）。
5. 作り話の除去（`no_speech_prob` と `avg_logprob` の条件）。
6. 結果が共有の JSON Schema を通る。

重い試験（`--heavy`）:
7. `fixtures/audio/say-en.wav`: 期待する文面との語誤り率（大文字小文字と記号を無視）が 0.1 以下。言語が `en`。
8. `fixtures/audio/say-ja.wav`: 期待する文面との文字誤り率（記号と空白を無視）が 0.15 以下。言語が `ja`。
9. 無音だけの 10 秒の音声で、文が1つも出ない。
10. `data/samples/self.mp4` があれば、P1 と同じ方法で音声を取り出して認識し、`data/samples/self.txt` との誤り率を報告に書く（合否の基準にはしない）。
