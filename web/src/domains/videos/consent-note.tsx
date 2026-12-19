const REQUIREMENT = "映っている本人の了承を得た動画だけ";
const NOTICE =
	"を登録してください。登録後、動画ごとに同意の内容を記録します。本人だけが映り、他の人の声が入っていないことを確認してください。元の動画は音声も含めて保存されます。";
export const CONSENT_NOTE = REQUIREMENT + NOTICE;

/** アップロードと録画の領域に出す、同意についての注意書き。 */
export function ConsentNote() {
	return (
		<p className="muted">
			<strong>{REQUIREMENT}</strong>
			{NOTICE}
		</p>
	);
}
