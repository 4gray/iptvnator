import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const { fullPlaylists, installCapture, validateCapture } = createRequire(
    __filename
)('./m3u-favorites-capture.cjs');

test('counts complete playlist envelopes, not channel objects', () => {
    assert.deepEqual(
        fullPlaylists([
            {
                _id: 'synthetic',
                playlist: { items: [{ url: 'https://example.test/a' }] },
            },
        ]),
        [{ id: 'synthetic', items: 1 }]
    );
    assert.deepEqual(fullPlaylists({ favorites: ['1'] }), []);
    // A playlist handed over as text is a complete envelope too.
    assert.deepEqual(
        fullPlaylists({
            playlist: { _id: 'synthetic', playlist: { items: [] } },
            document: '{"playlist":{"items":[{},{}]}}',
            channels: 2,
        }),
        [{ id: 'synthetic', items: 2 }]
    );
    assert.deepEqual(
        fullPlaylists({
            playlist: { _id: 'portal' },
            document: null,
            channels: null,
        }),
        []
    );
    // So is a playlist saved as text, which carries its id beside the text.
    assert.deepEqual(
        fullPlaylists([
            {
                _id: 'synthetic',
                document: '{"_id":"synthetic","playlist":{"items":[{},{},{}]}}',
                channels: 3,
            },
        ]),
        [{ id: 'synthetic', items: 3 }]
    );
    assert.throws(() => validateCapture(null, 'synthetic'));
});
test('does not accept optimistic completion, missing acknowledgement or wrong source', () => {
    const state = {
        calls: [
            {
                channel: 'DB_UPSERT_APP_PLAYLIST',
                playlistId: 'synthetic',
                end: 10,
            },
        ],
        errors: [],
        transfers: [],
        ack: 11,
    };
    assert.deepEqual(validateCapture(state, 'synthetic'), []);
    for (const invalid of [
        { ...state, ack: null },
        { ...state, errors: ['write'] },
        { ...state, calls: [] },
        { ...state, calls: [...state.calls, ...state.calls] },
        { ...state, calls: [{ ...state.calls[0], end: null }] },
    ]) {
        assert.throws(() => validateCapture(invalid, 'synthetic'));
    }
    assert.throws(() => validateCapture(state, 'other'));
});
test('slow and rejected handlers cannot masquerade as committed writes', async () => {
    const handlers = new Map();
    // Registration goes through the instrumented public API.
    const ipc = {
        handle: (
            name: string,
            handler: (...args: unknown[]) => Promise<unknown>
        ) => handlers.set(name, handler),
        on: () => {
            /* This test controls handler completion without a renderer trace. */
        },
    };
    const capture = installCapture(ipc, {});
    let release!: () => void;
    ipc.handle('DB_UPSERT_APP_PLAYLIST', async () => {
        await new Promise<void>((resolve) => {
            release = resolve;
        });
    });
    capture.arm();
    const pending = handlers.get('DB_UPSERT_APP_PLAYLIST')(
        {},
        { _id: 'synthetic', items: [1] }
    );
    assert.equal(capture.read().calls[0].end, null);
    assert.throws(() => validateCapture(capture.read(), 'synthetic'));
    release();
    await pending;
    assert.ok(capture.read().calls[0].end);
    assert.throws(() => validateCapture(capture.read(), 'synthetic'));
    capture.stop();
    ipc.handle('DB_UPSERT_APP_PLAYLIST', async () => {
        throw new Error('synthetic failure');
    });
    capture.arm();
    await assert.rejects(
        handlers.get('DB_UPSERT_APP_PLAYLIST')({}, { _id: 'synthetic' })
    );
    assert.throws(() => validateCapture(capture.read(), 'synthetic'));
    capture.stop();
});

test('correlates renderer acknowledgement with the single write and rejects a different sender', async () => {
    const handlers = new Map();
    const listeners = new Map();
    const ipc = {
        handle: (
            name: string,
            handler: (...args: unknown[]) => Promise<unknown>
        ) => handlers.set(name, handler),
        on: (name: string, handler: (...args: unknown[]) => void) =>
            listeners.set(name, handler),
    };
    const capture = installCapture(ipc, {});
    ipc.handle('DB_UPSERT_APP_PLAYLIST', async () => true);
    for (const senderId of [1, 2]) {
        capture.arm();
        await handlers.get('DB_UPSERT_APP_PLAYLIST')(
            { sender: { id: 1 } },
            { _id: 'synthetic', playlist: { items: [1, 2] } }
        );
        listeners.get('IPTVNATOR_DEBUG_TRACE_EVENT')(
            { sender: { id: senderId } },
            { method: 'dbUpsertAppPlaylist', phase: 'success' }
        );
        if (senderId === 1)
            assert.equal(
                validateCapture(capture.read(), 'synthetic')[0].items,
                2
            );
        else assert.throws(() => validateCapture(capture.read(), 'synthetic'));
        capture.stop();
    }
});

test('accepts a compact commit with zero catalog transfers, but still requires its acknowledgement', async () => {
    const handlers = new Map();
    const listeners = new Map();
    const ipc = {
        handle: (
            name: string,
            handler: (...args: unknown[]) => Promise<unknown>
        ) => handlers.set(name, handler),
        on: (name: string, handler: (...args: unknown[]) => void) =>
            listeners.set(name, handler),
    };
    const capture = installCapture(ipc, {});
    ipc.handle('DB_MUTATE_M3U_FAVORITES', async () => ({
        _id: 'synthetic',
        favorites: ['https://example.test/a'],
    }));
    capture.arm();
    await handlers.get('DB_MUTATE_M3U_FAVORITES')(
        { sender: { id: 1 } },
        'synthetic',
        { kind: 'add', url: 'https://example.test/a' }
    );
    assert.throws(() => validateCapture(capture.read(), 'synthetic'));
    listeners.get('IPTVNATOR_DEBUG_TRACE_EVENT')(
        { sender: { id: 1 } },
        { method: 'dbMutateM3uFavorites', phase: 'success' }
    );
    assert.deepEqual(validateCapture(capture.stop(), 'synthetic'), []);
});
