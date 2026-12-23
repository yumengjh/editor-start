import {
	type CSSProperties,
	forwardRef,
	useEffect,
	useImperativeHandle,
	useRef,
	useState,
} from "react";
import { createBoard } from "./index";
import type { Board, BoardOptions } from "./options";

export * from "./index";

export interface YueBoardProps extends BoardOptions {
	/** Style of the element around the board; give it a height. */
	style?: CSSProperties;
}

const CALLBACKS = [
	"uploadImage",
	"onChange",
	"onDone",
	"onReady",
	"onError",
] as const;
/** Options that can change while the board is mounted. */
const LIVE = [
	"locale",
	"messages",
	"theme",
	"readOnly",
	"tools",
	"background",
	"className",
] as const;

/** `data` is the board to start with; call `ref.setData()` to replace it. */
export const YueBoard = forwardRef<Board | null, YueBoardProps>(
	function YueBoard({ style, ...options }, ref) {
		const host = useRef<HTMLDivElement>(null);
		const latest = useRef(options);
		latest.current = options;
		const [board, setBoard] = useState<Board | null>(null);
		useImperativeHandle<Board | null, Board | null>(ref, () => board, [board]);

		// Always the current callbacks, without touching the board for new ones.
		const callbacks = () => {
			const out: Record<string, unknown> = {};
			for (const name of CALLBACKS)
				out[name] =
					latest.current[name] &&
					((...args: unknown[]) =>
						(latest.current[name] as (...a: unknown[]) => unknown)?.(...args));
			return out as Partial<BoardOptions>;
		};
		const given = CALLBACKS.map((name) => Boolean(options[name])).join();
		const live = JSON.stringify(LIVE.map((name) => options[name] ?? null));

		// biome-ignore lint/correctness/useExhaustiveDependencies: mounted once per storage key; other options are updated below
		useEffect(() => {
			if (!host.current) return;
			const created = createBoard(host.current, {
				...latest.current,
				...callbacks(),
			});
			setBoard(created);
			return () => {
				setBoard(null);
				created.destroy();
			};
		}, [options.storageKey]);

		const seen = useRef(`${given}${live}`);
		// biome-ignore lint/correctness/useExhaustiveDependencies: `given` and `live` stand for the options they list
		useEffect(() => {
			if (!board || seen.current === `${given}${live}`) return;
			seen.current = `${given}${live}`;
			const next: Record<string, unknown> = callbacks();
			for (const name of LIVE) next[name] = latest.current[name];
			board.update(next);
		}, [board, given, live]);

		return <div ref={host} style={{ height: "100%", ...style }} />;
	},
);
