import {
	type RefObject,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { useEditor, useRuntime } from "../context";
import { LazyBoundary, lazyPart } from "../LazyPart";
import { retryableImport } from "../lazyImport";

// Only load the panel once it is opened.
const importPanel = retryableImport(() => import("./FindPanel"));
const FindPanel = lazyPart(() =>
	importPanel().then((module) => module.default),
);

interface FindProps {
	/** Gets what opens the panel, for `openFind()`. */
	opener: RefObject<(() => void) | null>;
	/** Ctrl/⌘F opens it too. */
	shortcut: boolean;
}

export function Find(props: FindProps) {
	const mode = useEditor((state) => state.mode);
	return mode === "wysiwyg" || mode === "split" ? (
		<BlockFind key={mode} {...props} />
	) : null;
}

function BlockFind({ opener: openRef, shortcut }: FindProps) {
	const { layer, root } = useRuntime();
	const [open, setOpen] = useState(false);
	const panel = useRef<HTMLElement>(null);
	const input = useRef<HTMLInputElement>(null);
	const opener = useRef<HTMLElement | null>(null);

	const close = useCallback(() => {
		const active = layer.ownerDocument.activeElement;
		if (panel.current?.contains(active)) {
			const target = opener.current?.isConnected
				? opener.current
				: root.current?.querySelector<HTMLElement>(
						":scope > .fo-workspace .fo-block-list",
					);
			target?.focus({ preventScroll: true });
		}
		opener.current = null;
		setOpen(false);
	}, [layer, root]);

	const show = useCallback(() => {
		if (input.current) {
			input.current.focus({ preventScroll: true });
			input.current.select();
		} else if (!opener.current) {
			opener.current = layer.ownerDocument.activeElement as HTMLElement | null;
			setOpen(true);
		}
	}, [layer]);

	useEffect(() => {
		openRef.current = show;
		return () => {
			openRef.current = null;
		};
	}, [openRef, show]);

	useEffect(() => {
		const doc = layer.ownerDocument;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing) return;
			const active = doc.activeElement as HTMLElement | null;
			const owner = active?.closest(".folio, .folio-layer");
			if (!owner || (owner !== root.current && owner !== layer)) return;

			if (event.key === "Escape" && opener.current) {
				event.preventDefault();
				event.stopPropagation();
				close();
			} else if (
				shortcut &&
				(event.metaKey || event.ctrlKey) &&
				!event.altKey &&
				!event.shiftKey &&
				event.key.toLowerCase() === "f"
			) {
				event.preventDefault();
				show();
			}
		};
		doc.addEventListener("keydown", onKeyDown, true);
		return () => doc.removeEventListener("keydown", onKeyDown, true);
	}, [close, layer, root, shortcut, show]);

	return open ? (
		<LazyBoundary part="find" kind="floating" onClose={close}>
			<FindPanel close={close} panel={panel} input={input} opener={opener} />
		</LazyBoundary>
	) : null;
}
