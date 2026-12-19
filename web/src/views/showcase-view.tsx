import { useNavigate, useSearch } from "@tanstack/react-router";
import {
	Bell,
	Calendar,
	Check,
	ChevronDown,
	Copy,
	FileText,
	Folder,
	Grid2X2,
	Info,
	List,
	LoaderCircle,
	Mail,
	MoreHorizontal,
	Search,
	Settings,
	ShieldCheck,
	SlidersHorizontal,
	Star,
	X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { DataTable, type DataTableColumn } from "../components/ui/data-table";
import { Tabs } from "../components/ui/tabs";
import { ShowcaseAppearance } from "../domains/showcase/showcase-appearance";
import { showcaseInventory } from "../domains/showcase/showcase-inventory";
import { ShowcaseOverlays } from "../domains/showcase/showcase-overlays";
import { useShowcaseSettings } from "../showcase-settings-context";
import {
	isShowcaseSortField,
	type ShowcaseTableSearch,
	showcaseTablePageSizes,
} from "../showcase-table-search";

const columns: DataTableColumn<(typeof showcaseInventory)[number]>[] = [
	{ accessorKey: "component", header: "Component" },
	{ accessorKey: "category", header: "Category" },
	{ accessorKey: "status", header: "Status" },
];

const exampleTabs = [
	{
		id: "account",
		label: "Account",
		panel: (
			<>
				<h3>Account Information</h3>
				<input
					className="demo-input"
					aria-label="Account name"
					defaultValue="Template User"
				/>
				<input
					className="demo-input"
					aria-label="Account handle"
					defaultValue="@template-user"
				/>
			</>
		),
	},
	{
		id: "password",
		label: "Password",
		panel: (
			<>
				<h3>Password Security</h3>
				<input
					className="demo-input"
					aria-label="Current password"
					type="password"
				/>
				<input
					className="demo-input"
					aria-label="New password"
					type="password"
				/>
			</>
		),
	},
	{
		id: "settings",
		label: "Settings",
		panel: (
			<>
				<h3>Global Settings</h3>
				<label className="switch-row split">
					<span>Public Profile</span>
					<input type="checkbox" />
				</label>
			</>
		),
	},
] as const;

export function ShowcaseView() {
	const search = useSearch({ from: "/showcase" });
	const navigate = useNavigate({ from: "/showcase" });
	const [progress, setProgress] = useState(33);
	const [selectedFramework, setSelectedFramework] = useState("React");
	const [notificationsEnabled, setNotificationsEnabled] = useState(true);
	const [acceptedTerms, setAcceptedTerms] = useState(true);
	const [selectedPlan, setSelectedPlan] = useState("team");
	const [openAccordion, setOpenAccordion] = useState("tokens");
	const [menuOpen, setMenuOpen] = useState(false);
	const [activePage, setActivePage] = useState(2);
	const [activeView, setActiveView] = useState<"grid" | "list">("grid");
	const [copied, setCopied] = useState(false);
	const { settings, showcaseStyle } = useShowcaseSettings();
	const sorting = useMemo(
		() =>
			search.sortBy
				? [{ id: search.sortBy, desc: search.sortDir === "desc" }]
				: [],
		[search.sortBy, search.sortDir],
	);

	function updateTableSearch(nextSearch: Partial<ShowcaseTableSearch>) {
		const scrollPosition =
			typeof window === "undefined"
				? null
				: {
						x: window.scrollX,
						y: window.scrollY,
					};
		return navigate({
			replace: true,
			resetScroll: false,
			search: (previous) => ({
				...previous,
				...nextSearch,
			}),
		}).then(() => {
			if (!scrollPosition) {
				return;
			}
			window.requestAnimationFrame(() => {
				window.scrollTo(scrollPosition.x, scrollPosition.y);
			});
		});
	}

	return (
		<main
			className="showcase-shell component-showcase"
			style={showcaseStyle}
			data-showcase-theme={settings.theme}
			data-showcase-density={settings.density}
			data-showcase-radius={settings.radius}
			data-showcase-font-size={settings.fontSize}
		>
			<section className="component-showcase-header">
				<div className="showcase-kicker">
					<Grid2X2 className="icon" />
					<span>{showcaseInventory.length} components</span>
				</div>
				<h1>Component Showcase</h1>
				<p>Demonstrating the components from the template design system.</p>
			</section>

			<ShowcaseAppearance />

			<section className="showcase-section" aria-labelledby="actions-heading">
				<h2 id="actions-heading">Actions & Feedback</h2>
				<div className="button-row">
					<button type="button" className="demo-button primary">
						<Check className="icon" />
						Default
					</button>
					<button type="button" className="demo-button secondary">
						<Settings className="icon" />
						Secondary
					</button>
					<button type="button" className="demo-button destructive">
						<X className="icon" />
						Destructive
					</button>
					<button type="button" className="demo-button variant-outline">
						<SlidersHorizontal className="icon" />
						Outline
					</button>
					<button type="button" className="demo-button ghost">
						Ghost
					</button>
					<button type="button" className="demo-button link">
						Link
					</button>
					<button type="button" className="demo-button primary" disabled>
						Disabled
					</button>
					<button
						type="button"
						className="demo-icon-button"
						aria-label="More actions"
						title="More actions"
					>
						<MoreHorizontal className="icon" />
					</button>
					<button
						type="button"
						className="demo-icon-button"
						aria-label="Notifications"
						title="Notifications"
					>
						<Bell className="icon" />
					</button>
				</div>
				<div className="badge-row">
					<span className="demo-badge default">Default</span>
					<span className="demo-badge secondary">Secondary</span>
					<span className="demo-badge variant-outline">Outline</span>
					<span className="demo-badge destructive">Destructive</span>
					<span className="demo-badge success">Success</span>
				</div>
				<div className="feedback-grid">
					<div className="demo-alert info">
						<Info className="icon" />
						<div>
							<strong>System notice</strong>
							<span>Background sync is current.</span>
						</div>
					</div>
					<div className="demo-alert success">
						<ShieldCheck className="icon" />
						<div>
							<strong>Verified</strong>
							<span>Production checks completed.</span>
						</div>
					</div>
					<div className="demo-toast">
						<Bell className="icon" />
						<span>Notification toast</span>
						<button type="button" aria-label="Dismiss notification">
							<X className="icon" />
						</button>
					</div>
				</div>
				<div className="feedback-grid compact">
					<div className="progress-block">
						<div>
							<span>Usage</span>
							<strong>{progress}%</strong>
						</div>
						<div className="progress-track">
							<div
								className="progress-fill"
								style={{ width: `${progress}%` }}
							/>
						</div>
						<button
							type="button"
							className="demo-button secondary"
							onClick={() => setProgress((value) => (value + 10) % 110)}
						>
							Simulate Progress
						</button>
					</div>
					<div
						className="skeleton-stack"
						role="img"
						aria-label="Skeleton preview"
					>
						<span />
						<span />
						<span />
					</div>
					<div className="spinner-row">
						<LoaderCircle className="spinner-icon" />
						<span>Loading state</span>
					</div>
				</div>
			</section>

			<section className="showcase-section" aria-labelledby="cards-heading">
				<h2 id="cards-heading">Cards & Content</h2>
				<div className="component-grid">
					<article className="demo-card">
						<header>
							<h3>Project Update</h3>
							<p>Latest milestones achieved this week.</p>
						</header>
						<p>
							The template keeps routing, querying, table primitives, optional
							auth, and a compact Hono API surface.
						</p>
						<footer>
							<button type="button" className="demo-button variant-outline">
								Cancel
							</button>
							<button type="button" className="demo-button primary">
								Deploy
							</button>
						</footer>
					</article>

					<article className="demo-card highlighted">
						<header className="card-header-row">
							<h3>Statistics</h3>
							<span className="demo-badge variant-outline">Live</span>
						</header>
						<div className="metric-row">
							<div>
								<span>Revenue</span>
								<strong>{new Intl.NumberFormat("en-US").format(42800)}</strong>
							</div>
							<div>
								<span>Updated</span>
								<strong>
									{new Intl.DateTimeFormat("en-US", {
										month: "short",
										day: "numeric",
									}).format(new Date("2026-06-13T00:00:00+09:00"))}
								</strong>
							</div>
						</div>
						<button
							type="button"
							className="demo-button secondary full"
							onClick={() => {
								setCopied(true);
								window.setTimeout(() => setCopied(false), 1200);
							}}
						>
							<Copy className="icon" />
							{copied ? "Copied" : "Copy Report"}
						</button>
					</article>

					<article className="demo-card profile-card">
						<header className="profile-header">
							<div className="avatar">TU</div>
							<div>
								<h3>Team Profile</h3>
								<p>@template-team - Verified</p>
							</div>
						</header>
						<ul className="demo-list">
							<li>
								<Mail className="icon" />
								<span>template@example.com</span>
							</li>
							<li>
								<Calendar className="icon" />
								<span>Joined Jun 2026</span>
							</li>
							<li>
								<Star className="icon" />
								<span>Design system maintainer</span>
							</li>
						</ul>
					</article>
				</div>
			</section>

			<section className="showcase-section" aria-labelledby="forms-heading">
				<h2 id="forms-heading">Forms & Selection</h2>
				<div className="demo-card form-card">
					<div className="form-column">
						<label htmlFor="showcase-email">Email Address</label>
						<div className="input-group">
							<Mail className="icon" />
							<input
								id="showcase-email"
								placeholder="name@example.com"
								type="email"
							/>
						</div>

						<label htmlFor="showcase-framework">Framework</label>
						<select
							id="showcase-framework"
							className="demo-input"
							value={selectedFramework}
							onChange={(event) => setSelectedFramework(event.target.value)}
						>
							<option>React</option>
							<option>SvelteKit</option>
							<option>Astro</option>
							<option>Remix</option>
						</select>

						<label htmlFor="showcase-search">Searchable Select</label>
						<div className="input-group">
							<Search className="icon" />
							<input id="showcase-search" defaultValue={selectedFramework} />
							<ChevronDown className="icon" />
						</div>

						<label htmlFor="showcase-notes">Textarea</label>
						<textarea
							id="showcase-notes"
							className="demo-textarea"
							defaultValue="Reusable form controls with compact spacing."
						/>
					</div>
					<div className="switch-column">
						<label className="switch-row">
							<input
								type="checkbox"
								checked={acceptedTerms}
								onChange={(event) => setAcceptedTerms(event.target.checked)}
							/>
							<span>Checkbox</span>
						</label>
						<label className="switch-row">
							<input
								type="checkbox"
								checked={notificationsEnabled}
								onChange={(event) =>
									setNotificationsEnabled(event.target.checked)
								}
							/>
							<span>Switch</span>
						</label>
						<fieldset className="radio-group">
							<legend>Radio Group</legend>
							<label>
								<input
									type="radio"
									name="plan"
									value="starter"
									checked={selectedPlan === "starter"}
									onChange={(event) => setSelectedPlan(event.target.value)}
								/>
								<span>Starter</span>
							</label>
							<label>
								<input
									type="radio"
									name="plan"
									value="team"
									checked={selectedPlan === "team"}
									onChange={(event) => setSelectedPlan(event.target.value)}
								/>
								<span>Team</span>
							</label>
							<label>
								<input
									type="radio"
									name="plan"
									value="enterprise"
									checked={selectedPlan === "enterprise"}
									onChange={(event) => setSelectedPlan(event.target.value)}
								/>
								<span>Enterprise</span>
							</label>
						</fieldset>
						<fieldset className="otp-row">
							<legend className="sr-only">One-time passcode</legend>
							<input
								aria-label="Digit 1"
								defaultValue="2"
								inputMode="numeric"
							/>
							<input
								aria-label="Digit 2"
								defaultValue="4"
								inputMode="numeric"
							/>
							<input
								aria-label="Digit 3"
								defaultValue="8"
								inputMode="numeric"
							/>
							<input
								aria-label="Digit 4"
								defaultValue="6"
								inputMode="numeric"
							/>
						</fieldset>
						<div className="scale-input">
							<label htmlFor="showcase-scale">Scale Input</label>
							<input id="showcase-scale" type="range" min="0" max="100" />
						</div>
					</div>
				</div>
			</section>

			<section className="showcase-section" aria-labelledby="nav-heading">
				<h2 id="nav-heading">Navigation & Disclosure</h2>
				<nav className="breadcrumb" aria-label="Breadcrumb">
					<a href="/">Home</a>
					<span>/</span>
					<a href="/showcase">Showcase</a>
					<span>/</span>
					<strong>Components</strong>
				</nav>
				<div className="nav-layout-grid">
					<Tabs label="Example tabs" items={exampleTabs} />

					<div className="disclosure-stack">
						{["tokens", "layout", "forms"].map((item) => (
							<div className="accordion-item" key={item}>
								<button
									type="button"
									aria-expanded={openAccordion === item}
									onClick={() =>
										setOpenAccordion(openAccordion === item ? "" : item)
									}
								>
									<span>{getAccordionLabel(item)}</span>
									<ChevronDown className="icon" />
								</button>
								{openAccordion === item ? (
									<p>{getAccordionContent(item)}</p>
								) : null}
							</div>
						))}
					</div>
				</div>
				<div className="toolbar-row">
					<div className="menu-wrap">
						<button
							type="button"
							className="demo-button variant-outline"
							aria-expanded={menuOpen}
							onClick={() => setMenuOpen((value) => !value)}
						>
							Menu
							<ChevronDown className="icon" />
						</button>
						{menuOpen ? (
							<div className="dropdown-panel">
								<button type="button">Edit</button>
								<button type="button">Duplicate</button>
								<button type="button">Archive</button>
							</div>
						) : null}
					</div>
					<fieldset className="view-switcher">
						<legend className="sr-only">View switcher</legend>
						<button
							type="button"
							className={activeView === "grid" ? "active" : ""}
							aria-pressed={activeView === "grid"}
							onClick={() => setActiveView("grid")}
						>
							<Grid2X2 className="icon" />
						</button>
						<button
							type="button"
							className={activeView === "list" ? "active" : ""}
							aria-pressed={activeView === "list"}
							onClick={() => setActiveView("list")}
						>
							<List className="icon" />
						</button>
					</fieldset>
					<nav className="pagination-row" aria-label="Pagination">
						{[1, 2, 3, 4].map((page) => (
							<button
								type="button"
								key={page}
								className={activePage === page ? "active" : ""}
								onClick={() => setActivePage(page)}
							>
								{page}
							</button>
						))}
					</nav>
				</div>
			</section>

			<ShowcaseOverlays />

			<section className="showcase-section" aria-labelledby="table-heading">
				<h2 id="table-heading">Data Display</h2>
				<div className="data-layout-grid">
					<DataTable
						title="Component Inventory"
						rowLabel="components"
						rows={showcaseInventory}
						columns={columns}
						page={search.page}
						pageSize={search.pageSize}
						pageSizes={showcaseTablePageSizes}
						sorting={sorting}
						onPageChange={(page) => void updateTableSearch({ page })}
						onPageSizeChange={(pageSize) =>
							void updateTableSearch({ page: 1, pageSize })
						}
						onSortingChange={([sort]) => {
							const sortBy =
								sort && isShowcaseSortField(sort.id) ? sort.id : undefined;
							void updateTableSearch({
								page: 1,
								sortBy,
								sortDir: sortBy ? (sort?.desc ? "desc" : "asc") : undefined,
							});
						}}
					/>
					<div className="side-data">
						<div className="mini-table">
							<div>
								<span>Health</span>
								<strong>99%</strong>
							</div>
							<div>
								<span>Latency</span>
								<strong>42ms</strong>
							</div>
							<div>
								<span>Errors</span>
								<strong>0</strong>
							</div>
						</div>
						<ul className="file-tree">
							<li>
								<Folder className="icon" />
								<span>src</span>
							</li>
							<li>
								<FileText className="icon" />
								<span>routes/showcase-route.tsx</span>
							</li>
							<li>
								<FileText className="icon" />
								<span>views/showcase-view.tsx</span>
							</li>
						</ul>
					</div>
				</div>
			</section>
		</main>
	);
}

function getAccordionLabel(item: string) {
	if (item === "tokens") {
		return "Design Tokens";
	}
	if (item === "layout") {
		return "Layout";
	}
	return "Forms";
}

function getAccordionContent(item: string) {
	if (item === "tokens") {
		return "Color, radius, spacing, and typography primitives.";
	}
	if (item === "layout") {
		return "Cards, panels, sections, and dense application surfaces.";
	}
	return "Fields, selection controls, and validation states.";
}
