import type { CSSProperties } from "react";
import {
	type ShowcaseDensity,
	type ShowcaseFontSize,
	type ShowcaseRadius,
	type ShowcaseTheme,
	showcaseDensityOptions,
	showcaseFontSizeOptions,
	showcaseRadiusOptions,
	showcaseThemeOptions,
	useShowcaseSettings,
} from "../../showcase-settings-context";

export function ShowcaseAppearance() {
	const {
		settings,
		setTheme,
		setDensity,
		setRadius,
		setFontSize,
		resetSettings,
	} = useShowcaseSettings();
	return (
		<section
			className="showcase-settings-panel"
			aria-labelledby="appearance-heading"
		>
			<div className="showcase-settings-header">
				<div>
					<h2 id="appearance-heading">Appearance Controls</h2>
					<p>Theme tokens persisted by React Context and localStorage.</p>
				</div>
				<button
					type="button"
					className="demo-button variant-outline"
					onClick={resetSettings}
				>
					Reset
				</button>
			</div>
			<div className="settings-grid">
				<label className="settings-field" htmlFor="showcase-theme">
					<span>Theme Color</span>
					<select
						id="showcase-theme"
						value={settings.theme}
						onChange={(event) => setTheme(event.target.value as ShowcaseTheme)}
					>
						{showcaseThemeOptions.map((option) => (
							<option key={option.value} value={option.value}>
								{option.label}
							</option>
						))}
					</select>
				</label>
				<div className="settings-field">
					<span>Density</span>
					<div className="settings-button-row">
						{showcaseDensityOptions.map((option) => (
							<button
								type="button"
								key={option.value}
								className={settings.density === option.value ? "active" : ""}
								aria-pressed={settings.density === option.value}
								onClick={() => setDensity(option.value as ShowcaseDensity)}
							>
								{option.label}
							</button>
						))}
					</div>
				</div>
				<div className="settings-field">
					<span>Corner Radius</span>
					<div className="settings-button-row">
						{showcaseRadiusOptions.map((option) => (
							<button
								type="button"
								key={option.value}
								className={settings.radius === option.value ? "active" : ""}
								aria-pressed={settings.radius === option.value}
								onClick={() => setRadius(option.value as ShowcaseRadius)}
							>
								{option.label}
							</button>
						))}
					</div>
				</div>
				<div className="settings-field">
					<span>Font Size</span>
					<div className="settings-button-row">
						{showcaseFontSizeOptions.map((option) => (
							<button
								type="button"
								key={option.value}
								className={settings.fontSize === option.value ? "active" : ""}
								aria-pressed={settings.fontSize === option.value}
								onClick={() => setFontSize(option.value as ShowcaseFontSize)}
							>
								{option.label}
							</button>
						))}
					</div>
				</div>
			</div>
			<div className="theme-preview-row">
				{showcaseThemeOptions.map((option) => (
					<button
						type="button"
						key={option.value}
						className={
							settings.theme === option.value
								? "theme-swatch active"
								: "theme-swatch"
						}
						aria-label={option.label}
						aria-pressed={settings.theme === option.value}
						onClick={() => setTheme(option.value as ShowcaseTheme)}
						style={
							{
								"--swatch-color": option.swatch,
							} as CSSProperties & Record<"--swatch-color", string>
						}
					/>
				))}
			</div>
		</section>
	);
}
