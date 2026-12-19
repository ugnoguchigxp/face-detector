/** 文字をクリップボードへ写す。使えない環境・拒否されたときは false。 */
export async function copyText(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		return false;
	}
}
