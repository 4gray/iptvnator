import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';

export const owner = 'com.iptvnator.tv.serverclient';
export const kind = owner + '.serverclient-state:1';
const global = globalThis as Record<string, unknown>;

export function nativeFixture(t: TestContext) {
    const saved = new Map<string, Record<string, unknown>[]>();
    let activeOwner = owner;
    let revision = 0,
        fail = false,
        idbOpens = 0;
    const calls: Array<{ method: string; input: Record<string, unknown> }> = [];
    class Bridge {
        onservicecallback?: (text: string) => void;
        cancel() {
            /* no external operation */
        }
        call(uri: string, payload: string) {
            assert.match(uri, /^luna:\/\/com\.palm\.db\//);
            const method = uri.split('/').pop();
            assert.ok(method);
            const input = JSON.parse(payload);
            calls.push({ method, input });
            let answer: object = { returnValue: true };
            if (method === 'putKind') {
                assert.equal(input.owner, activeOwner);
                assert.equal(input.private, true);
                assert.equal(input.sync, false);
            } else if (method === 'find') {
                const rows = saved.get(input.query.from) ?? [];
                answer = {
                    returnValue: true,
                    results: rows.filter(
                        (row) =>
                            !input.query.where ||
                            row.slot === input.query.where[0].val
                    ),
                };
            } else if (method === 'put') {
                const row = input.objects[0];
                const rows = saved.get(row._kind) ?? [];
                // DB8 IDs are globally unique even across kinds.
                const current = [...saved.values()]
                    .flat()
                    .find((value) => value._id === row._id);
                if (
                    fail ||
                    (current &&
                        (current._kind !== row._kind ||
                            current._rev !== row._rev))
                )
                    answer = { returnValue: false };
                else {
                    const next = {
                        ...row,
                        _id: row._id ?? 'row-' + ++revision,
                        _rev: ++revision,
                    };
                    saved.set(row._kind, [
                        ...rows.filter((value) => value !== current),
                        next,
                    ]);
                }
            } else assert.fail('unexpected DB8 method ' + method);
            queueMicrotask(() =>
                this.onservicecallback?.(JSON.stringify(answer))
            );
        }
    }
    const replace = (name: string, value: unknown) => {
        const previous = Object.getOwnPropertyDescriptor(global, name);
        Object.defineProperty(global, name, {
            value,
            configurable: true,
            writable: true,
        });
        t.after(() =>
            previous
                ? Object.defineProperty(global, name, previous)
                : Reflect.deleteProperty(global, name)
        );
    };
    replace('__TV_BUILD_INFO__', { appId: owner });
    replace('__TV_FRESH_STORAGE_NAMESPACE__', 'iptvnator-fresh-client-v1:');
    const runtime = {
        PalmServiceBridge: Bridge,
        PalmSystem: { identifier: owner },
        location: { origin: 'file://' + owner, protocol: 'file:' },
    };
    replace('window', runtime);
    replace('indexedDB', {
        open() {
            idbOpens++;
            throw new DOMException(
                'Internal error opening backing store for indexedDB.open.',
                'UnknownError'
            );
        },
    });
    replace('localStorage', {
        getItem(key: string) {
            assert.ok(key.startsWith('iptvnator-fresh-client-v1:'));
            return null;
        },
    });
    return {
        saved,
        calls,
        switchOwner(next: string) {
            activeOwner = next;
            runtime.PalmSystem.identifier = next;
            runtime.location.origin = 'file://' + next;
        },
        fail: () => {
            fail = true;
        },
        idbOpens: () => idbOpens,
    };
}

export function put(
    db: IDBDatabase,
    key: string,
    value: unknown,
    abort = false
) {
    return new Promise<void>((resolve, reject) => {
        const tx = db.transaction('state', 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? Error('aborted'));
        const req = tx.objectStore('state').put(value, key);
        if (abort) req.onsuccess = () => tx.abort();
    });
}
export function get(db: IDBDatabase, key: string) {
    return new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction('state', 'readonly');
        const req = tx.objectStore('state').get(key);
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = () => reject(tx.error);
    });
}
