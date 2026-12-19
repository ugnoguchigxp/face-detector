import type { FacePartsSpec } from "@shared/schemas/faceparts.schema";
import { NO_APPEARANCE_TEXT } from "./labels";
import { PanelSection } from "./panel-section";
import { buildColorRows } from "./view-model";

/** 肌・髪・瞳・唇の色見本と 16 進の値（外見の解析結果があるときだけ）。 */
export function ColorSection({ colors }: { colors: FacePartsSpec["colors"] }) {
	return (
		<PanelSection label="色">
			<ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 lg:grid-cols-4">
				{buildColorRows(colors).map((item) => (
					<li
						key={item.key}
						data-color={item.key}
						className="flex items-center gap-3 rounded-control border border-border p-2"
					>
						{item.swatch ? (
							<span
								aria-hidden="true"
								data-swatch={item.swatch}
								style={{ backgroundColor: item.swatch }}
								className="inline-block h-8 w-8 shrink-0 rounded-control border border-border-strong"
							/>
						) : null}
						<span className="flex flex-col text-sm">
							<span className="font-medium text-ink">{item.label}</span>
							{item.text === null ? (
								<span className="text-xs text-muted-strong">
									{NO_APPEARANCE_TEXT}
								</span>
							) : (
								<code className="text-xs">{item.text}</code>
							)}
						</span>
					</li>
				))}
			</ul>
		</PanelSection>
	);
}
