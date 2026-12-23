import { useTranslation } from "react-i18next";
import { changeSkin, otherSkin, SKIN_ICON, useSkin } from "../lib/skin";

/** Changes the look of the site, on pages without the editor's own header. */
export function SkinSwitch() {
	const { t } = useTranslation();
	const skin = useSkin();
	const label = t(`app.skin.${skin ?? "label"}`);
	return (
		<button
			type="button"
			className="site-skin"
			title={label}
			aria-label={label}
			onClick={() => skin && changeSkin(otherSkin(skin))}
			// biome-ignore lint/security/noDangerouslySetInnerHtml: our own icon
			dangerouslySetInnerHTML={{ __html: SKIN_ICON }}
		/>
	);
}
