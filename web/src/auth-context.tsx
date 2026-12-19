import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";
import {
	type AuthUser,
	setSessionUser,
	UNAUTHORIZED_EVENT_NAME,
	useCurrentUserQuery,
	useLoginMutation,
	useLogoutMutation,
} from "./api";

type AuthContextValue = {
	authUser: AuthUser | null;
	authLoading: boolean;
	busy: boolean;
	errorText: string | null;
	loginWithPassword: (params: {
		email: string;
		password: string;
		redirectTo?: string;
	}) => Promise<boolean>;
	logoutCurrentUser: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth() {
	const value = useContext(AuthContext);
	if (!value) {
		throw new Error("AuthContext is missing.");
	}
	return value;
}

export function AuthProvider({
	children,
	sessionCheckEnabled = true,
}: {
	children: ReactNode;
	sessionCheckEnabled?: boolean;
}) {
	const navigate = useNavigate();
	const client = useQueryClient();
	const [errorText, setErrorText] = useState<string | null>(null);

	const meQuery = useCurrentUserQuery(sessionCheckEnabled);

	useEffect(() => {
		if (meQuery.error) {
			setErrorText(
				meQuery.error instanceof Error
					? meQuery.error.message
					: "Failed to load app.",
			);
		}
	}, [meQuery.error]);

	useEffect(() => {
		const onUnauthorized = () => {
			void setSessionUser(client, null);
			setErrorText("Session expired.");
		};
		window.addEventListener(UNAUTHORIZED_EVENT_NAME, onUnauthorized);
		return () =>
			window.removeEventListener(UNAUTHORIZED_EVENT_NAME, onUnauthorized);
	}, [client]);

	const loginMutation = useLoginMutation({
		onSuccess: async (_response, variables) => {
			setErrorText(null);
			await navigate({ to: variables.redirectTo ?? "/" });
		},
		onError: (error) => {
			setErrorText(
				error instanceof TypeError
					? "ログインに接続できませんでした。もう一度お試しください。"
					: error instanceof Error
						? error.message
						: "Login failed.",
			);
		},
	});

	const logoutMutation = useLogoutMutation({
		onSuccess: async () => {
			setErrorText(null);
		},
		onError: () => {
			setErrorText("Logout failed. Please try again.");
		},
	});

	const value = useMemo<AuthContextValue>(
		() => ({
			authUser: meQuery.data ?? null,
			authLoading: sessionCheckEnabled && meQuery.isPending,
			busy: loginMutation.isPending || logoutMutation.isPending,
			errorText,
			loginWithPassword: async (params) => {
				if (!params.email || !params.password) return false;
				try {
					await loginMutation.mutateAsync({
						email: params.email,
						password: params.password,
						redirectTo: params.redirectTo,
					});
					return true;
				} catch {
					return false;
				}
			},
			logoutCurrentUser: async () => {
				try {
					await logoutMutation.mutateAsync();
				} catch {
					// The mutation keeps the session and exposes a retryable error.
				}
			},
		}),
		[
			errorText,
			loginMutation.isPending,
			loginMutation.mutateAsync,
			logoutMutation.isPending,
			logoutMutation.mutateAsync,
			meQuery.data,
			meQuery.isPending,
			sessionCheckEnabled,
		],
	);

	return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
