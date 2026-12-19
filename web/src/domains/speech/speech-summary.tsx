import { findMetric } from "@shared/schemas/result-select";
import type { StageResult } from "@shared/schemas/stage-result.schema";
import { MetricCard } from "../../components/analysis";
import { languageLabel } from "./labels";
import {
	confidenceOf,
	notesOf,
	numberValue,
	percentValue,
	stringValue,
} from "./metric-values";

/** 文字起こしの上の指標（言語、語数、話す速さ、話している割合）。 */
export function SpeechSummary({ results }: { results: StageResult[] }) {
	const language = findMetric(results, "speech.language");
	const count = findMetric(results, "speech.word_count");
	const rate = findMetric(results, "speech.speech_rate");
	const ratio = findMetric(results, "speech.speech_ratio");
	const byChars = rate?.unit === "chars_per_min";
	const code = stringValue(language);
	const countValue = numberValue(count);
	const rateValue = numberValue(rate);
	return (
		<div className="grid grid-cols-2 gap-2">
			<MetricCard
				label="言語"
				value={code === null ? null : languageLabel(code)}
				confidence={confidenceOf(language)}
				notes={notesOf(language)}
			/>
			<MetricCard
				label={byChars ? "文字数" : "語数"}
				value={countValue === null ? null : String(Math.round(countValue))}
				unit={byChars ? "文字" : "語"}
				notes={notesOf(count)}
			/>
			<MetricCard
				label="話す速さ"
				value={rateValue === null ? null : String(Math.round(rateValue))}
				unit={byChars ? "文字/分" : "語/分"}
				confidence={confidenceOf(rate)}
				notes={notesOf(rate)}
			/>
			<MetricCard
				label="動画全体に占める検出発話の割合"
				value={percentValue(ratio)}
				unit="%"
				confidence={confidenceOf(ratio)}
				notes={notesOf(ratio)}
			/>
		</div>
	);
}
