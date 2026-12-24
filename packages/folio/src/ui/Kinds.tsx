import type { Kind, SlashItem } from "../blocks/registry";
import { useRuntime } from "./context";
import { keepFocus, MenuItem } from "./Dropdown";
import { Icons } from "./icons";

/** The item itself, as the kind that was picked. */
export const asKind = (item: SlashItem, kind: Kind): SlashItem => ({
	...item,
	id: `${item.id}-${kind.id}`,
	label: kind.label,
	icon: kind.icon,
	hint: undefined,
	props: { ...item.props, ...kind.props },
	kinds: undefined,
	color: kind.color,
});

/** All of them, for an item that has some. */
export const kindsOf = (item: SlashItem) =>
	(item.kinds ?? []).map((kind) => asKind(item, kind));

/** The row that leads back to the list this one took the place of. */
export function BackRow({ label, onBack }: { label: string; onBack(): void }) {
	return (
		<button
			type="button"
			className="fo-menu-back"
			onMouseDown={keepFocus}
			onClick={onBack}
		>
			<Icons.ChevronRight size={14} style={{ transform: "rotate(180deg)" }} />
			{label}
		</button>
	);
}

/** Which kind of it, in the place of the menu it was picked in. */
export function KindRows({
	item,
	onBack,
	onPick,
}: {
	item: SlashItem;
	onBack(): void;
	onPick(item: SlashItem): void;
}) {
	const { t } = useRuntime();
	return (
		<>
			<BackRow label={t(item.label)} onBack={onBack} />
			{kindsOf(item).map((kind) => {
				const Icon = kind.icon;
				return (
					<MenuItem
						key={kind.id}
						icon={<Icon size={16} style={{ color: kind.color }} />}
						label={t(kind.label)}
						onClick={() => onPick(kind)}
					/>
				);
			})}
		</>
	);
}
