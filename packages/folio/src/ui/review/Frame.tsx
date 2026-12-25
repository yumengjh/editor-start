import { useRuntime } from "../context";

const KINDS = ["modified", "removed", "moved", "added"] as const;
type Kind = (typeof KINDS)[number];

/** A dashed frame that runs around what is about to change. */
export const Frame = ({ kind }: { kind: Kind }) => (
	<svg className={`fo-review-frame is-${kind}`} aria-hidden="true">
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
	return (
		<>
			<Frame kind={kinds[kinds.length - 1]} />
			<span className="fo-review-tells" aria-hidden="true">
				{kinds.map((kind) => (
					<span key={kind} className={`fo-review-tell is-${kind}`}>
						{kind === "moved" && number ? (
							<span className="fo-review-number">{number}</span>
						) : null}
						{t(`review.coming.${kind}`)}
					</span>
				))}
			</span>
		</>
	);
}
