import { type KeyboardEvent, type ReactNode, useId, useState } from "react";

type Tab = { id: string; label: string; panel: ReactNode };

export function Tabs({
	label,
	items,
}: {
	label: string;
	items: readonly [Tab, ...Tab[]];
}) {
	const id = useId();
	const [active, setActive] = useState(items[0].id);
	const tabId = (key: string) => `${id}-tab-${key}`;
	const panelId = (key: string) => `${id}-panel-${key}`;

	function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
		const last = items.length - 1;
		let next: number;
		switch (event.key) {
			case "ArrowRight":
				next = (index + 1) % items.length;
				break;
			case "ArrowLeft":
				next = (index + last) % items.length;
				break;
			case "Home":
				next = 0;
				break;
			case "End":
				next = last;
				break;
			default:
				return;
		}
		const tab = items[next];
		if (!tab) return;
		event.preventDefault();
		setActive(tab.id);
		event.currentTarget.ownerDocument.getElementById(tabId(tab.id))?.focus();
	}

	return (
		<div className="tabs-card">
			<div className="tabs-list" role="tablist" aria-label={label}>
				{items.map((tab, index) => (
					<button
						type="button"
						role="tab"
						key={tab.id}
						id={tabId(tab.id)}
						aria-controls={panelId(tab.id)}
						aria-selected={active === tab.id}
						className={active === tab.id ? "active" : ""}
						tabIndex={active === tab.id ? 0 : -1}
						onClick={() => setActive(tab.id)}
						onKeyDown={(event) => moveTab(event, index)}
					>
						{tab.label}
					</button>
				))}
			</div>
			<div className="tab-content">
				{items.map((tab) => (
					<div
						key={tab.id}
						role="tabpanel"
						id={panelId(tab.id)}
						aria-labelledby={tabId(tab.id)}
						// biome-ignore lint/a11y/noNoninteractiveTabindex: APG Tabs makes panel contents reachable from the tab.
						tabIndex={0}
						hidden={active !== tab.id}
					>
						{tab.panel}
					</div>
				))}
			</div>
		</div>
	);
}
