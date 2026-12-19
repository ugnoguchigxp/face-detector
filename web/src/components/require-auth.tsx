import { Link, useRouterState } from "@tanstack/react-router";
import { LockKeyhole } from "lucide-react";
import type { ReactNode } from "react";
import { useAuth } from "../auth-context";

/** ログイン必須の画面を包む。未ログインならログインへの案内を出す。 */
export function RequireAuth({ children }: { children: ReactNode }) {
	const { authUser, authLoading } = useAuth();
	const pathname = useRouterState({
		select: (state) => state.location.pathname,
	});

	if (authLoading) {
		return (
			<main className="center-shell">
				<div className="muted">ログインの状態を確認しています…</div>
			</main>
		);
	}

	if (!authUser) {
		return (
			<main className="center-shell">
				<section className="signed-in-panel">
					<LockKeyhole className="icon" />
					<h1>ログインが必要です</h1>
					<p>動画と解析結果は、ログインした本人だけが見られます。</p>
					<Link
						to="/login"
						search={{ redirect: pathname }}
						className="auth-open-button"
					>
						ログイン
					</Link>
				</section>
			</main>
		);
	}

	return <>{children}</>;
}
