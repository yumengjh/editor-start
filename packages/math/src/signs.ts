/** A key that puts something into the source: `|` is where one goes on. */
export interface Sign {
	/** As LaTeX, drawn like any formula. */
	shows?: string;
	/** Or as it is typed. */
	types?: string;
	puts: string;
}

const letter = (tex: string): Sign => ({ shows: tex, puts: `${tex} ` });

/**
 * What a phone's keyboard has on its second or third page comes first, then
 * what one looks up. Selected text goes to where the caret would.
 */
export const SIGNS: Sign[] = [
	{ types: "\\", puts: "\\|" },
	{ types: "{ }", puts: "{|}" },
	{ shows: "x^{2}", puts: "^{|}" },
	{ shows: "x_{2}", puts: "_{|}" },
	{ shows: "\\frac{a}{b}", puts: "\\frac{|}{}" },
	{ shows: "\\sqrt{x}", puts: "\\sqrt{|}" },
	{ shows: "(\\;)", puts: "\\left( | \\right)" },
	{ shows: "\\sum", puts: "\\sum_{|}^{}" },
	{ shows: "\\int", puts: "\\int_{|}^{}" },
	{ shows: "\\lim", puts: "\\lim_{| \\to }" },
	{
		shows: "\\bigl[\\begin{smallmatrix}a&b\\\\c&d\\end{smallmatrix}\\bigr]",
		puts: "\\begin{bmatrix} | & \\\\ & \\end{bmatrix}",
	},
	{
		shows: "\\bigl\\{\\begin{smallmatrix}a\\\\b\\end{smallmatrix}",
		puts: "\\begin{cases} | & \\\\ & \\end{cases}",
	},
	{ shows: "\\text{Aa}", puts: "\\text{|}" },
	{ shows: "\\vec{a}", puts: "\\vec{|}" },
	...[
		"\\times",
		"\\cdot",
		"\\pm",
		"\\le",
		"\\ge",
		"\\ne",
		"\\approx",
		"\\to",
		"\\Rightarrow",
		"\\infty",
		"\\partial",
		"\\in",
		"\\alpha",
		"\\beta",
		"\\gamma",
		"\\theta",
		"\\lambda",
		"\\mu",
		"\\pi",
		"\\sigma",
		"\\varphi",
		"\\omega",
		"\\Delta",
	].map(letter),
];
