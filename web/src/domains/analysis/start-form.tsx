import { CONSENT_POLICY } from "@shared/consent-policy";
import type { Scope } from "@shared/schemas/consent.schema";
import { type Language, languageSchema } from "@shared/schemas/job.schema";
import { planStages } from "@shared/schemas/stages";
import { type FormEvent, useState } from "react";
import { useCreateJobMutation } from "../../data";
import { stageLabel, startErrorText } from "./stage-text";

const LANGUAGE_LABELS: Record<Language, string> = {
	auto: "自動",
	ja: "日本語",
	en: "英語",
};

type Props = {
	videoId: string;
	/** 同意済みの項目。ここに無い項目は選べない。 */
	consentedScopes: readonly Scope[];
	onStarted: (jobId: string) => void;
};

function parseLanguage(value: string): Language {
	const parsed = languageSchema.safeParse(value);
	return parsed.success ? parsed.data : "auto";
}

export function StartForm({ videoId, consentedScopes, onStarted }: Props) {
	// 同意済みで、画面に出してよい項目だけ（方針の並び順）。
	const options = CONSENT_POLICY.scopes.filter(
		(entry) => entry.grantable && consentedScopes.includes(entry.scope),
	);
	const [selected, setSelected] = useState<ReadonlySet<Scope>>(
		() => new Set(options.map((entry) => entry.scope)),
	);
	const [language, setLanguage] = useState<Language>("auto");
	const create = useCreateJobMutation(videoId);

	const chosen = options
		.map((entry) => entry.scope)
		.filter((scope) => selected.has(scope));
	const stages = planStages(chosen);
	const hasSpeech = selected.has("speech");
	const [confirmed, setConfirmed] = useState(false);
	const canStart = chosen.length > 0 && (!hasSpeech || confirmed);

	function toggle(scope: Scope, checked: boolean) {
		const next = new Set(selected);
		if (checked) {
			next.add(scope);
		} else {
			// 他の項目の前提になっている項目を外すと、その項目も外す。
			next.delete(scope);
			for (const entry of options) {
				if (entry.requires.includes(scope)) next.delete(entry.scope);
			}
		}
		if (scope === "speech") setConfirmed(false);
		setSelected(next);
	}

	function submit(event: FormEvent) {
		event.preventDefault();
		if (!canStart) return;
		create.mutate(
			{
				scopes: chosen,
				language,
				...(hasSpeech ? { singleSpeakerConfirmed: true as const } : {}),
			},
			{ onSuccess: (job) => onStarted(job.id) },
		);
	}

	return (
		<form onSubmit={submit} aria-label="解析の開始">
			<fieldset>
				<legend>解析する項目</legend>
				{options.map((entry) => {
					const blocked = entry.requires.some((need) => !selected.has(need));
					return (
						<div key={entry.scope}>
							<label>
								<input
									type="checkbox"
									checked={selected.has(entry.scope)}
									disabled={blocked}
									onChange={(event) =>
										toggle(entry.scope, event.currentTarget.checked)
									}
								/>{" "}
								{entry.title}
							</label>
						</div>
					);
				})}
			</fieldset>
			{hasSpeech ? (
				<fieldset>
					<legend>音声の確認</legend>
					<p>
						口の動きだけでは話者を識別できません。画面外の声やテレビの音声も確認してください。
					</p>
					<label>
						<input
							type="checkbox"
							checked={confirmed}
							onChange={(event) => setConfirmed(event.currentTarget.checked)}
						/>{" "}
						対象者以外の声が入っていないことを確認しました
					</label>
					<p>
						<label>
							音声の言語{" "}
							<select
								value={language}
								onChange={(event) =>
									setLanguage(parseLanguage(event.currentTarget.value))
								}
							>
								{languageSchema.options.map((value) => (
									<option key={value} value={value}>
										{LANGUAGE_LABELS[value]}
									</option>
								))}
							</select>
						</label>
					</p>
				</fieldset>
			) : null}
			<section aria-label="実行される処理">
				<h3>実行される処理</h3>
				{stages.length > 0 ? (
					<ul>
						{stages.map((stage) => (
							<li key={stage}>{stageLabel(stage)}</li>
						))}
					</ul>
				) : (
					<p className="muted">項目を選ぶと、実行される処理が表示されます。</p>
				)}
			</section>
			{create.error ? <p role="alert">{startErrorText(create.error)}</p> : null}
			<button type="submit" disabled={!canStart || create.isPending}>
				解析を開始
			</button>
		</form>
	);
}
