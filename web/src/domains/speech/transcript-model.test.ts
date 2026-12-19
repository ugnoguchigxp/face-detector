import { describe, expect, it } from "vitest";
import { loadStage, segment } from "./test-data";
import {
	agreementPercent,
	alignWords,
	buildRows,
	diffWords,
	findActiveIndex,
	formatClock,
	normalizeWord,
	offsetText,
	pairWithAsr,
	splitAtWord,
	transcriptText,
} from "./transcript-model";

const u = (t0: number, t1: number, label: string) =>
	segment("speech.utterance", t0, t1, label);
const w = (t0: number, t1: number, label: string) =>
	segment("speech.word", t0, t1, label);

describe("findActiveIndex", () => {
	const items = [
		{ t0: 1, t1: 2 },
		{ t0: 3, t1: 4 },
		{ t0: 5, t1: 6 },
	];
	it("finds the item that contains the time", () => {
		expect(findActiveIndex(items, 1)).toBe(0);
		expect(findActiveIndex(items, 3.5)).toBe(1);
		expect(findActiveIndex(items, 5.9)).toBe(2);
	});
	it("returns -1 in silence, before the start, after the end, and when empty", () => {
		expect(findActiveIndex(items, 2)).toBe(-1);
		expect(findActiveIndex(items, 2.5)).toBe(-1);
		expect(findActiveIndex(items, 0)).toBe(-1);
		expect(findActiveIndex(items, 9)).toBe(-1);
		expect(findActiveIndex([], 1)).toBe(-1);
	});
});

describe("alignWords / buildRows", () => {
	it("aligns words to the sentence ignoring spaces", () => {
		expect(alignWords("a bc", [w(0, 1, "a"), w(1, 2, "bc")])).toEqual([
			{ t0: 0, t1: 1, start: 0, end: 1 },
			{ t0: 1, t1: 2, start: 2, end: 4 },
		]);
	});
	it("returns null when words do not match the sentence", () => {
		expect(alignWords("a bc", [w(0, 1, "a"), w(1, 2, "xx")])).toBeNull();
		expect(alignWords("a bc d", [w(0, 1, "a"), w(1, 2, "bc")])).toBeNull();
		expect(alignWords("a", [])).toBeNull();
		expect(alignWords("a", [w(0, 1, " ")])).toBeNull();
		expect(alignWords("a", [w(0, 1, "abc")])).toBeNull();
	});
	it("works with Japanese text that has no spaces", () => {
		const spans = alignWords("こんにちは世界", [
			w(0, 1, "こんにちは"),
			w(1, 2, "世界"),
		]);
		expect(spans?.map((s) => [s.start, s.end])).toEqual([
			[0, 5],
			[5, 7],
		]);
	});
	it("builds sorted rows and assigns words by midpoint", () => {
		const rows = buildRows(
			[u(10, 12, "later one"), u(0, 2, "first one")],
			[
				w(10, 11, "later"),
				w(11, 12, "one"),
				w(0, 1, "first"),
				w(1, 2, "one"),
				w(30, 31, "stray"),
			],
		);
		expect(rows.map((r) => [r.index, r.text])).toEqual([
			[0, "first one"],
			[1, "later one"],
		]);
		expect(rows[0]?.words).toHaveLength(2);
		expect(rows[1]?.words).toHaveLength(2);
	});
	it("drops word highlighting for an utterance whose words do not match", () => {
		const rows = buildRows(
			[u(0, 2, "hello there"), u(3, 4, "ok")],
			[w(0, 1, "hullo"), w(1, 2, "there"), w(3, 3.5, "ok")],
		);
		expect(rows[0]?.words).toBeNull();
		expect(rows[0]?.text).toBe("hello there");
		expect(rows[1]?.words).toHaveLength(1);
	});
	it("ignores words that start far after the utterance", () => {
		const rows = buildRows([u(0, 1, "a")], [w(5, 6, "a")]);
		expect(rows[0]?.words).toBeNull();
	});
	it("builds rows from the synthetic fixture", () => {
		const result = loadStage("speech");
		const rows = buildRows(
			result.segments.filter((s) => s.kind === "speech.utterance"),
			result.segments.filter((s) => s.kind === "speech.word"),
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.words).toHaveLength(13);
	});
});

describe("splitAtWord", () => {
	const [row] = buildRows(
		[u(0, 2, "hello world")],
		[w(0, 1, "hello"), w(1.5, 2, "world")],
	);
	it("splits around the current word", () => {
		expect(splitAtWord(row as never, 0.5)).toEqual({
			before: "",
			word: "hello",
			after: " world",
		});
		expect(splitAtWord(row as never, 1.7)).toEqual({
			before: "hello ",
			word: "world",
			after: "",
		});
	});
	it("returns null between words and when words are not aligned", () => {
		expect(splitAtWord(row as never, 1.2)).toBeNull();
		const [plain] = buildRows([u(0, 2, "a b")], []);
		expect(splitAtWord(plain as never, 1)).toBeNull();
	});
});

describe("formatClock / transcriptText", () => {
	it("formats m:ss", () => {
		expect(formatClock(0)).toBe("0:00");
		expect(formatClock(75.9)).toBe("1:15");
		expect(formatClock(-3)).toBe("0:00");
		expect(formatClock(Number.NaN)).toBe("0:00");
	});
	it("copies with and without times", () => {
		const rows = buildRows([u(65, 70, "second"), u(1, 2, "first")], []);
		expect(transcriptText(rows, true)).toBe("[0:01] first\n[1:05] second");
		expect(transcriptText(rows, false)).toBe("first\nsecond");
	});
});

describe("diffWords", () => {
	it("marks words outside the longest common subsequence", () => {
		const { left, right } = diffWords(
			"the quick brown fox",
			"the quack brown box fox",
		);
		expect(left.map((t) => t.same)).toEqual([true, false, true, true]);
		expect(right.map((t) => [t.text, t.same])).toEqual([
			["the", true],
			["quack", false],
			["brown", true],
			["box", false],
			["fox", true],
		]);
	});
	it("ignores case and punctuation", () => {
		const { left, right } = diffWords("Hello, World!", "hello world");
		expect(left.every((t) => t.same)).toBe(true);
		expect(right.every((t) => t.same)).toBe(true);
	});
	it("does not mark punctuation-only tokens and handles empty input", () => {
		const { left } = diffWords("a - b", "a b");
		expect(left.map((t) => t.same)).toEqual([true, true, true]);
		expect(diffWords("", "")).toEqual({ left: [], right: [] });
		const none = diffWords("abc", "xyz");
		expect(none.left[0]?.same).toBe(false);
		expect(none.right[0]?.same).toBe(false);
	});
	it("prefers skipping on the left when that keeps more matches", () => {
		const { left, right } = diffWords("x a b", "a b y");
		expect(left.map((t) => t.same)).toEqual([false, true, true]);
		expect(right.map((t) => t.same)).toEqual([true, true, false]);
	});
	it("normalizes words", () => {
		expect(normalizeWord("It's")).toBe("its");
	});
});

describe("pairWithAsr", () => {
	it("pairs lipreading segments with overlapping utterances", () => {
		const rows = buildRows(
			[u(0, 2, "one"), u(2, 4, "two"), u(10, 11, "far")],
			[],
		);
		const lines = pairWithAsr(rows, [
			segment("lipsync.utterance", 5, 6, "alone"),
			segment("lipsync.utterance", 1, 3, "uno dos"),
		]);
		expect(lines).toEqual([
			{ t0: 1, t1: 3, asrText: "one two", vsrText: "uno dos" },
			{ t0: 5, t1: 6, asrText: null, vsrText: "alone" },
		]);
	});
});

describe("offsetText / agreementPercent", () => {
	it("explains the sign of the offset", () => {
		expect(offsetText(120)).toBe("音声が約 120ms 遅れています");
		expect(offsetText(-80)).toBe("音声が約 80ms 進んでいます");
		expect(offsetText(0.2)).toBe("音声と映像は、ほぼ同期しています");
		expect(offsetText(null)).toBeNull();
		expect(offsetText(Number.NaN)).toBeNull();
	});
	it("turns an error rate into an agreement percentage", () => {
		expect(agreementPercent(0.25)).toBe(75);
		expect(agreementPercent(1.5)).toBe(0);
		expect(agreementPercent(-1)).toBe(100);
	});
});
