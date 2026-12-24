/**
 * jsdom has no structuredClone, while every runtime the app ships to has it.
 * Without it the in-memory storage of @ngx-pwa/local-storage throws on each
 * read, so a spec that loads settings ran on the "Failed to load settings"
 * path and logged the error instead of exercising the load.
 *
 * Node's own structuredClone (and a v8 serialize round trip) returns objects
 * of the outer realm, which breaks `instanceof` and `toStrictEqual` inside the
 * jsdom realm. This clone builds its result from the test realm's constructors.
 * Loaded through `setupFiles` by both Jest presets, as a TypeScript file: a
 * `.cjs` setup file there made Angular component specs lose their templates.
 */

/** Clones the value types that hold no nested clonable values. */
function cloneLeaf(value: object): unknown {
    if (value instanceof Date) {
        return new Date(value.getTime());
    }
    if (value instanceof RegExp) {
        return new RegExp(value.source, value.flags);
    }
    if (value instanceof ArrayBuffer) {
        return value.slice(0);
    }
    if (ArrayBuffer.isView(value)) {
        const buffer = value.buffer.slice(
            value.byteOffset,
            value.byteOffset + value.byteLength
        );
        const View = value.constructor as new (
            buffer: ArrayBufferLike
        ) => unknown;
        return new View(buffer);
    }
    if (typeof Blob !== 'undefined' && value instanceof Blob) {
        return value;
    }
    return undefined;
}

function clone(value: unknown, seen: Map<object, unknown>): unknown {
    if (typeof value === 'function' || typeof value === 'symbol') {
        throw new DOMException(
            `${String(value)} could not be cloned.`,
            'DataCloneError'
        );
    }
    if (value === null || typeof value !== 'object') {
        return value;
    }
    if (seen.has(value)) {
        return seen.get(value);
    }
    const leaf = cloneLeaf(value);
    if (leaf !== undefined) {
        // Recorded like containers: two references to one Date stay one Date.
        seen.set(value, leaf);
        return leaf;
    }
    if (value instanceof Map) {
        const result = new Map<unknown, unknown>();
        seen.set(value, result);
        for (const [key, entry] of value) {
            result.set(clone(key, seen), clone(entry, seen));
        }
        return result;
    }
    if (value instanceof Set) {
        const result = new Set<unknown>();
        seen.set(value, result);
        for (const entry of value) {
            result.add(clone(entry, seen));
        }
        return result;
    }
    if (value instanceof Error) {
        const ErrorType = value.constructor as new (message: string) => Error;
        const result = new ErrorType(value.message);
        seen.set(value, result);
        result.name = value.name;
        result.stack = value.stack;
        if ('cause' in value) {
            result.cause = clone(value.cause, seen);
        }
        return result;
    }
    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> | unknown[] = Array.isArray(value)
        ? new Array(value.length)
        : {};
    seen.set(value, result);
    for (const key of Object.keys(source)) {
        (result as Record<string, unknown>)[key] = clone(source[key], seen);
    }
    return result;
}

globalThis.structuredClone ??= <T>(value: T): T => clone(value, new Map()) as T;
