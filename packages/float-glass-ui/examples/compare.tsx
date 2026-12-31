import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Gallery } from "./gallery";
import { NotesExample } from "./main";
import { Icon, Switch, useSlidingIndicator } from "../src";
import { Photo, type Scene } from "./photo";
import "../style.css";
import "./compare.css";
import { Showcase } from "./Showcase";
import { Stage } from "./Stage";

const scenes = [
	["toolbar", "工具栏", "grid"],
	["menu", "操作菜单", "list"],
	["settings", "设置菜单", "settings"],
	["confirm", "确认弹窗", "select"],
	["form", "表单弹窗", "write"],
] as const;
const backgrounds = [
	["lake", "湖泊"],
	["cabin", "木屋"],
	["night", "星空"],
] as const;

interface Preferences {
	theme: "light" | "dark";
	glass: boolean;
	photo: string;
}

function Preview({
	original,
	scene,
	preferences,
}: {
	original: boolean;
	scene: Scene;
	preferences: Preferences;
}) {
	const frame = useRef<HTMLIFrameElement>(null);
	const label = original ? "原版" : "新组件";
	const component = {
		toolbar: original ? "Islands" : "Toolbar",
		menu: original ? "Menu" : "MenuButton",
		settings: original ? "Menu" : "SettingsMenu",
		confirm: "Confirm",
		form: original ? "Sheet + 表单" : "FormDialog",
	}[scene];

	// Update the environment in place so an open menu or a draft keeps its state.
	function sync() {
		const root = frame.current?.contentDocument?.documentElement;
		if (!root) return;
		root.dataset.theme = preferences.theme;
		root.dataset.glass = preferences.glass ? "on" : "off";
		root.dataset.photo = preferences.photo;
	}
	useLayoutEffect(sync);

	return (
		<section className="preview" aria-label={label}>
			<h2>
				<span className={original ? "original" : "new"}>{label}</span>
				<code>{component}</code>
			</h2>
			<iframe
				ref={frame}
				title={label}
				onLoad={sync}
				src={`?side=${original ? "original" : "new"}&scene=${scene}`}
			/>
		</section>
	);
}

const pages = [
	["demo", "组件演示"],
	["compare", "组件对照"],
	["gallery", "旅行手记"],
] as const;
function currentPage() {
	const params = new URLSearchParams(location.search);
	return params.has("gallery")
		? "gallery"
		: params.has("compare")
			? "compare"
			: "demo";
}

function Comparison() {
	const [page, setPage] = useState(currentPage);
	const nav = useSlidingIndicator<HTMLElement>('[aria-current="page"]');
	const themes = useSlidingIndicator('[aria-pressed="true"]');
	const strip = useSlidingIndicator<HTMLElement>('[aria-pressed="true"]');
	useEffect(() => {
		const readLocation = () => setPage(currentPage());
		window.addEventListener("popstate", readLocation);
		return () => window.removeEventListener("popstate", readLocation);
	}, []);
	useEffect(() => {
		document.title =
			"Float Glass · " + pages.find(([key]) => key === page)?.[1];
	}, [page]);
	const [scene, setScene] = useState<Scene>("menu");
	const [replay, setReplay] = useState(0);
	const [theme, setTheme] = useState<Preferences["theme"]>("light");
	const [glass, setGlass] = useState(true);
	const [photo, setPhoto] = useState("lake");
	const preferences = { theme, glass, photo };
	return (
		<div
			className="comparison"
			data-skin="float-glass"
			data-theme={theme}
			data-glass={glass ? "on" : "off"}
		>
			<header className="demo-header">
				<div className="demo-width">
					<h1>
						<span className="mark" aria-hidden="true" />
						Float Glass
					</h1>
					<nav
						className="example-links fgui-sliding"
						aria-label="示例导航"
						ref={nav}
					>
						{pages.map(([key, label]) => (
							<a
								key={key}
								href={`?${key}`}
								aria-current={key === page ? "page" : undefined}
								onClick={(event) => {
									if (
										event.ctrlKey ||
										event.metaKey ||
										event.shiftKey ||
										event.altKey
									)
										return;
									event.preventDefault();
									if (page !== key) {
										history.pushState(null, "", event.currentTarget.href);
										setPage(key);
									}
								}}
							>
								{label}
							</a>
						))}
					</nav>
					<div className="appearance">
						<Switch label="毛玻璃" checked={glass} onChange={setGlass} />
						<div className="choices theme fgui-sliding" ref={themes}>
							<button
								type="button"
								aria-pressed={theme === "light"}
								onClick={() => setTheme("light")}
							>
								<svg aria-hidden="true" viewBox="0 0 24 24">
									<circle cx="12" cy="12" r="4" />
									<path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
								</svg>
								<span>浅色</span>
							</button>
							<button
								type="button"
								aria-pressed={theme === "dark"}
								onClick={() => setTheme("dark")}
							>
								<svg aria-hidden="true" viewBox="0 0 24 24">
									<path d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z" />
								</svg>
								<span>深色</span>
							</button>
						</div>
					</div>
				</div>
			</header>
			{page === "demo" ? (
				<Showcase
					theme={theme}
					glass={glass}
					initial={new URLSearchParams(location.search).get("demo")}
				/>
			) : page === "gallery" ? (
				<Gallery />
			) : (
				<main className="demo-width">
					<div className="controls">
						<nav
							className="choices scenes fgui-sliding"
							ref={strip}
							aria-label="组件"
						>
							{scenes.map(([key, label, icon]) => (
								<button
									type="button"
									key={key}
									aria-pressed={scene === key}
									onClick={() => {
										setScene(key);
										setReplay(replay + 1);
									}}
								>
									<Icon name={icon} size={19} />
									{label}
								</button>
							))}
						</nav>
						<button
							type="button"
							className="replay"
							onClick={() => setReplay(replay + 1)}
						>
							<Icon name="restore" size={19} />
							重新演示
						</button>
					</div>
					<div className="panes" key={replay}>
						<Preview original scene={scene} preferences={preferences} />
						<Preview original={false} scene={scene} preferences={preferences} />
					</div>
					<footer>
						<div className="backgrounds">
							背景
							{backgrounds.map(([key, label]) => (
								<button
									type="button"
									key={key}
									data-photo={key}
									aria-pressed={photo === key}
									aria-label={label}
									title={label}
									onClick={() => setPhoto(key)}
								/>
							))}
						</div>
						<a href="?note">
							笔记示例 <Icon name="next" size={16} />
						</a>
					</footer>
				</main>
			)}
		</div>
	);
}

const params = new URLSearchParams(location.search);
const root = createRoot(document.getElementById("root")!);
if (params.has("stage")) {
	document.documentElement.dataset.skin = "float-glass";
	root.render(<Stage />);
} else if (params.has("note")) {
	root.render(<NotesExample />);
} else {
	if (params.has("side")) {
		document.documentElement.dataset.skin = "float-glass";
		const scene =
			scenes.find(([key]) => key === params.get("scene"))?.[0] ?? "menu";
		root.render(
			<Photo original={params.get("side") === "original"} scene={scene} />,
		);
	} else {
		root.render(<Comparison />);
	}
}
