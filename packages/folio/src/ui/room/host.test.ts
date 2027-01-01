import { expect, it } from "vitest";
import { mostOf } from "./host";

it("gives what the one that needs most does, of each side", () => {
	expect(mostOf([])).toEqual({ left: 0, right: 0 });
	expect(mostOf([{ right: 48 }, { left: 280, right: 10 }, {}])).toEqual({
		left: 280,
		right: 48,
	});
});
