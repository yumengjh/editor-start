/**
 * Fractional-index sort keys (the scheme popularised by Figma and
 * rocicorp/fractional-indexing): a variable-length "integer" head plus a
 * base-62 fraction. Appending or prepending grows keys logarithmically,
 * inserting between two keys always succeeds, and keys compare with plain
 * code-unit order (`<` in JavaScript, binary collation in SQL).
 */

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const ZERO = DIGITS[0];
const SMALLEST_INTEGER = `A${ZERO.repeat(26)}`;

function midpoint(a: string, b: string | null): string {
	if (b !== null && a >= b) throw new Error(`Bad key range: ${a} >= ${b}`);
	if (a.endsWith(ZERO) || b?.endsWith(ZERO)) throw new Error("Trailing zero");
	if (b !== null) {
		let n = 0;
		while ((a[n] ?? ZERO) === b[n]) n++;
		if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
	}
	const digitA = a ? DIGITS.indexOf(a[0]) : 0;
	const digitB = b !== null ? DIGITS.indexOf(b[0]) : DIGITS.length;
	if (digitB - digitA > 1) return DIGITS[Math.round((digitA + digitB) / 2)];
	if (b !== null && b.length > 1) return b.slice(0, 1);
	return DIGITS[digitA] + midpoint(a.slice(1), null);
}

function integerLength(head: string): number {
	if (head >= "a" && head <= "z") return head.charCodeAt(0) - 97 + 2;
	if (head >= "A" && head <= "Z") return 90 - head.charCodeAt(0) + 2;
	throw new Error(`Bad key head: ${head}`);
}

function integerPart(key: string): string {
	const length = integerLength(key[0]);
	if (length > key.length) throw new Error(`Bad key: ${key}`);
	return key.slice(0, length);
}

/** Throw unless `key` is a well-formed sort key. */
export function validateKey(key: string): void {
	if (key === SMALLEST_INTEGER) throw new Error(`Bad key: ${key}`);
	const integer = integerPart(key);
	for (const char of key) {
		if (!DIGITS.includes(char)) throw new Error(`Bad key: ${key}`);
	}
	if (key.slice(integer.length).endsWith(ZERO))
		throw new Error(`Bad key: ${key}`);
}

function incrementInteger(x: string): string | null {
	const [head, ...digits] = x.split("");
	let carry = true;
	for (let i = digits.length - 1; carry && i >= 0; i--) {
		const d = DIGITS.indexOf(digits[i]) + 1;
		if (d === DIGITS.length) digits[i] = ZERO;
		else {
			digits[i] = DIGITS[d];
			carry = false;
		}
	}
	if (!carry) return head + digits.join("");
	if (head === "Z") return `a${ZERO}`;
	if (head === "z") return null;
	const next = String.fromCharCode(head.charCodeAt(0) + 1);
	if (next > "a") digits.push(ZERO);
	else digits.pop();
	return next + digits.join("");
}

function decrementInteger(x: string): string | null {
	const [head, ...digits] = x.split("");
	const last = DIGITS[DIGITS.length - 1];
	let borrow = true;
	for (let i = digits.length - 1; borrow && i >= 0; i--) {
		const d = DIGITS.indexOf(digits[i]) - 1;
		if (d === -1) digits[i] = last;
		else {
			digits[i] = DIGITS[d];
			borrow = false;
		}
	}
	if (!borrow) return head + digits.join("");
	if (head === "a") return `Z${last}`;
	if (head === "A") return null;
	const next = String.fromCharCode(head.charCodeAt(0) - 1);
	if (next < "Z") digits.push(last);
	else digits.pop();
	return next + digits.join("");
}

/** A key strictly between `a` and `b` (`null` = open end). */
export function keyBetween(a: string | null, b: string | null): string {
	if (a !== null) validateKey(a);
	if (b !== null) validateKey(b);
	if (a !== null && b !== null && a >= b) {
		throw new Error(`Bad key range: ${a} >= ${b}`);
	}
	if (a === null) {
		if (b === null) return `a${ZERO}`;
		const ib = integerPart(b);
		const fb = b.slice(ib.length);
		if (ib === SMALLEST_INTEGER) return ib + midpoint("", fb);
		if (ib < b) return ib;
		const res = decrementInteger(ib);
		if (res === null) throw new Error("Cannot decrement any more");
		return res;
	}
	if (b === null) {
		const ia = integerPart(a);
		const fa = a.slice(ia.length);
		const next = incrementInteger(ia);
		return next === null ? ia + midpoint(fa, null) : next;
	}
	const ia = integerPart(a);
	const fa = a.slice(ia.length);
	const ib = integerPart(b);
	const fb = b.slice(ib.length);
	if (ia === ib) return ia + midpoint(fa, fb);
	const next = incrementInteger(ia);
	if (next === null) throw new Error("Cannot increment any more");
	if (next < b) return next;
	return ia + midpoint(fa, null);
}

/** `n` ascending keys strictly between `a` and `b`, spread evenly. */
export function keysBetween(
	a: string | null,
	b: string | null,
	n: number,
): string[] {
	if (n <= 0) return [];
	if (n === 1) return [keyBetween(a, b)];
	if (b === null) {
		const keys: string[] = [];
		let current = a;
		for (let i = 0; i < n; i++) {
			current = keyBetween(current, null);
			keys.push(current);
		}
		return keys;
	}
	if (a === null) {
		const keys: string[] = [];
		let current: string | null = b;
		for (let i = 0; i < n; i++) {
			current = keyBetween(null, current);
			keys.push(current);
		}
		return keys.reverse();
	}
	const mid = Math.floor(n / 2);
	const middle = keyBetween(a, b);
	return [
		...keysBetween(a, middle, mid),
		middle,
		...keysBetween(middle, b, n - mid - 1),
	];
}
