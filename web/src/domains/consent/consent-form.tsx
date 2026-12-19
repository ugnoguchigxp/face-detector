import { CONSENT_POLICY } from "@shared/consent-policy";
import type {
	ConsentMethod,
	Scope,
	SubjectHint,
} from "@shared/schemas/consent.schema";
import { type FormEvent, useState } from "react";
import { useGrantConsentMutation } from "../../data";
import {
	buildGrantInput,
	canSubmit,
	isScopeSelectable,
	toggleScope,
} from "./consent-form-rules";
import {
	consentErrorMessage,
	METHOD_DESCRIPTIONS,
	METHOD_LABELS,
	METHOD_ORDER,
	WRITTEN_EVIDENCE_NOTICE,
} from "./consent-text";
import { SubjectPicker } from "./subject-picker";

/** 同意の入力フォーム（未同意のとき）。 */
export function ConsentForm({ videoId }: { videoId: string }) {
	const grant = useGrantConsentMutation(videoId);
	const [scopes, setScopes] = useState<Scope[]>([]);
	const [method, setMethod] = useState<ConsentMethod>("self");
	const [subjectName, setSubjectName] = useState("");
	const [subjectHint, setSubjectHint] = useState<SubjectHint | null>(null);
	const [attested, setAttested] = useState(false);

	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!canSubmit({ scopes, attested, pending: grant.isPending })) return;
		grant.mutate(
			buildGrantInput({
				policyVersion: CONSENT_POLICY.version,
				scopes,
				method,
				subjectName,
				subjectHint,
			}),
		);
	};

	const id = (name: string) => `consent-${videoId}-${name}`;

	return (
		<form
			className="demo-card"
			aria-label="同意の入力"
			onSubmit={submit}
			noValidate
		>
			<h3>{CONSENT_POLICY.title}</h3>
			{CONSENT_POLICY.body.map((paragraph) => (
				<p key={paragraph}>{paragraph}</p>
			))}

			<fieldset>
				<legend>同意する項目</legend>
				{CONSENT_POLICY.scopes.map((entry) => {
					const selectable = isScopeSelectable(entry, scopes);
					return (
						<div key={entry.scope}>
							<label htmlFor={id(entry.scope)}>
								<input
									id={id(entry.scope)}
									type="checkbox"
									checked={scopes.includes(entry.scope)}
									disabled={!selectable && !scopes.includes(entry.scope)}
									aria-describedby={id(`${entry.scope}-desc`)}
									onChange={() =>
										setScopes((current) =>
											toggleScope(CONSENT_POLICY, current, entry.scope),
										)
									}
								/>{" "}
								{entry.title}
							</label>
							<p id={id(`${entry.scope}-desc`)} className="muted">
								{entry.description}
							</p>
						</div>
					);
				})}
			</fieldset>

			<fieldset>
				<legend>同意の取得方法</legend>
				{METHOD_ORDER.map((value) => (
					<div key={value}>
						<label htmlFor={id(`method-${value}`)}>
							<input
								id={id(`method-${value}`)}
								type="radio"
								name={id("method")}
								value={value}
								checked={method === value}
								aria-describedby={id(`method-${value}-desc`)}
								onChange={() => setMethod(value)}
							/>{" "}
							{METHOD_LABELS[value]}
						</label>
						<p id={id(`method-${value}-desc`)} className="muted">
							{METHOD_DESCRIPTIONS[value]}
						</p>
					</div>
				))}
				{method === "written" && (
					<p role="note" className="demo-alert info">
						{WRITTEN_EVIDENCE_NOTICE}
					</p>
				)}
			</fieldset>

			<div>
				<label htmlFor={id("name")}>対象者の名前（任意）</label>
				<input
					id={id("name")}
					className="demo-input"
					type="text"
					maxLength={100}
					autoComplete="off"
					value={subjectName}
					onChange={(event) => setSubjectName(event.target.value)}
				/>
			</div>

			<fieldset>
				<legend>対象者の指定（任意）</legend>
				<SubjectPicker
					videoId={videoId}
					value={subjectHint}
					onChange={setSubjectHint}
				/>
			</fieldset>

			<label htmlFor={id("attest")}>
				<input
					id={id("attest")}
					type="checkbox"
					checked={attested}
					onChange={(event) => setAttested(event.target.checked)}
				/>{" "}
				映っている本人から、上で選んだ項目について了承を得ました。
			</label>

			{grant.error && (
				<p role="alert" className="status error">
					{consentErrorMessage(grant.error)}
				</p>
			)}

			<button
				type="submit"
				className="auth-open-button"
				disabled={!canSubmit({ scopes, attested, pending: grant.isPending })}
			>
				{grant.isPending ? "登録しています…" : "同意を登録する"}
			</button>
		</form>
	);
}
