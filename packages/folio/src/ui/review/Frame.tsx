import { useRuntime } from "../context";

const KINDS = ["modified", "removed", "moved", "added"] as const;
type Kind = (typeof KINDS)[number];

/** A dashed frame that runs around what is about to change. */
export const Frame = ({
	kind,
	joins = "",
}: {
	kind: Kind | "busy";
	joins?: string;
}) => (
	<svg className={`fo-review-frame is-${kind}${joins}`} aria-hidden="true">
		<rect width="100%" height="100%" rx="10" />
	</svg>
);

/** The frame around a block, and what is about to happen to it; nothing, when that is next to it. */
export function Coming({ coming }: { coming: string }) {
	const { t } = useRuntime();
	const words = coming.split(" ");
	const kinds = KINDS.filter((kind) => words.includes(kind));
	if (!kinds.length) return null;
	const number = / n(\d+)/.exec(coming)?.[1];
	const count = Number(/ x(\d+)/.exec(coming)?.[1] ?? 1);
	const up = words.includes("up");
	const joins = `${up ? " joins-up" : ""}${words.includes("down") ? " joins-down" : ""}`;
	return (
		<>
			<Frame kind={kinds[kinds.length - 1]} joins={joins} />
			{up ? null : (
				<span className="fo-review-tells" aria-hidden="true">
					{kinds.map((kind) => (
						<span key={kind} className={`fo-review-tell is-${kind}`}>
							{kind === "moved" && number ? (
								<span className="fo-review-number">{number}</span>
							) : null}
							{count > 1
								? t(`review.coming.${kind as "modified" | "removed"}Many`, {
										count,
									})
								: t(`review.coming.${kind}`)}
						</span>
					))}
				</span>
			)}
		</>
	);
}
