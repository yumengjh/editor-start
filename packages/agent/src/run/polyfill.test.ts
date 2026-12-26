import { afterEach, beforeEach, expect, it, vi } from "vitest";

const restore: (() => void)[] = [];

async function install(): Promise<void> {
	// The installer must run after the test removes a native method.
	await import("./polyfill");
}

function without(target: object, key: PropertyKey): void {
	const descriptor = Object.getOwnPropertyDescriptor(target, key);
	if (!Reflect.deleteProperty(target, key))
		throw new TypeError(`Cannot delete ${String(key)}`);
	restore.push(() => {
		if (descriptor) Object.defineProperty(target, key, descriptor);
		else Reflect.deleteProperty(target, key);
	});
}

beforeEach(() => vi.resetModules());
afterEach(() => {
	for (const putBack of restore.reverse()) putBack();
	restore.length = 0;
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it("preserves native implementations", async () => {
	const clone = globalThis.structuredClone;
	const at = Array.prototype.at;
	const values = ReadableStream.prototype.values;
	await install();
	expect(globalThis.structuredClone).toBe(clone);
	expect(Array.prototype.at).toBe(at);
	expect(ReadableStream.prototype.values).toBe(values);
});

it("checks own properties, including symbols and properties of boxed primitives", async () => {
	without(Object, "hasOwn");
	await install();
	const key = Symbol("own");
	const object = Object.assign(Object.create({ inherited: true }), {
		[key]: undefined,
	});
	expect(Object.hasOwn(object, key)).toBe(true);
	expect(Object.hasOwn(object, "inherited")).toBe(false);
	expect(Reflect.apply(Object.hasOwn, Object, ["abc", 1])).toBe(true);
	expect(() => Reflect.apply(Object.hasOwn, null, [null, key])).toThrow(
		TypeError,
	);
});

it("reads relative array indices with generic Array.prototype.at semantics", async () => {
	without(Array.prototype, "at");
	await install();
	const at = Array.prototype.at;
	expect(Reflect.apply(at, { length: "3", 2: "last" }, [-1.6])).toBe("last");
	expect(Reflect.apply(at, { length: 0, 0: "outside" }, [0])).toBeUndefined();
	expect(Reflect.apply(at, ["first"], [Number.NaN])).toBe("first");
	expect(() => Reflect.apply(at, ["first"], [0n])).toThrow(TypeError);
	expect(() => Reflect.apply(at, null, [0])).toThrow(TypeError);
});

it("searches backwards, visits holes, and passes the predicate its receiver and collection", async () => {
	without(Array.prototype, "findLast");
	await install();
	const findLast = Reflect.get(Array.prototype, "findLast");
	const items = { 0: "first", 2: "last", length: 3 };
	const scope = { index: 0 };
	const visited: unknown[] = [];
	const result = Reflect.apply(findLast, items, [
		function (
			this: typeof scope,
			item: unknown,
			index: number,
			array: typeof items,
		) {
			expect(array).toBe(items);
			visited.push(item);
			return this.index === index;
		},
		scope,
	]);
	expect(result).toBe("first");
	expect(visited).toEqual(["last", undefined, "first"]);
	expect(() => Reflect.apply(findLast, [], [null])).toThrow(TypeError);
});

it("clones cyclic graphs and built-in values with platform serialization", async () => {
	without(globalThis, "structuredClone");
	await install();
	type Value = {
		child: object;
		map: Map<object, object>;
		bytes: Uint8Array;
		date: Date;
		self?: Value;
	};
	const child = { missing: undefined };
	const value: Value = {
		child,
		map: new Map([[child, child]]),
		bytes: Uint8Array.of(1, 2),
		date: new Date(0),
	};
	value.self = value;
	const clone = structuredClone(value, { transfer: [] });
	expect(clone).not.toBe(value);
	expect(clone.self).toBe(clone);
	expect(clone.child).not.toBe(child);
	expect(Object.hasOwn(clone.child, "missing")).toBe(true);
	expect(clone.map.get(clone.child)).toBe(clone.child);
	expect(clone.bytes).toEqual(value.bytes);
	expect(clone.bytes.buffer).not.toBe(value.bytes.buffer);
	expect(clone.date).toEqual(value.date);
	expect(structuredClone(undefined)).toBeUndefined();
	expect(() => structuredClone(Symbol("uncloneable"))).toThrow(
		expect.objectContaining({ name: "DataCloneError" }),
	);
	const transfer = new ArrayBuffer(4);
	expect(() => structuredClone(transfer, { transfer: [transfer] })).toThrow(
		expect.objectContaining({ name: "DataCloneError" }),
	);
	expect(transfer.byteLength).toBe(4);
});

it("records the first abort reason and makes it visible to abort listeners", async () => {
	const nativeAbort = Object.getOwnPropertyDescriptor(
		AbortController.prototype,
		"abort",
	);
	if (!nativeAbort) throw new TypeError("Expected AbortController.abort");
	restore.push(() =>
		Object.defineProperty(AbortController.prototype, "abort", nativeAbort),
	);
	without(AbortSignal.prototype, "reason");
	without(AbortSignal.prototype, "throwIfAborted");
	await install();
	const { signal, abort } = new AbortController();
	expect(signal.reason).toBeUndefined();
	expect(() => signal.throwIfAborted()).not.toThrow();
	const controller = new AbortController();
	const observed = vi.fn(() => controller.signal.reason);
	controller.signal.addEventListener("abort", observed);
	const reason = new Error("example cancellation");
	controller.abort(reason);
	controller.abort(new Error("later cancellation"));
	expect(observed.mock.results.map(({ value }) => value)).toEqual([reason]);
	expect(controller.signal.reason).toBe(reason);
	expect(() => controller.signal.throwIfAborted()).toThrow(reason);
	expect(() => abort()).toThrow(TypeError);
	const defaults = new AbortController();
	defaults.abort();
	const defaultReason = defaults.signal.reason;
	expect(defaultReason).toMatchObject({ name: "AbortError" });
	defaults.abort("ignored");
	expect(defaults.signal.reason).toBe(defaultReason);
});

it("aborts combined signals with the first actual source reason", async () => {
	without(AbortSignal, "any");
	await install();
	const first = new AbortController();
	const second = new AbortController();
	const queued = new Set([first.signal, second.signal]);
	const combined: AbortSignal = Reflect.apply(AbortSignal.any, AbortSignal, [
		queued,
	]);
	first.signal.dispatchEvent(new Event("abort"));
	expect(combined.aborted).toBe(false);
	const winner = { cause: "second" };
	second.abort(winner);
	first.abort("first");
	expect(combined.aborted).toBe(true);
	expect(combined.reason).toBe(winner);
	expect(AbortSignal.any([second.signal, first.signal]).reason).toBe(winner);
	expect(AbortSignal.any([first.signal, second.signal]).reason).toBe("first");
	expect(AbortSignal.any([]).aborted).toBe(false);
	expect(() =>
		Reflect.apply(AbortSignal.any, AbortSignal, [[first.signal, {}]]),
	).toThrow(TypeError);
});

it("aborts after its deadline with a TimeoutError, including delays past the timer limit", async () => {
	without(AbortSignal, "timeout");
	await install();
	vi.useFakeTimers();
	const immediate = AbortSignal.timeout(0);
	const delayed = AbortSignal.timeout(0x80000001);
	expect(immediate.aborted).toBe(false);
	vi.advanceTimersByTime(1);
	expect(immediate.reason).toMatchObject({ name: "TimeoutError" });
	expect(delayed.aborted).toBe(false);
	vi.advanceTimersByTime(0x7fffffff);
	expect(delayed.aborted).toBe(false);
	vi.advanceTimersByTime(1);
	expect(delayed.reason).toMatchObject({ name: "TimeoutError" });
	expect(() => AbortSignal.timeout(-1)).toThrow(TypeError);
	expect(() => AbortSignal.timeout(Infinity)).toThrow(TypeError);
});

it("creates promise resolvers for the receiver constructor and adopts thenables", async () => {
	without(Promise, "withResolvers");
	await install();
	class Derived<T> extends Promise<T> {}
	const resolved = Derived.withResolvers<number>();
	expect(resolved.promise).toBeInstanceOf(Derived);
	resolved.resolve(Promise.resolve(42));
	await expect(resolved.promise).resolves.toBe(42);
	const rejected = Promise.withResolvers();
	const reason = new Error("example rejection");
	rejected.reject(reason);
	await expect(rejected.promise).rejects.toBe(reason);
});

it("installs one immutable Symbol.asyncDispose when absent", async () => {
	const native = Symbol;
	const descriptors = Object.getOwnPropertyDescriptors(native);
	// Existing well-known symbols cannot be deleted from the original constructor.
	Reflect.deleteProperty(descriptors, "asyncDispose");
	const substitute = (...args: Parameters<SymbolConstructor>) =>
		native(...args);
	Object.defineProperties(substitute, descriptors);
	vi.stubGlobal("Symbol", substitute);
	await install();
	const descriptor = Object.getOwnPropertyDescriptor(Symbol, "asyncDispose");
	expect(descriptor).toMatchObject({
		configurable: false,
		enumerable: false,
		writable: false,
	});
	expect(typeof descriptor?.value).toBe("symbol");
	expect(descriptor?.value.description).toBe("Symbol.asyncDispose");
	vi.resetModules();
	await install();
	expect(Reflect.get(Symbol, "asyncDispose")).toBe(descriptor?.value);
});

it("serializes stream reads and cancellation, and releases the reader on early return", async () => {
	without(ReadableStream.prototype, "values");
	without(ReadableStream.prototype, Symbol.asyncIterator);
	await install();
	const cancel = vi.fn();
	const stream = new ReadableStream<number>({
		start(controller) {
			controller.enqueue(1);
			controller.enqueue(2);
		},
		cancel,
	});
	const iterator = stream[Symbol.asyncIterator]();
	expect(stream[Symbol.asyncIterator]).toBe(stream.values);
	expect(iterator[Symbol.asyncIterator]()).toBe(iterator);
	expect(stream.locked).toBe(true);
	const first = iterator.next();
	const second = iterator.next();
	const end =
		iterator.return &&
		Reflect.apply(iterator.return, iterator, ["example stop"]);
	await expect(first).resolves.toEqual({ done: false, value: 1 });
	await expect(second).resolves.toEqual({ done: false, value: 2 });
	await expect(end).resolves.toEqual({ done: true, value: "example stop" });
	expect(cancel).toHaveBeenCalledExactlyOnceWith("example stop");
	expect(stream.locked).toBe(false);
	await expect(iterator.next()).resolves.toEqual({
		done: true,
		value: undefined,
	});
	const disposable = new ReadableStream();
	const disposableIterator = disposable.values();
	const dispose = Reflect.get(
		disposableIterator,
		Reflect.get(Symbol, "asyncDispose"),
	);
	await Reflect.apply(dispose, disposableIterator, []);
	expect(disposable.locked).toBe(false);
});

it("preserves a stream on loop break with preventCancel and unlocks on end or read error", async () => {
	without(ReadableStream.prototype, "values");
	without(ReadableStream.prototype, Symbol.asyncIterator);
	await install();
	const cancel = vi.fn();
	const stream = new ReadableStream<number>({
		start(controller) {
			controller.enqueue(1);
			controller.enqueue(2);
			controller.close();
		},
		cancel,
	});
	const chunks: number[] = [];
	for await (const value of stream.values({ preventCancel: true })) {
		chunks.push(value);
		break;
	}
	expect(stream.locked).toBe(false);
	for await (const value of stream) chunks.push(value);
	expect(chunks).toEqual([1, 2]);
	expect(cancel).not.toHaveBeenCalled();
	expect(stream.locked).toBe(false);
	const failure = new Error("example stream failure");
	const failed = new ReadableStream({
		start: (controller) => controller.error(failure),
	});
	await expect(failed.values().next()).rejects.toBe(failure);
	expect(failed.locked).toBe(false);
});

it("formats v4 UUIDs using only platform random bytes", async () => {
	without(Crypto.prototype, "randomUUID");
	const random = vi
		.spyOn(Crypto.prototype, "getRandomValues")
		.mockImplementation((bytes) => {
			if (!(bytes instanceof Uint8Array))
				throw new TypeError("Expected UUID bytes");
			bytes.fill(0xff);
			return bytes;
		});
	await install();
	expect(crypto.randomUUID()).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
	expect(random).toHaveBeenCalledOnce();
	expect(random.mock.contexts[0]).toBe(crypto);
	expect(random.mock.calls[0][0]?.byteLength).toBe(16);
});
