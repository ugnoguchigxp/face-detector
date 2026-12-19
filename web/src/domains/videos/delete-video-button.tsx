import { ERASURE_NOTICE } from "@shared/consent-policy";
import { useState } from "react";
import { Dialog } from "../../components/ui/dialog";
import { useDeleteVideoMutation } from "../../data";
import { describeApiError } from "./upload-rules";

export const DELETE_CONFIRM_TEXT = `${ERASURE_NOTICE}元に戻せません。`;

export function DeleteVideoButton({
	videoId,
	onDeleted,
}: {
	videoId: string;
	onDeleted: () => void;
}) {
	const [open, setOpen] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const mutation = useDeleteVideoMutation();

	const close = () => {
		if (mutation.isPending) return;
		setOpen(false);
		setError(null);
	};

	const confirm = async () => {
		setError(null);
		try {
			await mutation.mutateAsync(videoId);
		} catch (failure) {
			setError(describeApiError(failure));
			return;
		}
		setOpen(false);
		onDeleted();
	};

	return (
		<>
			<button
				type="button"
				className="auth-open-button"
				data-video-id={videoId}
				onClick={() => setOpen(true)}
			>
				動画を削除
			</button>
			<Dialog
				open={open}
				onClose={close}
				title="この動画を削除しますか？"
				closeLabel="閉じる"
				actions={
					<>
						<button
							type="button"
							className="auth-open-button"
							onClick={close}
							disabled={mutation.isPending}
						>
							キャンセル
						</button>
						<button
							type="button"
							className="auth-open-button"
							onClick={() => void confirm()}
							disabled={mutation.isPending}
						>
							{mutation.isPending ? "削除しています…" : "削除する"}
						</button>
					</>
				}
			>
				<p>{DELETE_CONFIRM_TEXT}</p>
				{error && (
					<p role="alert" className="status error">
						{error}
					</p>
				)}
			</Dialog>
		</>
	);
}
