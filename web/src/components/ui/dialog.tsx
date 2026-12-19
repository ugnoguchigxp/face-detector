import { X } from "lucide-react";
import {
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useId,
	useRef,
} from "react";

type DialogProps = {
	open: boolean;
	onClose: () => void;
	title: string;
	label?: string;
	closeLabel?: string;
	presentation?: "modal" | "drawer";
	children: ReactNode;
	actions?: ReactNode;
};

export function Dialog({
	open,
	onClose,
	title,
	label,
	closeLabel = "Close dialog",
	presentation = "modal",
	children,
	actions,
}: DialogProps) {
	const ref = useRef<HTMLDialogElement>(null);
	const titleId = useId();
	useEffect(() => {
		const dialog = ref.current;
		if (open) dialog?.showModal();
		else dialog?.close();
	}, [open]);

	return (
		<dialog
			ref={ref}
			className={presentation === "drawer" ? "drawer-panel" : "modal-panel"}
			aria-label={label}
			aria-labelledby={label === undefined ? titleId : undefined}
			onCancel={onClose}
			onClose={(event) => {
				if (!event.currentTarget.open) onClose();
			}}
			onKeyDown={containFocus}
		>
			<header>
				<h3 id={titleId}>{title}</h3>
				<button
					type="button"
					className="demo-icon-button"
					aria-label={closeLabel}
					onClick={onClose}
				>
					<X className="icon" aria-hidden="true" />
				</button>
			</header>
			{children}
			{actions && <footer>{actions}</footer>}
		</dialog>
	);
}

function containFocus(event: KeyboardEvent<HTMLDialogElement>) {
	if (event.key !== "Tab") return;
	const panel = event.currentTarget;
	const controls = Array.from(
		panel.querySelectorAll<HTMLElement>(
			"button, input:not([type=hidden]), a[href], select, textarea, [tabindex]",
		),
	).filter(
		(element) =>
			element.tabIndex >= 0 &&
			!element.matches(":disabled") &&
			!element.closest("[hidden], [inert]"),
	);
	// Safari can omit checkboxes from its default Tab order.
	const current = controls.indexOf(
		panel.ownerDocument.activeElement as HTMLElement,
	);
	const next =
		current < 0
			? 0
			: (current + (event.shiftKey ? -1 : 1) + controls.length) %
				controls.length;
	event.preventDefault();
	controls[next]?.focus();
}
