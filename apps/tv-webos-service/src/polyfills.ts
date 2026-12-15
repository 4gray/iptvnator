/**
 * webOS 5 and 6 run JS services on Node 8.12, which lacks these globals and
 * methods used by the bundled shared code. Each is defined only when absent.
 */
import { randomFillSync } from 'crypto';
import { URL as NodeURL, URLSearchParams as NodeURLSearchParams } from 'url';
import {
    TextDecoder as NodeTextDecoder,
    TextEncoder as NodeTextEncoder,
} from 'util';

const scope = global as unknown as Record<string, unknown>;

function define(target: object, name: string, value: unknown) {
    if (!(name in target))
        Object.defineProperty(target, name, {
            value,
            configurable: true,
            writable: true,
        });
}

define(scope, 'globalThis', global);
define(scope, 'URL', NodeURL);
define(scope, 'URLSearchParams', NodeURLSearchParams);
define(scope, 'TextEncoder', NodeTextEncoder);
define(scope, 'TextDecoder', NodeTextDecoder);
define(scope, 'atob', (text: string) =>
    Buffer.from(text, 'base64').toString('binary')
);
define(scope, 'btoa', (text: string) =>
    Buffer.from(text, 'binary').toString('base64')
);
// Shared ID helpers use Web Crypto's getRandomValues when randomUUID is absent.
define(scope, 'crypto', {
    getRandomValues: (array: Uint8Array) => randomFillSync(array),
});
define(Object, 'fromEntries', (entries: Iterable<[PropertyKey, unknown]>) => {
    const result: Record<PropertyKey, unknown> = {};
    for (const [key, value] of entries) result[key] = value;
    return result;
});
function flat(this: unknown[], depth = 1): unknown[] {
    return this.reduce<unknown[]>(
        (result, item) =>
            result.concat(
                Array.isArray(item) && depth > 0
                    ? flat.call(item, depth - 1)
                    : [item]
            ),
        []
    );
}
define(Array.prototype, 'flat', flat);
define(
    Array.prototype,
    'flatMap',
    function (
        this: unknown[],
        map: (value: unknown, index: number, array: unknown[]) => unknown,
        thisArg?: unknown
    ) {
        return flat.call(this.map(map, thisArg), 1);
    }
);
define(Array.prototype, 'at', function (this: unknown[], index: number) {
    const position = Math.trunc(index) || 0;
    return this[position < 0 ? this.length + position : position];
});
define(String.prototype, 'trimStart', String.prototype.trimLeft);
define(String.prototype, 'trimEnd', String.prototype.trimRight);
define(
    String.prototype,
    'replaceAll',
    function (this: string, search: string | RegExp, replacement: string) {
        if (search instanceof RegExp) {
            if (!search.global)
                throw new TypeError('replaceAll requires a global RegExp');
            return this.replace(search, replacement);
        }
        return this.split(search).join(replacement);
    }
);
define(
    Promise.prototype,
    'finally',
    function (this: Promise<unknown>, callback: () => unknown) {
        return this.then(
            (value) => Promise.resolve(callback()).then(() => value),
            (error) =>
                Promise.resolve(callback()).then(() => {
                    throw error;
                })
        );
    }
);
