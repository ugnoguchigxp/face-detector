// 動画の1コマ上のクリック位置を、映像の矩形に対する 0〜1 の割合にする（純粋な関数）。
// 動画の要素は余白付きで表示されることがある（object-fit: contain）。割合は要素ではなく、
// 実際に映像が描かれている矩形に対して求める。

export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
export type Rect = Size & { left: number; top: number };

const EPSILON = 1e-6;

/** 要素（box）の中で、映像（media）が object-fit: contain で描かれる矩形。 */
export function containedRect(box: Size, media: Size): Rect | null {
	if (
		!(box.width > 0 && box.height > 0 && media.width > 0 && media.height > 0)
	) {
		return null;
	}
	const scale = Math.min(box.width / media.width, box.height / media.height);
	const width = media.width * scale;
	const height = media.height * scale;
	return {
		left: (box.width - width) / 2,
		top: (box.height - height) / 2,
		width,
		height,
	};
}

/** point は要素の左上からの位置。映像の外なら null。 */
export function pointToRatio(
	point: Point,
	box: Size,
	media: Size,
): Point | null {
	const rect = containedRect(box, media);
	if (!rect) return null;
	const x = (point.x - rect.left) / rect.width;
	const y = (point.y - rect.top) / rect.height;
	if (x < -EPSILON || x > 1 + EPSILON || y < -EPSILON || y > 1 + EPSILON) {
		return null;
	}
	return { x: clamp01(x), y: clamp01(y) };
}

function clamp01(value: number): number {
	return Math.min(1, Math.max(0, value));
}
