import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tvCatalogPageSize } from '@iptvnator/tv/util';

test('TV page-size selection falls back safely without browser storage', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
    try {
        Reflect.deleteProperty(globalThis, 'window');
        assert.equal(tvCatalogPageSize(), 40);
        Object.defineProperty(globalThis, 'window', {
            configurable: true,
            value: {
                get localStorage() {
                    throw new Error('Storage unavailable');
                },
            },
        });
        assert.equal(tvCatalogPageSize(), 40);
    } finally {
        if (original) Object.defineProperty(globalThis, 'window', original);
        else Reflect.deleteProperty(globalThis, 'window');
    }
});
