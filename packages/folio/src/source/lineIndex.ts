export interface StyleFence {
	/** Source line that opens the style scanner's fence. */
	from: number;
	/** First line after the closing marker, or Infinity at EOF. */
	to: number;
}

export function countNewlines(text: string): number {
	let count = 0;
	for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1))
		count++;
	return count;
}

/** Index the same LF, CRLF and CR boundaries accepted by the Markdown parser. */
export function indexLines(markdown: string): Uint32Array {
	const starts = [0];
	for (let offset = 0; offset < markdown.length; offset++) {
		const code = markdown.charCodeAt(offset);
		if (code === 13 && markdown.charCodeAt(offset + 1) === 10) offset++;
		if (code === 13 || code === 10) starts.push(offset + 1);
	}
	return Uint32Array.from(starts);
}

export function lineAtOffset(starts: Uint32Array, offset: number): number {
	let low = 0;
	let high = starts.length;
	while (high - low > 1) {
		const mid = (low + high) >>> 1;
		if (starts[mid] <= offset) low = mid;
		else high = mid;
	}
	return low;
}

type LineText = Pick<string, "length" | "charCodeAt" | "slice">;

export function sourceLine(
	markdown: LineText,
	starts: Uint32Array,
	line: number,
): string {
	let end = starts[line + 1] ?? markdown.length;
	if (markdown.charCodeAt(end - 1) === 10) end--;
	if (markdown.charCodeAt(end - 1) === 13) end--;
	return markdown.slice(starts[line], end);
}

/** Record the fence state that controls trailing style comments in parseWithMap. */
export function styleFences(
	markdown: LineText,
	starts: Uint32Array,
): StyleFence[] {
	const fences: StyleFence[] = [];
	let open = "";
	let from = 0;
	for (let line = 0; line < starts.length; line++) {
		const marker = sourceLine(markdown, starts, line).match(
			/^\s*(`{3,}|~{3,})/,
		)?.[1];
		if (!marker) continue;
		if (!open) {
			open = marker;
			from = line;
		} else if (marker.startsWith(open)) {
			fences.push({ from, to: line + 1 });
			open = "";
		}
	}
	if (open) fences.push({ from, to: Infinity });
	return fences;
}

/** Look up the style scanner state immediately before a source line. */
export function styleFenceAt(
	fences: readonly StyleFence[],
	line: number,
): StyleFence | undefined {
	let low = 0;
	let high = fences.length;
	while (low < high) {
		const mid = (low + high) >>> 1;
		if (fences[mid].from < line) low = mid + 1;
		else high = mid;
	}
	const fence = fences[low - 1];
	if (fence && line < fence.to) return fence;
}

export function spliceLineStarts(
	old: Uint32Array,
	local: Uint32Array,
	fromLine: number,
	toLine: number,
	characterDelta: number,
): Uint32Array {
	const offset = old[fromLine];
	if (
		characterDelta === 0 &&
		local.length === toLine - fromLine + 1 &&
		local.every((start, index) => offset + start === old[fromLine + index])
	)
		return old;
	const next = new Uint32Array(
		fromLine + local.length + old.length - toLine - 1,
	);
	next.set(old.subarray(0, fromLine));
	for (let i = 0; i < local.length; i++) next[fromLine + i] = offset + local[i];
	const suffix = old.subarray(toLine + 1);
	const after = fromLine + local.length;
	if (characterDelta === 0) next.set(suffix, after);
	else
		for (let i = 0; i < suffix.length; i++)
			next[after + i] = suffix[i] + characterDelta;
	return next;
}

export function spliceStyleFences(
	old: readonly StyleFence[],
	local: readonly StyleFence[],
	fromLine: number,
	toLine: number,
	lineDelta: number,
): readonly StyleFence[] {
	let first = 0;
	while (first < old.length && old[first].to <= fromLine) first++;
	let last = first;
	while (last < old.length && old[last].from < toLine) last++;
	if (lineDelta === 0 && first === last && local.length === 0) return old;
	const fences = old.slice(0, first);
	for (const fence of local) {
		fences.push({ from: fence.from + fromLine, to: fence.to + fromLine });
	}
	for (let index = last; index < old.length; index++) {
		const fence = old[index];
		fences.push(
			lineDelta === 0
				? fence
				: { from: fence.from + lineDelta, to: fence.to + lineDelta },
		);
	}
	return fences;
}
