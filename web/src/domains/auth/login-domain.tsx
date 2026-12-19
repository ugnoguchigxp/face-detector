import { ArrowRight, AtSign, Database, KeyRound, Shield } from "lucide-react";
import { useForm } from "react-hook-form";

type LoginFormValues = {
	email: string;
	password: string;
	redirectTo?: string;
};

type LoginDomainSectionProps = {
	active: boolean;
	busy: boolean;
	redirectTo?: string;
	onLogin: (params: LoginFormValues) => Promise<boolean>;
};

export const LoginDomainSection = ({
	active,
	busy,
	redirectTo,
	onLogin,
}: LoginDomainSectionProps) => {
	const {
		register,
		handleSubmit,
		resetField,
		formState: { errors, isSubmitting },
	} = useForm<LoginFormValues>({
		defaultValues: {
			email: "",
			password: "",
		},
	});

	const submitLogin = async (values: LoginFormValues) => {
		const ok = await onLogin({
			email: values.email.trim(),
			password: values.password,
			redirectTo,
		});
		if (ok) {
			resetField("password");
		}
	};

	if (!active) return null;

	return (
		<main className="auth-shell">
			<section className="auth-panel">
				<div className="auth-panel-header">
					<div className="auth-brand-row">
						<div className="auth-logo">
							<Database className="icon" />
						</div>
						<div>
							<h1>Hono Standard</h1>
							<p>ログイン</p>
						</div>
					</div>
					<div className="auth-accent-line" />
				</div>
				<form
					className="auth-form"
					noValidate
					onSubmit={handleSubmit(submitLogin)}
				>
					<label htmlFor="login-email">Email</label>
					<div className="auth-input-wrap">
						<AtSign className="icon" />
						<input
							id="login-email"
							type="email"
							placeholder="admin@example.com"
							autoComplete="username"
							required
							aria-invalid={!!errors.email}
							aria-describedby={errors.email ? "login-email-error" : undefined}
							{...register("email", {
								setValueAs: (value: string) => value.trim(),
								required: "メールアドレスを入力してください。",
								validate: async (value) => {
									const { loginSchema } = await import(
										"../../../../shared/schemas/auth.schema"
									);
									return (
										loginSchema.shape.email.safeParse(value).success ||
										"メールアドレスの形式を確認してください。"
									);
								},
							})}
						/>
					</div>
					{errors.email && (
						<p id="login-email-error" className="auth-field-error">
							{errors.email.message}
						</p>
					)}
					<label htmlFor="login-password">Password</label>
					<div className="auth-input-wrap">
						<KeyRound className="icon" />
						<input
							id="login-password"
							type="password"
							placeholder="********"
							autoComplete="current-password"
							required
							aria-invalid={!!errors.password}
							aria-describedby={
								errors.password ? "login-password-error" : undefined
							}
							{...register("password", {
								required: "パスワードを入力してください。",
							})}
						/>
					</div>
					{errors.password && (
						<p id="login-password-error" className="auth-field-error">
							{errors.password.message}
						</p>
					)}
					<button
						type="submit"
						className="auth-submit"
						disabled={busy || isSubmitting}
					>
						<Shield className="icon" />
						<span>ログイン</span>
						<ArrowRight className="icon" />
					</button>
				</form>
			</section>
		</main>
	);
};
