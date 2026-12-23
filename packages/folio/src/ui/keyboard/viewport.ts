/**
 * Where the phone keyboard is. Browsers report it only as a smaller visual
 * viewport; apps such as Capacitor may resize the whole web view instead.
 * Both show up as less height than was seen without a keyboard.
 */

/** Less than this is a browser bar sliding in, not a keyboard. */
const MIN_KEYBOARD = 120;

export class KeyboardViewport {
	private width = 0;
	/** The height without a keyboard. */
	full = 0;
	/** The keyboard's height when it last showed; 0 before that. */
	private last = 0;
	/** While it slides, heights on the way are not the keyboard's. */
	hold = false;

	/** Current visible area in the coordinates of `position: fixed`. */
	read() {
		const vv = window.visualViewport;
		const scale = vv?.scale ?? 1;
		const height = (vv?.height ?? window.innerHeight) * scale;
		const width = (vv?.width ?? window.innerWidth) * scale;
		// Turned: what was measured no longer holds.
		if (Math.abs(width - this.width) > 50) {
			this.width = width;
			this.full = 0;
			this.last = 0;
		}
		this.full = Math.max(this.full, height);
		const covered = this.full - height;
		const open = covered > MIN_KEYBOARD;
		if (open && !this.hold) this.last = covered;
		return {
			top: vv?.offsetTop ?? 0,
			height: vv?.height ?? window.innerHeight,
			open,
			/** As far up as it was before. */
			whole: open && covered >= this.last - 1,
		};
	}

	/** Height for a panel that stands in for the keyboard. */
	get panelHeight() {
		return this.last || Math.round(Math.min(340, this.full * 0.42));
	}
}

/**
 * One for the page: an editor opened with the keyboard already on its way up
 * would never see the height without it.
 */
export const keyboardViewport = new KeyboardViewport();
