// 文字起こしの表示用の純粋な関数（区間 → 行、現在の発話・語の判定、読唇との対応づけ）。

import type { Segment } from "@shared/schemas/stage-result.schema";

type Span = { t0: number; t1: number };

/** 文の中での語の位置（`text.slice(start, end)` がその語）。 */
export type WordSpan = Span & { start: number; end: number };

export type TranscriptRow = Span & {
	index: number;
	text: string;
	confidence: number | null;
	/** 語と文が対応しないときは null（語の強調をしない）。 */
	words: WordSpan[] | null;
};

/** 時刻を含む区間の番号。含むものがなければ -1。区間は t0 の昇順で、重ならない前提（二分探索）。 */
export function findActiveIndex(items: readonly Span[], time: number): number {
	let low = 0;
	let high = items.length - 1;
	let found = -1;
	while (low <= high) {
		const mid = (low + high) >> 1;
		if ((items[mid] as Span).t0 <= time) {
			found = mid;
			low = mid + 1;
		} else {
			high = mid - 1;
		}
	}
	return found >= 0 && time < (items[found] as Span).t1 ? found : -1;
}

function lowerBoundByStart(items: readonly Span[], t: number): number {
	let low = 0;
	let high = items.length;
	while (low < high) {
		const mid = (low + high) >> 1;
		if ((items[mid] as Span).t0 < t) low = mid + 1;
		else high = mid;
	}
	return low;
}

/** 語を順に文へ当てはめる。空白は無視し、1文字でも合わなければ null。 */
export function alignWords(
	text: string,
	words: readonly Segment[],
): WordSpan[] | null {
	const spans: WordSpan[] = [];
	let position = 0;
	const skipSpaces = () => {
		while (position < text.length && /\s/u.test(text.charAt(position))) {
			position += 1;
		}
	};
	for (const word of words) {
		const label = word.label.normalize("NFC").replace(/\s+/gu, "");
		if (label === "") continue;
		skipSpaces();
		const start = position;
		for (const char of label) {
			if (text.slice(position, position + char.length) !== char) return null;
			position += char.length;
		}
		spans.push({ t0: word.t0, t1: word.t1, start, end: position });
	}
	skipSpaces();
	return position === text.length && spans.length > 0 ? spans : null;
}

/** 発話と語から表示用の行を作る。語は、中点が発話の区間に入るものをその発話の語とする。 */
export function buildRows(
	utterances: readonly Segment[],
	words: readonly Segment[],
): TranscriptRow[] {
	const sortedWords = [...words].sort((a, b) => a.t0 - b.t0);
	return [...utterances]
		.sort((a, b) => a.t0 - b.t0)
		.map((utterance, index) => {
			const text = utterance.label.normalize("NFC");
			const own: Segment[] = [];
			for (
				let i = lowerBoundByStart(sortedWords, utterance.t0 - 1);
				i < sortedWords.length;
				i += 1
			) {
				const word = sortedWords[i] as Segment;
				if (word.t0 > utterance.t1) break;
				const middle = (word.t0 + word.t1) / 2;
				if (middle >= utterance.t0 && middle <= utterance.t1) own.push(word);
			}
			return {
				index,
				t0: utterance.t0,
				t1: utterance.t1,
				text,
				confidence: utterance.confidence,
				words: alignWords(text, own),
			};
		});
}

/** 現在の語の位置で文を前・語・後に分ける。語の強調ができないときは null。 */
export function splitAtWord(
	row: TranscriptRow,
	time: number,
): { before: string; word: string; after: string } | null {
	if (!row.words) return null;
	const at = findActiveIndex(row.words, time);
	const span = at >= 0 ? row.words[at] : undefined;
	if (!span) return null;
	return {
		before: row.text.slice(0, span.start),
		word: row.text.slice(span.start, span.end),
		after: row.text.slice(span.end),
	};
}

/** 秒を `m:ss`（小数なし）にする。 */
export function formatClock(seconds: number): string {
	const whole =
		Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** コピー用の全文。時刻つきは `[m:ss] 文` を1行ずつ。 */
export function transcriptText(
	rows: readonly TranscriptRow[],
	withTimes: boolean,
): string {
	return rows
		.map((row) =>
			withTimes ? `[${formatClock(row.t0)}] ${row.text}` : row.text,
		)
		.join("\n");
}

export type DiffToken = { text: string; same: boolean };

/** 大文字小文字と記号の違いを無視するための正規化。 */
export function normalizeWord(word: string): string {
	return word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function tokenize(sentence: string): string[] {
	return sentence.split(/\s+/u).filter((token) => token !== "");
}

/**
 * 2つの文を語の単位で比べ、最長共通部分列に入らない語を `same: false` にする。
 * 記号だけの語は比べずに `same: true` とする。
 */
export function diffWords(
	left: string,
	right: string,
): { left: DiffToken[]; right: DiffToken[] } {
	const a = tokenize(left);
	const b = tokenize(right);
	const normA = a.map(normalizeWord);
	const normB = b.map(normalizeWord);
	const ia = normA.flatMap((word, index) => (word === "" ? [] : [index]));
	const ib = normB.flatMap((word, index) => (word === "" ? [] : [index]));
	// table[i][j] = ia[i..] と ib[j..] の最長共通部分列の長さ
	const table = Array.from({ length: ia.length + 1 }, () =>
		new Array<number>(ib.length + 1).fill(0),
	);
	for (let i = ia.length - 1; i >= 0; i -= 1) {
		for (let j = ib.length - 1; j >= 0; j -= 1) {
			const row = table[i] as number[];
			const same = normA[ia[i] as number] === normB[ib[j] as number];
			row[j] = same
				? ((table[i + 1] as number[])[j + 1] as number) + 1
				: Math.max(
						(table[i + 1] as number[])[j] as number,
						row[j + 1] as number,
					);
		}
	}
	const matchedA = new Set<number>();
	const matchedB = new Set<number>();
	let i = 0;
	let j = 0;
	while (i < ia.length && j < ib.length) {
		const row = table[i] as number[];
		if (normA[ia[i] as number] === normB[ib[j] as number]) {
			matchedA.add(ia[i] as number);
			matchedB.add(ib[j] as number);
			i += 1;
			j += 1;
		} else if (
			((table[i + 1] as number[])[j] as number) >= (row[j + 1] as number)
		) {
			i += 1;
		} else {
			j += 1;
		}
	}
	const mark = (tokens: string[], norms: string[], matched: Set<number>) =>
		tokens.map((text, index) => ({
			text,
			same: norms[index] === "" || matched.has(index),
		}));
	return {
		left: mark(a, normA, matchedA),
		right: mark(b, normB, matchedB),
	};
}

/** 読唇の1区間と、時間帯が重なる音声認識の文。 */
export type PairedLine = {
	t0: number;
	t1: number;
	/** 重なる発話の文を時刻順に空白でつないだもの。重なりがなければ null。 */
	asrText: string | null;
	vsrText: string;
};

export function pairWithAsr(
	rows: readonly TranscriptRow[],
	vsr: readonly Segment[],
): PairedLine[] {
	return [...vsr]
		.sort((a, b) => a.t0 - b.t0)
		.map((segment) => {
			const matches = rows.filter(
				(row) => row.t0 < segment.t1 && row.t1 > segment.t0,
			);
			return {
				t0: segment.t0,
				t1: segment.t1,
				asrText:
					matches.length > 0 ? matches.map((row) => row.text).join(" ") : null,
				vsrText: segment.label,
			};
		});
}

/** 「音声が約 120ms 遅れています」の形。正 = 音声が遅れている。値がなければ null。 */
export function offsetText(ms: number | null): string | null {
	if (ms === null || !Number.isFinite(ms)) return null;
	const rounded = Math.round(ms);
	if (rounded === 0) return "音声と映像は、ほぼ同期しています";
	return rounded > 0
		? `音声が約 ${rounded}ms 遅れています`
		: `音声が約 ${-rounded}ms 進んでいます`;
}

/** 単語誤り率（音声認識との差）から、一致率（%）にする。 */
export function agreementPercent(wer: number): number {
	return Math.round(Math.min(1, Math.max(0, 1 - wer)) * 100);
}
