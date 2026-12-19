import {
	createRootRoute,
	Link,
	Outlet,
	useRouterState,
} from "@tanstack/react-router";
import {
	Database,
	Home,
	LayoutGrid,
	LogOut,
	Shield,
	Video,
} from "lucide-react";
import { AuthProvider, useAuth } from "../auth-context";
import { DevErrorPanel } from "../components/dev-error-panel";
import { defaultShowcaseTableSearch } from "../showcase-table-search";
import { requiresSessionCheck } from "./route-access";

function AppLayout() {
	const { authUser, busy, errorText, logoutCurrentUser } = useAuth();

	return (
		<div className="app-root min-h-screen">
			<header className="topbar">
				<Link to="/" className="brand">
					<Database className="icon" />
					<span>face-detector</span>
				</Link>
				<div className="topbar-actions">
					<nav className="menu-nav" aria-label="Primary">
						<Link
							to="/"
							className="menu-link"
							activeProps={{ className: "menu-link active" }}
						>
							<Home className="icon" />
							Home
						</Link>
						<Link
							to="/videos"
							className="menu-link"
							activeProps={{ className: "menu-link active" }}
						>
							<Video className="icon" />
							動画
						</Link>
						<Link
							to="/showcase"
							search={defaultShowcaseTableSearch}
							className="menu-link"
							activeProps={{ className: "menu-link active" }}
						>
							<LayoutGrid className="icon" />
							Showcase
						</Link>
						<Link
							to="/login"
							className="menu-link"
							activeProps={{ className: "menu-link active" }}
						>
							Account
						</Link>
					</nav>
					{authUser ? (
						<>
							<div className="auth-chip">
								<Shield className="icon" />
								<span>
									{authUser.displayName} ({authUser.role})
								</span>
							</div>
							<button
								type="button"
								className="auth-open-button"
								onClick={() => void logoutCurrentUser()}
								disabled={busy}
							>
								<LogOut className="icon" aria-hidden="true" />
								Logout
							</button>
						</>
					) : null}
				</div>
			</header>

			{errorText ? (
				<div className="status error" role="alert">
					{errorText}
				</div>
			) : null}

			<Outlet />
		</div>
	);
}

function AppShell() {
	const pathname = useRouterState({
		select: (state) => state.location.pathname,
	});

	return (
		<AuthProvider sessionCheckEnabled={requiresSessionCheck(pathname)}>
			<AppLayout />
		</AuthProvider>
	);
}

export const rootRoute = createRootRoute({
	component: AppShell,
	errorComponent: DevErrorPanel,
});
