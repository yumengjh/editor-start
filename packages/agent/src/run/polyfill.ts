export {};

interface PromiseResolvers<T> {
	promise: Promise<T>;
	resolve: (value: T | PromiseLike<T>) => void;
	reject: (reason?: unknown) => void;
}

declare global {
	interface PromiseConstructor {
		withResolvers<T>(): PromiseResolvers<T>;
	}
}

function define(
	target: object,
	key: PropertyKey,
	value: unknown,
	enumerable = false,
): void {
	Object.defineProperty(target, key, {
		value,
		enumerable,
		writable: true,
		configurable: true,
	});
}

/** By this name, or a linter would have it call itself. */
const owns = Object.prototype.hasOwnProperty;

function asObject(value: unknown): object {
	if (value == null) throw new TypeError("Expected an object");
	return Object(value);
}

function toInteger(value: unknown): number {
	return Math.trunc(+(value as number)) || 0;
}

function lengthOf(items: ArrayLike<unknown>): number {
	return Math.min(
		Math.max(toInteger(items.length), 0),
		Number.MAX_SAFE_INTEGER,
	);
}

if (typeof Object.hasOwn !== "function") {
	define(
		Object,
		"hasOwn",
		{
			hasOwn(value: unknown, key: PropertyKey): boolean {
				return Reflect.apply(owns, asObject(value), [key]);
			},
		}.hasOwn,
	);
}

if (typeof Array.prototype.at !== "function") {
	define(
		Array.prototype,
		"at",
		{
			at(this: ArrayLike<unknown>, index: number): unknown {
				const items = asObject(this) as ArrayLike<unknown>;
				const length = lengthOf(items);
				const offset = toInteger(index);
				const position = offset < 0 ? length + offset : offset;
				return position >= 0 && position < length ? items[position] : undefined;
			},
		}.at,
	);
}

if (typeof Reflect.get(Array.prototype, "findLast") !== "function") {
	define(
		Array.prototype,
		"findLast",
		{
			findLast(
				this: ArrayLike<unknown>,
				predicate: (
					item: unknown,
					index: number,
					items: ArrayLike<unknown>,
				) => unknown,
				thisArg: unknown = undefined,
			): unknown {
				const items = asObject(this) as ArrayLike<unknown>;
				const length = lengthOf(items);
				if (typeof predicate !== "function")
					throw new TypeError("Expected a predicate");
				for (let index = length - 1; index >= 0; index--) {
					const item = items[index];
					if (
						Function.prototype.call.call(predicate, thisArg, item, index, items)
					)
						return item;
				}
			},
		}.findLast,
	);
}

if (typeof globalThis.structuredClone !== "function") {
	define(
		globalThis,
		"structuredClone",
		{
			structuredClone<T>(
				value: T,
				options: StructuredSerializeOptions | null = null,
			): T {
				if (!arguments.length) throw new TypeError("Expected a value");
				if (options != null && Object(options) !== options)
					throw new TypeError("Expected clone options");
				const transfer = options?.transfer;
				if (transfer !== undefined) {
					if (Object(transfer) !== transfer)
						throw new TypeError("Expected an iterable transfer list");
					for (const item of transfer) {
						if (Object(item) !== item)
							throw new TypeError("Expected a transferable object");
						throw new DOMException(
							"Synchronous transfer is unavailable",
							"DataCloneError",
						);
					}
				}
				// Mark details use the platform's structured serialization without adding a timeline entry.
				return value === undefined
					? value
					: new PerformanceMark("structuredClone", { detail: value }).detail;
			},
		}.structuredClone,
		true,
	);
}

const signalPrototype = AbortSignal.prototype;
const getAborted = Object.getOwnPropertyDescriptor(signalPrototype, "aborted")
	?.get as () => boolean;

if (!("reason" in signalPrototype)) {
	const reasons = new WeakMap<AbortSignal, unknown>();
	const abort = AbortController.prototype.abort;
	const getSignal = Object.getOwnPropertyDescriptor(
		AbortController.prototype,
		"signal",
	)?.get as () => AbortSignal;
	Object.defineProperty(signalPrototype, "reason", {
		get(this: AbortSignal): unknown {
			if (!getAborted.call(this)) return undefined;
			if (!reasons.has(this))
				reasons.set(
					this,
					new DOMException("The operation was aborted", "AbortError"),
				);
			return reasons.get(this);
		},
		configurable: true,
		enumerable: true,
	});
	define(
		AbortController.prototype,
		"abort",
		{
			abort(this: AbortController, reason: unknown = undefined): void {
				const signal = getSignal.call(this);
				if (!getAborted.call(signal)) {
					reasons.set(
						signal,
						reason === undefined
							? new DOMException("The operation was aborted", "AbortError")
							: reason,
					);
				}
				abort.call(this, reason);
			},
		}.abort,
		true,
	);
}

if (typeof signalPrototype.throwIfAborted !== "function") {
	const getReason = Object.getOwnPropertyDescriptor(signalPrototype, "reason")
		?.get as () => unknown;
	define(
		signalPrototype,
		"throwIfAborted",
		{
			throwIfAborted(this: AbortSignal): void {
				if (getAborted.call(this)) throw getReason.call(this);
			},
		}.throwIfAborted,
		true,
	);
}

if (typeof AbortSignal.any !== "function") {
	const getReason = Object.getOwnPropertyDescriptor(signalPrototype, "reason")
		?.get as () => unknown;
	define(
		AbortSignal,
		"any",
		{
			any(signals: Iterable<AbortSignal>): AbortSignal {
				if (Object(signals) !== signals)
					throw new TypeError("Expected iterable signals");
				const sources = new Set<AbortSignal>();
				for (const signal of signals) {
					getAborted.call(signal);
					sources.add(signal);
				}
				const controller = new AbortController();
				for (const source of sources) {
					if (getAborted.call(source)) {
						controller.abort(getReason.call(source));
						return controller.signal;
					}
				}
				function onAbort(event: Event): void {
					const source = event.currentTarget as AbortSignal;
					if (!getAborted.call(source)) return;
					for (const signal of sources)
						EventTarget.prototype.removeEventListener.call(
							signal,
							"abort",
							onAbort,
							true,
						);
					controller.abort(getReason.call(source));
				}
				for (const signal of sources)
					EventTarget.prototype.addEventListener.call(
						signal,
						"abort",
						onAbort,
						true,
					);
				return controller.signal;
			},
		}.any,
		true,
	);
}

if (typeof AbortSignal.timeout !== "function") {
	define(
		AbortSignal,
		"timeout",
		{
			timeout(milliseconds: number): AbortSignal {
				if (!arguments.length) throw new TypeError("Expected milliseconds");
				let remaining = Math.trunc(+milliseconds);
				if (!Number.isSafeInteger(remaining) || remaining < 0)
					throw new TypeError("Invalid timeout");
				const controller = new AbortController();
				function schedule(): void {
					// Timers coerce delays to signed 32-bit integers.
					const delay = Math.min(remaining, 0x7fffffff);
					remaining -= delay;
					setTimeout(() => {
						if (remaining > 0) schedule();
						else
							controller.abort(
								new DOMException("The operation timed out", "TimeoutError"),
							);
					}, delay);
				}
				schedule();
				return controller.signal;
			},
		}.timeout,
		true,
	);
}

if (typeof Promise.withResolvers !== "function") {
	define(
		Promise,
		"withResolvers",
		{
			withResolvers<T>(this: PromiseConstructor): PromiseResolvers<T> {
				let resolve: ((value: T | PromiseLike<T>) => void) | undefined;
				let reject: ((reason?: unknown) => void) | undefined;
				const promise = new this<T>((resolvePromise, rejectPromise) => {
					if (resolve !== undefined || reject !== undefined)
						throw new TypeError("Promise executor called twice");
					resolve = resolvePromise;
					reject = rejectPromise;
				});
				if (typeof resolve !== "function" || typeof reject !== "function")
					throw new TypeError("Invalid promise constructor");
				return { promise, resolve, reject };
			},
		}.withResolvers,
	);
}

const symbols = Symbol as SymbolConstructor & { asyncDispose?: symbol };
if (symbols.asyncDispose === undefined) {
	Object.defineProperty(symbols, "asyncDispose", {
		value: Symbol("Symbol.asyncDispose"),
	});
}

const streamPrototype = ReadableStream.prototype;
const nativeValues = streamPrototype.values;
const nativeIterator = streamPrototype[Symbol.asyncIterator];
if (
	typeof nativeValues !== "function" ||
	typeof nativeIterator !== "function"
) {
	const asyncDispose = symbols.asyncDispose as symbol;
	const fallback = {
		values<T>(
			this: ReadableStream<T>,
			options: ReadableStreamIteratorOptions | null = null,
		) {
			if (options != null && Object(options) !== options)
				throw new TypeError("Expected stream iterator options");
			const preventCancel = Boolean(options?.preventCancel);
			const reader = ReadableStream.prototype.getReader.call(
				this,
			) as ReadableStreamDefaultReader<T>;
			let finished = false;
			let pending: Promise<IteratorResult<T>> | undefined;

			function finish(): void {
				finished = true;
				reader.releaseLock();
			}
			function enqueue(
				step: () => Promise<IteratorResult<T>>,
			): Promise<IteratorResult<T>> {
				const result = pending ? pending.then(step, step) : step();
				pending = result;
				function clear(): void {
					if (pending === result) pending = undefined;
				}
				void result.then(clear, clear);
				return result;
			}

			return {
				next() {
					return enqueue(async () => {
						if (finished) return { done: true, value: undefined };
						try {
							const result = await reader.read();
							if (!result.done) return result;
						} catch (error) {
							finish();
							throw error;
						}
						finish();
						return { done: true, value: undefined };
					});
				},
				return(value?: unknown) {
					return enqueue(async () => {
						if (!finished) {
							const cancellation = preventCancel
								? undefined
								: reader.cancel(value);
							finish();
							if (cancellation) await cancellation;
						}
						return { done: true, value };
					});
				},
				[Symbol.asyncIterator]() {
					return this;
				},
				async [asyncDispose]() {
					await this.return();
				},
			};
		},
	}.values;
	const values =
		typeof nativeValues === "function"
			? nativeValues
			: typeof nativeIterator === "function"
				? nativeIterator
				: fallback;
	if (typeof nativeValues !== "function")
		define(streamPrototype, "values", values, true);
	if (typeof nativeIterator !== "function")
		define(streamPrototype, Symbol.asyncIterator, values, true);
}

if (
	globalThis.isSecureContext !== false &&
	typeof globalThis.crypto?.randomUUID !== "function" &&
	typeof Crypto !== "undefined"
) {
	const getRandomValues = Crypto.prototype.getRandomValues;
	define(
		Crypto.prototype,
		"randomUUID",
		{
			randomUUID(this: Crypto): string {
				const bytes = new Uint8Array(16);
				getRandomValues.call(this, bytes);
				bytes[6] = (bytes[6] & 0x0f) | 0x40;
				bytes[8] = (bytes[8] & 0x3f) | 0x80;
				let uuid = "";
				for (let index = 0; index < bytes.length; index++) {
					if (index === 4 || index === 6 || index === 8 || index === 10)
						uuid += "-";
					uuid += bytes[index].toString(16).padStart(2, "0");
				}
				return uuid;
			},
		}.randomUUID,
		true,
	);
}
