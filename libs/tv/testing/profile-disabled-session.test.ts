import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useProfileSession } from '@iptvnator/tv/feature';
import { browser } from './dom';
import { settle } from './catalog-fixtures';
import {
    a,
    b,
    bId,
    server,
    setup,
    signal,
    media,
} from './profile-runtime-fixture';

async function harness(t: TestContext) {
    browser(t);
    server(t);
    const { storage, db, library } = await setup(t);
    const original = globalThis.fetch;
    let mode: 'enabled' | 'disabled' | 'offline' | 'unsupported' | 'reenabled' =
        'enabled';
    let disabled = 0;
    globalThis.fetch = async (input, init) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith('/instance') && mode === 'unsupported') {
            const response = await original(input, init);
            return Response.json({
                ...(await response.json()),
                capabilities: [],
            });
        }
        if (path.endsWith('/profiles')) {
            if (mode === 'offline') return new Response(null, { status: 503 });
            if (mode === 'disabled' || mode === 'reenabled') {
                const response = await original(input, init);
                const list = await response.json();
                disabled++;
                return Response.json({
                    ...list,
                    enabled: mode === 'reenabled' && disabled > 1,
                    revision: 2 + disabled,
                    profiles: [
                        {
                            ...list.profiles[0],
                            hasPin: mode === 'reenabled' && disabled > 1,
                        },
                        a,
                        b,
                    ],
                });
            }
        }
        return original(input, init);
    };
    t.after(() => {
        globalThis.fetch = original;
    });
    let result!: ReturnType<typeof useProfileSession>;
    function Session() {
        result = useProfileSession();
        return null;
    }
    const root = document.createElement('div');
    t.after(() => {
        render(null, root);
        storage.close();
    });
    const wait = async (test: () => boolean) => {
        for (let i = 0; i < 100 && !test(); i++)
            await act(async () => {
                await settle();
            });
        assert.ok(test());
    };
    await act(() => render(h(Session, {}), root));
    await wait(() => !!result.profiles && !result.listing);
    await act(async () => {
        await result.select(bId, '', signal());
    });
    assert.equal(result.named, true);
    const set = (value: typeof mode) => {
        mode = value;
        disabled = 0;
    };
    async function refresh() {
        await act(() => result.openPicker());
        await wait(() => !result.listing);
    }
    return {
        result: () => result,
        set,
        refresh,
        wait,
        db,
        storage,
        library,
        disabled: () => disabled,
    };
}

test('a verified disabled household checkpoints named owner and returns to Default', async (t) => {
    const f = await harness(t);
    const old = f.result().view;
    await old.update((data) => ({
        ...data,
        favorites: [media('Named archive')],
    }));
    f.set('disabled');
    await f.refresh();
    assert.equal(f.result().named, false);
    assert.equal(f.result().pickerOpen, false);
    assert.equal(f.result().data.favorites[0]?.title, 'Default');
    assert.equal(old.owns(), false);
    assert.equal(
        (await f.storage.readProfileState(f.library, b)).favorites[0]?.title,
        'Named archive'
    );
    assert.equal(
        f.disabled(),
        2,
        'verify disabled policy again after checkpoint'
    );
});

test('unverified disabled policy or re-enabled protected Default leaves named owner active', async (t) => {
    const f = await harness(t);
    const old = f.result().view;
    for (const mode of ['offline', 'unsupported', 'reenabled'] as const) {
        f.set(mode);
        await f.refresh();
        assert.equal(f.result().named, true);
        assert.equal(old.owns(), true);
        assert.equal(f.result().listFailed, true);
        assert.equal(f.result().pickerOpen, true);
    }
    f.set('enabled');
    await f.refresh();
    assert.equal(f.result().named, true);
    assert.equal(f.result().profiles?.enabled, true);
});

test('failed final named checkpoint keeps owner and exposes retry until durable save succeeds', async (t) => {
    const f = await harness(t);
    const old = f.result().view;
    const item = media('Synthetic checkpoint');
    const progress = { item, seconds: 19, duration: 100, updated: 10 };
    f.db.failRequest = (operation) => operation === 'put';
    await assert.rejects(old.playback.save(progress));
    f.set('disabled');
    await f.refresh();
    assert.equal(f.result().named, true);
    assert.equal(old.owns(), true);
    assert.equal(f.result().listFailed, true);
    assert.equal(f.result().pickerOpen, true);
    f.db.failRequest = undefined;
    await f.refresh();
    assert.equal(f.result().named, false);
    assert.equal(old.owns(), false);
    assert.equal(
        (await f.storage.readProfileState(f.library, b)).positions[item.id]
            .seconds,
        19
    );
    assert.equal(f.result().data.positions[item.id], undefined);
});

test('superseding verified disabled discovery during a held checkpoint never returns to Default', async (t) => {
    const f = await harness(t);
    const old = f.result().view;
    const item = media('Held checkpoint');
    f.db.hold = (transaction) => transaction.mode === 'readwrite';
    const writing = old.playback.save({
        item,
        seconds: 23,
        duration: 100,
        updated: 11,
    });
    try {
        await f.wait(() => f.db.held.length === 1);
        f.set('disabled');
        await act(() => f.result().openPicker());
        await f.wait(() => f.disabled() === 1);
        f.set('enabled');
        await act(() => f.result().refreshProfiles());
        await f.wait(
            () => !!f.result().profiles?.enabled && !f.result().listing
        );
    } finally {
        f.db.hold = undefined;
        f.db.release();
        await writing;
    }
    await act(async () => {
        for (let i = 0; i < 10; i++) await settle();
    });
    assert.equal(f.result().named, true);
    assert.equal(old.owns(), true);
    assert.equal(f.result().profiles?.enabled, true);
    assert.equal(f.result().data.positions[item.id].seconds, 23);
});
