import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { installRemote } from '@iptvnator/tv/ui';
import type { Progress } from '@iptvnator/tv/util';
import { ContinueWatchingRail } from '@iptvnator/tv/feature';
import { JSDOM } from 'jsdom';

function entries(count: number, prefix = 'item'): Progress[] {
    return Array.from({ length: count }, (_, index) => ({
        item: {
            id: prefix + index,
            providerId: String(index),
            sourceId: 'source',
            kind: 'movie',
            title: prefix + index,
            raw: {},
        },
        updated: index,
        seconds: 10,
        duration: 100,
    }));
}
function rectangle(left: number, width: number, height = 290): DOMRect {
    return {
        left,
        right: left + width,
        top: 0,
        bottom: height,
        width,
        height,
        x: left,
        y: 0,
        toJSON: () => ({}),
    } as DOMRect;
}
function fixture(t: TestContext, initial: Progress[], restoreKey?: string) {
    const dom = new JSDOM('<body></body>');
    const previous = {
        window: globalThis.window,
        document: globalThis.document,
        HTMLInputElement: globalThis.HTMLInputElement,
    };
    Object.assign(globalThis, {
        window: dom.window,
        document: dom.window.document,
        HTMLInputElement: dom.window.HTMLInputElement,
    });
    const style = document.createElement('style');
    style.textContent =
        '.rail{overflow:auto}.resume-entry{width:192px;margin-right:32px}';
    document.head.append(style);
    document.body.innerHTML =
        '<aside><button data-focus="nav:home">Home</button></aside><main><div id="root"></div></main>';
    const root = document.getElementById('root')!;
    const sidebar = document.querySelector<HTMLButtonElement>('aside button')!;
    let items = initial,
        owner = new AbortController(),
        hidden = false,
        playbackKey: string | undefined;
    const ranges: [number, number][] = [];
    const demands: number[] = [];
    mockRailGeometry(dom, () => items);
    const dispose = installRemote(
        () => undefined,
        () => false,
        () => undefined
    );
    t.after(() => {
        dispose();
        render(null, root);
        dom.window.close();
        Object.assign(globalThis, previous);
    });
    function show(next = items, restore?: string, newOwner = owner) {
        items = next;
        owner = newOwner;
        act(() =>
            render(
                h(ContinueWatchingRail, {
                    items,
                    viewSignal: owner.signal,
                    restoreKey: restore,
                    hidden,
                    playbackKey,
                    onMore: (count: number) => demands.push(count),
                    onWindow: (start: number, end: number) =>
                        ranges.push([start, end]),
                    render: (progress: Progress, focusKey: string) =>
                        h(
                            'article',
                            { class: 'resume-entry', key: focusKey },
                            h(
                                'button',
                                {
                                    class: 'resume-card',
                                    'data-focus': focusKey,
                                },
                                progress.item.title
                            )
                        ),
                }),
                root
            )
        );
    }
    const press = (key: string) =>
        act(() => {
            document.activeElement?.dispatchEvent(
                new dom.window.KeyboardEvent('keydown', {
                    key,
                    bubbles: true,
                    cancelable: true,
                })
            );
        });
    const select = (id: string) =>
        act(() => {
            root.querySelector<HTMLButtonElement>(
                '[data-focus="' + id + '"]'
            )?.focus();
        });
    const mounted = () => root.querySelectorAll('.resume-card').length;
    const focused = () =>
        (document.activeElement as HTMLElement)?.dataset.focus;
    show(initial, restoreKey);
    return {
        root,
        sidebar,
        ranges,
        demands,
        show,
        press,
        select,
        mounted,
        focused,
        row: () => root.querySelector<HTMLElement>('.rail')!,
        fullscreen: (value: boolean, key?: string) => {
            hidden = value;
            playbackKey = key;
            show();
        },
    };
}

test('continuous D-pad traverses more than eight cards, bounds DOM and returns true leftmost to sidebar', (t) => {
    const f = fixture(t, entries(120));
    assert.ok(f.mounted() < 20);
    f.select('item0');
    for (let i = 1; i < 35; i++) {
        f.press('ArrowRight');
        assert.equal(f.focused(), 'item' + i);
        assert.ok(f.mounted() <= 12);
    }
    assert.ok(f.row().scrollLeft > 0);
    assert.ok(f.ranges.some(([start]) => start > 8));
    for (let i = 33; i >= 0; i--) {
        f.press('ArrowLeft');
        assert.equal(f.focused(), 'item' + i);
        assert.ok(f.mounted() <= 12);
    }
    f.press('ArrowLeft');
    assert.equal(document.activeElement, f.sidebar);
});

test('resolving the focused preview keeps its Home action alive until the viewer changes titles', (t) => {
    const [first, middle, last] = entries(3);
    const full = {
        ...middle,
        activityRemote: true,
        item: {
            ...middle.item,
            kind: 'episode' as const,
            id: 'canonical-episode',
            parentId: 'series-a',
            title: 'Synthetic exact episode',
        },
    };
    const preview = {
        ...full,
        item: {
            ...full.item,
            activityPreviewKey: 'address-a',
            id: 'activity-preview:address-a',
            title: 'Synthetic pending episode',
        },
    };
    const f = fixture(t, [first, preview, last]);
    f.select('item0');
    f.press('ArrowRight');
    const origin = f.focused();
    assert.equal(document.activeElement?.textContent, preview.item.title);
    const changes: string[] = [];
    // Home cancels pending details and playback when another title gains focus.
    f.root.addEventListener('focusin', () => {
        if (f.focused() !== origin) changes.push(f.focused() ?? '');
    });
    f.show([first, full, last]);
    assert.equal(document.activeElement?.textContent, full.item.title);
    assert.deepEqual(changes, []);
    assert.equal(f.focused(), origin);
    f.press('ArrowRight');
    assert.deepEqual(changes, ['item2']);
});

test('restores offscreen id, respects last edge, and preserves exact focus when list recency moves it', (t) => {
    const original = entries(120);
    const f = fixture(t, original, 'item119');
    assert.equal(f.focused(), 'item119');
    f.press('ArrowRight');
    assert.equal(f.focused(), 'item119');
    const latest = [original[119], ...original.slice(0, 119)];
    f.show(latest);
    assert.equal(f.focused(), 'item119');
    assert.equal(f.row().scrollLeft, 0);
    f.fullscreen(true, 'item119');
    f.show(original);
    f.fullscreen(false, 'item119');
    assert.equal(f.focused(), 'item119');
    assert.ok(f.mounted() <= 12);
    f.show(entries(100, 'new'), undefined, new AbortController());
    assert.equal(f.row().scrollLeft, 0);
    assert.ok(f.root.querySelector('[data-focus="new0"]'));
    assert.equal(f.root.querySelector('[data-focus="item119"]'), null);
});

test('delayed exact restore survives empty rows but user navigation cancels it', (t) => {
    const f = fixture(t, [], 'item90');
    assert.equal(f.mounted(), 0);
    assert.equal(f.root.querySelector('.rail'), null);
    f.show(entries(120));
    assert.equal(f.focused(), 'item90');
    assert.ok(f.mounted() <= 12);
    f.show([], undefined, new AbortController());
    f.show([], 'other90');
    f.sidebar.focus();
    f.press('ArrowDown');
    f.show(entries(120, 'other'));
    assert.notEqual(f.focused(), 'other90');
    assert.ok(f.root.querySelector('[data-focus="other0"]'));
});

test('pointer next-arrow advances through windows without hydrating unrelated rows', (t) => {
    const f = fixture(t, entries(120));
    f.select('item0');
    for (let i = 0; i < 10; i++) {
        const arrow =
            f.root.querySelector<HTMLButtonElement>('.rail-arrow-right')!;
        assert.ok(arrow && !arrow.disabled);
        const before = Number(f.focused()?.slice(4));
        act(() => {
            arrow.click();
            f.row().dispatchEvent(new window.Event('scroll'));
        });
        assert.ok(Number(f.focused()?.slice(4)) > before);
        assert.ok(f.mounted() <= 12);
    }
    assert.ok(Number(f.focused()?.slice(4)) > 8);
});

function mockRailGeometry(dom: JSDOM, getItems: () => Progress[]) {
    const proto = dom.window.HTMLElement.prototype;
    Object.defineProperties(proto, {
        offsetWidth: {
            configurable: true,
            get() {
                return (this as HTMLElement).matches(
                    '.resume-entry,.resume-card'
                )
                    ? 192
                    : 560;
            },
        },
        offsetHeight: {
            configurable: true,
            get() {
                return 290;
            },
        },
        clientWidth: {
            configurable: true,
            get() {
                return (this as HTMLElement).matches('.rail') ? 560 : 192;
            },
        },
        clientHeight: {
            configurable: true,
            get() {
                return 290;
            },
        },
        scrollWidth: {
            configurable: true,
            get() {
                return (this as HTMLElement).matches('.rail')
                    ? Math.max(560, getItems().length * 224)
                    : 192;
            },
        },
        scrollHeight: {
            configurable: true,
            get() {
                return 290;
            },
        },
    });
    proto.getBoundingClientRect = function () {
        const element = this as HTMLElement,
            row = element.closest<HTMLElement>('.rail');
        if (element.matches('.rail')) return rectangle(0, 560);
        if (row) {
            const entry =
                element.closest<HTMLElement>('.resume-entry') ?? element;
            let offset = 0;
            for (
                let prior = entry.previousElementSibling as HTMLElement | null;
                prior;
                prior = prior.previousElementSibling as HTMLElement | null
            )
                offset += prior.matches('.resume-entry')
                    ? 224
                    : parseFloat(prior.style.width) || 0;
            const width = entry.matches('.resume-entry')
                ? 192
                : parseFloat(entry.style.width) || 0;
            return rectangle(offset - row.scrollLeft, width);
        }
        return rectangle(0, 100);
    };
}

test('optional resume page demand waits for proximity to loaded right edge', (t) => {
    const f = fixture(t, entries(12));
    assert.deepEqual(f.demands, []);
    f.select('item0');
    f.press('ArrowRight');
    assert.deepEqual(f.demands, []);
    for (let i = 2; i < 12; i++) f.press('ArrowRight');
    assert.ok(f.demands.length > 0);
    assert.ok(f.demands.every((count) => count > 0 && count < 12));
    f.show(entries(24));
    f.press('ArrowRight');
    assert.equal(f.focused(), 'item12');
});
