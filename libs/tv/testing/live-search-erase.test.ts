import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { Live, LiveOverlay, useLiveOverlay } from '@iptvnator/tv/feature';
import { installImeGuard, installRemote, TvDialog } from '@iptvnator/tv/ui';
import { browser } from './dom';

type Tv = Parameters<typeof Live>[0]['tv'];
type Browse = Parameters<typeof Live>[0]['browse'];
function fixture() {
    const tv = {
        route: { view: 'live', query: '', category: '', page: 0 },
        data: { activeId: 'fixture', sources: [], epg: false },
        catalog: { items: [], categories: [] },
        catalogKey: 'fixture',
        categorySelection: {
            scope: 'shared',
            linked: false,
            supported: false,
            status: 'legacy',
        },
        fullscreen: false,
        ready: true,
        busy: true,
        catalogBusy: false,
        epg: [],
        setRoute: () => undefined,
    } as unknown as Tv;
    let backs = 0;
    const browse = {
        categoryName: 'Fixture',
        categories: [],
        categoriesOpen: false,
        channelScroll: 0,
        categoryScroll: 0,
        back: () => backs++,
        remember: () => undefined,
        showPlaying: () => undefined,
    } as unknown as Browse;
    return { tv, browse, backs: () => backs };
}

test('Live channel search keeps native erase before page-level Back handling', async (t) => {
    let cleanup: () => void = () => undefined;
    t.after(() => cleanup());
    const dom = browser(t);
    const root = document.createElement('main');
    document.body.append(root);
    const raf = globalThis.requestAnimationFrame;
    const cancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => undefined;
    const { tv, browse, backs } = fixture();
    const remove = installImeGuard();
    let navigating = 0;
    const removeRemote = installRemote(
        () => navigating++,
        () => false,
        () => undefined
    );
    cleanup = () => {
        render(null, root);
        remove();
        removeRemote();
        globalThis.requestAnimationFrame = raf;
        globalThis.cancelAnimationFrame = cancel;
    };
    await act(() =>
        render(
            h(Live, {
                tv,
                browse,
                overlayOpen: false,
                openGuide: () => undefined,
                openGrid: () => undefined,
            }),
            root
        )
    );
    const input = root.querySelector<HTMLInputElement>('input[type="search"]');
    assert.ok(input);
    input.focus();
    input.click();
    for (const key of ['Backspace', 'Unidentified', '']) {
        const event = new dom.window.KeyboardEvent('keydown', {
            key,
            keyCode: 8,
            bubbles: true,
            cancelable: true,
            repeat: true,
        });
        input.dispatchEvent(event);
        assert.equal(event.defaultPrevented, false, key || 'missing key name');
    }
    assert.equal(backs(), 0);
    assert.equal(navigating, 0);
    assert.equal(document.activeElement, input);
    const remote = new dom.window.KeyboardEvent('keydown', {
        key: 'Backspace',
        keyCode: 461,
        bubbles: true,
        cancelable: true,
    });
    input.dispatchEvent(remote);
    assert.equal(
        remote.defaultPrevented,
        true,
        'hardware Back remains navigation even if mislabelled Backspace'
    );
    assert.equal(backs(), 1);
});

test('fullscreen Live drawer owns genuine Back but never consumes keyboard erase', async (t) => {
    let cleanup: () => void = () => undefined;
    t.after(() => cleanup());
    const dom = browser(t);
    const root = document.createElement('main');
    document.body.append(root);
    const raf = globalThis.requestAnimationFrame;
    const cancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => undefined;
    const { tv, browse } = fixture();
    tv.fullscreen = true;
    let overlay: ReturnType<typeof useLiveOverlay> | undefined;
    function Drawer() {
        overlay = useLiveOverlay(tv, browse);
        return h(LiveOverlay, { tv, browse, overlay });
    }
    const remove = installImeGuard();
    const removeRemote = installRemote(
        () => assert.fail('global Back escaped drawer'),
        () => true,
        () => undefined
    );
    cleanup = () => {
        render(null, root);
        remove();
        removeRemote();
        globalThis.requestAnimationFrame = raf;
        globalThis.cancelAnimationFrame = cancel;
    };
    await act(() => render(h(Drawer, {}), root));
    await act(() => overlay?.openChannels());
    const input = root.querySelector<HTMLInputElement>('input[type="search"]');
    assert.ok(input);
    input.focus();
    input.click();
    for (const key of ['Backspace', 'Unidentified', '']) {
        const event = new dom.window.KeyboardEvent('keydown', {
            key,
            keyCode: 8,
            bubbles: true,
            cancelable: true,
        });
        await act(() => {
            input.dispatchEvent(event);
        });
        assert.equal(event.defaultPrevented, false, key || 'missing key name');
        assert.equal(overlay?.panel, 'channels');
    }
    // Legacy webOS may send keyboard events at document level while editor owns focus.
    const legacy = new dom.window.KeyboardEvent('keydown', {
        keyCode: 8,
        bubbles: true,
        cancelable: true,
    });
    document.dispatchEvent(legacy);
    assert.equal(legacy.defaultPrevented, false);
    const remote = new dom.window.KeyboardEvent('keydown', {
        key: 'Unidentified',
        keyCode: 461,
        bubbles: true,
        cancelable: true,
    });
    await act(() => {
        input.dispatchEvent(remote);
    });
    assert.equal(remote.defaultPrevented, true);
    assert.equal(overlay?.panel, undefined);
});

test('topmost menu owns document Back before Live drawer and player', async (t) => {
    let cleanup: () => void = () => undefined;
    t.after(() => cleanup());
    const dom = browser(t);
    const root = document.createElement('main');
    const menuRoot = document.createElement('div');
    document.body.append(root, menuRoot);
    const raf = globalThis.requestAnimationFrame;
    const cancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => undefined;
    const { tv, browse } = fixture();
    tv.fullscreen = true;
    let overlay: ReturnType<typeof useLiveOverlay> | undefined;
    function Drawer() {
        overlay = useLiveOverlay(tv, browse);
        return h(LiveOverlay, { tv, browse, overlay });
    }
    const remove = installImeGuard();
    let backs = 0;
    const removeRemote = installRemote(
        () => backs++,
        () => true,
        () => undefined
    );
    cleanup = () => {
        render(null, menuRoot);
        render(null, root);
        remove();
        removeRemote();
        globalThis.requestAnimationFrame = raf;
        globalThis.cancelAnimationFrame = cancel;
    };
    await act(() => render(h(Drawer, {}), root));
    await act(() => overlay?.openChannels());
    await act(() =>
        render(
            h(TvDialog, {
                title: 'Nested fixture menu',
                close: () => render(null, menuRoot),
                children: h('button', {}, 'Choice'),
            }),
            menuRoot
        )
    );
    const back = async (repeat = false) => {
        await act(() => {
            document.dispatchEvent(
                new dom.window.KeyboardEvent('keydown', {
                    key: 'Unidentified',
                    keyCode: 461,
                    repeat,
                    bubbles: true,
                    cancelable: true,
                })
            );
        });
    };
    assert.ok(document.querySelector('[aria-label="Nested fixture menu"]'));
    await back();
    assert.equal(
        document.querySelector('[aria-label="Nested fixture menu"]'),
        null
    );
    assert.equal(overlay?.panel, 'channels');
    assert.equal(backs, 0);
    await back(true);
    assert.equal(overlay?.panel, 'channels');
    await back();
    assert.equal(overlay?.panel, undefined);
    assert.equal(backs, 0);
    await back(true);
    assert.equal(backs, 0);
    await back();
    assert.equal(backs, 1);
});
