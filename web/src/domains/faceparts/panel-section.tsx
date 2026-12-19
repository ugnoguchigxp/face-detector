import type { ReactNode } from "react";

/** 顔パーツの各区画の枠。見出しを区画の名前にする。 */
export function PanelSection({
	label,
	children,
}: {
	label: string;
	children: ReactNode;
}) {
	return (
		<section
			aria-label={label}
			className="flex flex-col gap-3 rounded-control border border-border bg-surface p-4"
		>
			<h3 className="m-0 text-base font-semibold text-ink">{label}</h3>
			{children}
		</section>
	);
}
