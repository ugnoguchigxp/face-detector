import type {
	FacePartsSpec,
	FaceShape,
	KeypointName,
	Measure,
} from "@shared/schemas/faceparts.schema";

// 顔パーツの項目名・特徴点名・顔の形・単位の日本語名（契約 §10）。
// left / right は対象者自身の左右。

export const FIXED_NOTICE =
	"動画から推定した参考値です。縮尺は虹彩の直径（11.7mm）を基準にしており、全体に ±5% 程度の誤差があります。奥行きの寸法は精度が低くなります。";

export const SCOPE_MISSING_TEXT =
	"顔パーツの詳細分析は、解析の対象に含まれていません";

export const CAPTURE_GUIDE =
	"正面を向き、表情を変えずに 5 秒ほど静止した場面を含めてください。";

export const FACE_SHAPE_LABELS: Record<FaceShape, string> = {
	oval: "卵型",
	round: "丸顔",
	square: "四角い顔",
	heart: "逆三角形（ハート型）",
	long: "面長",
};

export const UNIT_LABELS: Record<Measure["unit"], string> = {
	mm: "mm",
	deg: "度",
	ratio: "比",
};

export const SIDE_LABELS = {
	left: "左（本人から見て）",
	right: "右（本人から見て）",
} as const;

export const GROUP_TITLES = {
	face: "顔全体",
	eyes: "目",
	brows: "眉",
	nose: "鼻",
	mouth: "口",
	jaw: "あご",
	asymmetry: "左右差",
} as const;
export type GroupId = keyof typeof GROUP_TITLES;

/** 項目名。左右のある項目は、side の部分を `*` にしたパスで引く（例: `eyes.*.width`）。 */
export const MEASURE_LABELS: Record<string, string> = {
	"face.height": "顔の高さ",
	"face.width": "顔の幅（頬骨の位置）",
	"face.jawWidth": "あごの角の位置の幅",
	"face.chinWidth": "あご先の幅",
	"face.widthToHeight": "幅 ÷ 高さ",
	"face.thirds.upper": "縦の比: 額",
	"face.thirds.middle": "縦の比: 鼻",
	"face.thirds.lower": "縦の比: 口元",
	"eyes.interpupillary": "瞳孔間の距離",
	"eyes.innerDistance": "目頭の間隔",
	"eyes.outerDistance": "目尻の間隔",
	"eyes.*.width": "目の幅",
	"eyes.*.openHeight": "目の開き（高さ）",
	"eyes.*.tiltDeg": "目の傾き（目尻が上がると正）",
	"eyes.*.irisVisibleRatio": "虹彩の見える割合",
	"brows.*.length": "眉の長さ",
	"brows.*.archHeight": "眉の山の高さ",
	"brows.*.tiltDeg": "眉の傾き",
	"brows.*.toEyeDistance": "眉と目の距離",
	"nose.length": "鼻の長さ",
	"nose.width": "小鼻の幅",
	"nose.bridgeWidth": "鼻筋の幅",
	"nose.tipProjection": "鼻先の突出",
	"mouth.width": "口の幅",
	"mouth.upperLipHeight": "上唇の厚さ",
	"mouth.lowerLipHeight": "下唇の厚さ",
	"mouth.philtrum": "人中の長さ",
	"mouth.cornerTiltDeg": "口角の傾き",
	"jaw.angleDeg": "あごの角度",
	"jaw.chinHeight": "あごの高さ",
	"jaw.chinProjection": "あごの突出",
	"asymmetry.eyeHeightDiff": "目の高さの差",
	"asymmetry.browHeightDiff": "眉の高さの差",
	"asymmetry.mouthCornerDiff": "口角の高さの差",
	"asymmetry.noseDeviation": "鼻のずれ",
};

export const KEYPOINT_LABELS: Record<KeypointName, string> = {
	pupil_l: "瞳孔の中心（左）",
	pupil_r: "瞳孔の中心（右）",
	eye_inner_l: "目頭（左）",
	eye_inner_r: "目頭（右）",
	eye_outer_l: "目尻（左）",
	eye_outer_r: "目尻（右）",
	eye_top_l: "目の上端（左）",
	eye_top_r: "目の上端（右）",
	eye_bottom_l: "目の下端（左）",
	eye_bottom_r: "目の下端（右）",
	brow_inner_l: "眉頭（左）",
	brow_inner_r: "眉頭（右）",
	brow_peak_l: "眉の頂点（左）",
	brow_peak_r: "眉の頂点（右）",
	brow_outer_l: "眉尻（左）",
	brow_outer_r: "眉尻（右）",
	nasion: "鼻の付け根",
	nose_tip: "鼻先",
	subnasale: "鼻の下",
	alar_l: "小鼻（左）",
	alar_r: "小鼻（右）",
	mouth_corner_l: "口角（左）",
	mouth_corner_r: "口角（右）",
	lip_top: "上唇の上端（中央）",
	stomion: "唇の合わせ目（中央）",
	lip_bottom: "下唇の下端（中央）",
	chin_tip: "あご先",
	jaw_angle_l: "あごの角（左）",
	jaw_angle_r: "あごの角（右）",
	cheek_l: "頬骨の外側（左）",
	cheek_r: "頬骨の外側（右）",
	forehead_top: "額の上端",
};

export const COLOR_LABELS: Record<keyof FacePartsSpec["colors"], string> = {
	skin: "肌",
	hair: "髪",
	iris: "瞳",
	lip: "唇",
};

export const NO_APPEARANCE_TEXT = "外見の解析結果がありません";
