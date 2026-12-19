import { CreditCard, Info, PanelRight } from "lucide-react";
import { useState } from "react";
import { Dialog } from "../../components/ui/dialog";

export function ShowcaseOverlays() {
	const [popoverOpen, setPopoverOpen] = useState(false);
	const [dialogOpen, setDialogOpen] = useState(false);
	const [drawerOpen, setDrawerOpen] = useState(false);

	return (
		<>
			<section className="showcase-section" aria-labelledby="overlay-heading">
				<h2 id="overlay-heading">Overlays & Panels</h2>
				<div className="overlay-grid">
					<div className="demo-card">
						<h3>Dialog</h3>
						<button
							type="button"
							className="demo-button primary"
							onClick={(event) => {
								event.currentTarget.focus();
								setDialogOpen(true);
							}}
						>
							Open Dialog
						</button>
					</div>
					<div className="demo-card">
						<h3>Popover</h3>
						<div className="menu-wrap">
							<button
								type="button"
								className="demo-button variant-outline"
								aria-expanded={popoverOpen}
								onClick={() => setPopoverOpen((value) => !value)}
							>
								<Info className="icon" />
								Status
							</button>
							{popoverOpen ? (
								<div className="popover-panel">
									<strong>Healthy</strong>
									<span>All checks are passing.</span>
								</div>
							) : null}
						</div>
					</div>
					<div className="demo-card">
						<h3>Drawer</h3>
						<button
							type="button"
							className="demo-button secondary"
							onClick={(event) => {
								event.currentTarget.focus();
								setDrawerOpen(true);
							}}
						>
							<PanelRight className="icon" />
							Open Panel
						</button>
					</div>
					<div className="demo-card">
						<h3>Tooltip</h3>
						<div className="tooltip-anchor">
							<button type="button" className="demo-icon-button">
								<CreditCard className="icon" />
							</button>
							<span className="tooltip-bubble">Billing settings</span>
						</div>
					</div>
				</div>
			</section>
			<Dialog
				open={dialogOpen}
				onClose={() => setDialogOpen(false)}
				title="Confirm deployment"
				actions={
					<>
						<button
							type="button"
							className="demo-button variant-outline"
							onClick={() => setDialogOpen(false)}
						>
							Cancel
						</button>
						<button
							type="button"
							className="demo-button primary"
							onClick={() => setDialogOpen(false)}
						>
							Deploy
						</button>
					</>
				}
			>
				<p>Deploy the current template snapshot.</p>
			</Dialog>
			<Dialog
				open={drawerOpen}
				onClose={() => setDrawerOpen(false)}
				title="Panel"
				label="Settings panel"
				closeLabel="Close panel"
				presentation="drawer"
			>
				<div className="switch-column">
					<label className="switch-row split">
						<span>Audit log</span>
						<input type="checkbox" defaultChecked />
					</label>
					<label className="switch-row split">
						<span>Compact mode</span>
						<input type="checkbox" />
					</label>
				</div>
			</Dialog>
		</>
	);
}
