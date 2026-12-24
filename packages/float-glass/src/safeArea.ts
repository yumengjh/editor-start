/**
 * Whether the insets are those of the page. Chrome on iOS tells a page with
 * `viewport-fit=cover` how much the notch and the home indicator cover of the
 * screen, although its own bars lie between them and the page. A page that has
 * something of the notch reaches the top of the screen: it is as high.
 */
export function reachesEdges(top: number, page: number, screen: number) {
	return top <= 0 || screen - page < top;
}

/**
 * For web pages, not for apps: without it the islands stay away from edges
 * that nothing covers. Sets `--safe-area-inset-top` and `-bottom` on the page
 * to 0 while the browser's bars are there. Returns what ends it.
 */
export function fitSafeArea(): () => void {
	const page = document.documentElement;
	const probe = document.createElement("div");
	probe.style.cssText =
		"position:fixed;visibility:hidden;pointer-events:none;height:0;padding-top:env(safe-area-inset-top,0px)";
	page.append(probe);
	const names = ["--safe-area-inset-top", "--safe-area-inset-bottom"];
	const measure = () => {
		const top = Number.parseFloat(getComputedStyle(probe).paddingTop) || 0;
		// iOS turns the page and not what it says of the screen.
		const sides = [screen.width, screen.height].sort((a, b) => a - b);
		const upright = innerHeight >= innerWidth;
		const fits = reachesEdges(top, innerHeight, sides[upright ? 1 : 0]);
		for (const name of names)
			if (fits) page.style.removeProperty(name);
			else page.style.setProperty(name, "0px");
	};
	measure();
	window.addEventListener("resize", measure);
	return () => {
		window.removeEventListener("resize", measure);
		probe.remove();
		for (const name of names) page.style.removeProperty(name);
	};
}
