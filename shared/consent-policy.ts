import type { ConsentPolicy } from "./schemas/consent.schema";

export const ERASURE_NOTICE =
	"アプリ内の動画・同意記録と証拠ファイル・解析結果を削除します。消去履歴には動画と所有者の ID、消去理由、同意文の版、同意項目、同意日時、消去日時が残ります。書き出したファイルや外部で作成した 3D モデル、バックアップは削除されません。";

// 同意文面（契約 §2）。画面の文言はここから取る。文面を変えたら version を上げる。
export const CONSENT_POLICY: ConsentPolicy = {
	version: "2026-12-v2",
	title: "動画の解析についての同意",
	body: [
		"本人だけが映る動画を使用し、本人が了承した項目だけを解析します。顔が重なったり、追跡が長く途切れたりすると、その先の顔を追跡しません。別の区間を解析するには動画を登録し直して顔を指定してください。",
		"元の動画には音声も含まれ、動画を削除するか同意を撤回するまで保存されます。発話を選んだ場合に限り、顔と口の動きを確認できた区間の音声を別に保存します。",
		"解析はすべてこの PC の中で行い、動画・音声・結果を外部に送信しません。",
		"結果は動画から推定した参考値です。医療上の診断や、人の内面の判定ではありません。",
		`同意はいつでも撤回できます。撤回時は${ERASURE_NOTICE}`,
	],
	scopes: [
		{
			scope: "vitals",
			title: "健康指標",
			description: "顔の色の変化や肩の動きから、心拍・呼吸・瞬目を推定します。",
			requires: [],
			grantable: true,
		},
		{
			scope: "appearance",
			title: "外見",
			description: "目・髪・肌の色、目の下のくま、血色を測ります。",
			requires: [],
			grantable: true,
		},
		{
			scope: "ethnicity",
			title: "人種の推定",
			description:
				"見た目からの統計的な推定で、精度に偏りがあります。本人の出自や自認を示すものではありません。「外見」への同意が必要です。",
			requires: ["appearance"],
			grantable: true,
		},
		{
			scope: "expression",
			title: "表情と状態",
			description:
				"顔の筋肉の動きと表情の分類を時系列で出します。内面の感情を断定するものではありません。",
			requires: [],
			grantable: true,
		},
		{
			scope: "speech",
			title: "音声・発話・読唇",
			description:
				"本人以外の声が入っていない動画に限ります。話者を自動で識別できません。複数の顔を検出した動画では音声を使いません。発話を文字にし、口の動きとの対応を調べます。読唇は英語のみの実験的な機能です。",
			requires: [],
			grantable: true,
		},
		{
			scope: "faceparts",
			title: "顔パーツの詳細分析",
			description:
				"目・眉・鼻・口・あご・輪郭の寸法と位置を測ります。3D モデルを作るための計測で、正面の顔の参照画像を保存します。",
			requires: [],
			grantable: true,
		},
		{
			scope: "external_api",
			title: "外部への送信",
			description: "今回の版では外部に送信しません（この項目は選べません）。",
			requires: [],
			grantable: false,
		},
	],
};
