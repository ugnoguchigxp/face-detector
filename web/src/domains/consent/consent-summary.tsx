import { CONSENT_POLICY } from "@shared/consent-policy";
import type { Consent } from "@shared/schemas/consent.schema";
import { useRef, useState } from "react";
import { Dialog } from "../../components/ui/dialog";
import {
	useUploadEvidenceMutation,
	useWithdrawConsentMutation,
} from "../../data";
import { validateEvidenceFile } from "./consent-form-rules";
import {
	consentErrorMessage,
	methodLabel,
	SCOPE_CHANGE_NOTICE,
	WITHDRAW_WARNING,
	WRITTEN_EVIDENCE_NOTICE,
} from "./consent-text";

const SCOPE_TITLES = new Map(
	CONSENT_POLICY.scopes.map((e) => [e.scope, e.title]),
);

function scopeTitle(scope: Consent["scopes"][number]): string {
	return SCOPE_TITLES.get(scope) as string;
}

function formatGrantedAt(iso: string): string {
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? iso : date.toLocaleString("ja-JP");
}

type ConsentSummaryProps = {
	videoId: string;
	consent: Consent;
	onWithdrawn: () => void;
};

/** 同意済みの内容の表示、証拠の追加、撤回。 */
export function ConsentSummary({
	videoId,
	consent,
	onWithdrawn,
}: ConsentSummaryProps) {
	const upload = useUploadEvidenceMutation(videoId);
	const withdraw = useWithdrawConsentMutation(videoId);
	const [confirming, setConfirming] = useState(false);
	const [fileError, setFileError] = useState<string | null>(null);
	const fileInput = useRef<HTMLInputElement>(null);

	const needsEvidence = consent.method === "written" && !consent.hasEvidence;

	const pickFile = (file: File | undefined) => {
		if (!file) return;
		const problem = validateEvidenceFile(file);
		setFileError(problem);
		if (!problem) upload.mutate(file);
		(fileInput.current as HTMLInputElement).value = "";
	};

	const closeDialog = () => {
		if (!withdraw.isPending) setConfirming(false);
	};

	return (
		<section className="demo-card" aria-label="同意の内容">
			<h3>同意済み</h3>
			<dl>
				<dt>同意した項目</dt>
				<dd>{consent.scopes.map(scopeTitle).join("、")}</dd>
				<dt>取得方法</dt>
				<dd>{methodLabel(consent.method)}</dd>
				<dt>同意の日時</dt>
				<dd>{formatGrantedAt(consent.grantedAt)}</dd>
				<dt>文面の版</dt>
				<dd>{consent.policyVersion}</dd>
				<dt>対象者の指定</dt>
				<dd>
					{consent.subjectHint
						? `あり（${consent.subjectHint.t.toFixed(1)} 秒の位置）`
						: "なし"}
				</dd>
				<dt>証拠のファイル</dt>
				<dd>{consent.hasEvidence ? "あり" : "なし"}</dd>
			</dl>

			{needsEvidence && (
				<div role="alert" className="status error">
					<strong>証拠のファイルがありません。</strong>{" "}
					{WRITTEN_EVIDENCE_NOTICE}
					<div>
						<label htmlFor={`evidence-${videoId}`}>
							証拠のファイル（PDF・JPEG・PNG、10MB 以内）
						</label>{" "}
						<input
							id={`evidence-${videoId}`}
							ref={fileInput}
							type="file"
							accept="application/pdf,image/jpeg,image/png"
							disabled={upload.isPending}
							onChange={(event) => pickFile(event.target.files?.[0])}
						/>
					</div>
				</div>
			)}
			{fileError && (
				<p role="alert" className="status error">
					{fileError}
				</p>
			)}
			{upload.error && (
				<p role="alert" className="status error">
					{consentErrorMessage(upload.error)}
				</p>
			)}
			{upload.isSuccess && (
				<p role="status" className="muted">
					証拠のファイルを追加しました。
				</p>
			)}

			<p className="muted">{SCOPE_CHANGE_NOTICE}</p>
			<button
				type="button"
				className="auth-open-button"
				onClick={() => {
					withdraw.reset();
					setConfirming(true);
				}}
			>
				同意を撤回
			</button>

			<Dialog
				open={confirming}
				onClose={closeDialog}
				title="同意を撤回しますか？"
				closeLabel="閉じる"
				actions={
					<>
						<button
							type="button"
							className="auth-open-button"
							disabled={withdraw.isPending}
							onClick={closeDialog}
						>
							やめる
						</button>
						<button
							type="button"
							className="auth-open-button"
							disabled={withdraw.isPending}
							onClick={() =>
								withdraw.mutate(undefined, { onSuccess: onWithdrawn })
							}
						>
							{withdraw.isPending ? "消去しています…" : "撤回して消去する"}
						</button>
					</>
				}
			>
				<p>{WITHDRAW_WARNING}</p>
				{withdraw.error && (
					<p role="alert" className="status error">
						{consentErrorMessage(withdraw.error)}
					</p>
				)}
			</Dialog>
		</section>
	);
}
