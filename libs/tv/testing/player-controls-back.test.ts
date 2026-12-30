import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { installRemote } from '@iptvnator/tv/ui';
import { usePlayerControls } from '@iptvnator/tv/feature';

function installDom() {
    const dom = new JSDOM(
        '<main><button>One</button><button>Two</button><button>Three</button><button>Four</button><button>Five</button></main>',
        {
            pretendToBeVisual: true,
            userAgent: 'Mozilla/5.0 (WebOS; Linux/SmartTV)',
        }
    );
    const previous = {
        window: globalThis.window,
        document: globalThis.document,
        HTMLInputElement: globalThis.HTMLInputElement,
        KeyboardEvent: globalThis.KeyboardEvent,
    };
    const previousNavigator = Object.getOwnPropertyDescriptor(
        globalThis,
        'navigator'
    );
    Object.assign(globalThis, {
        window: dom.window,
        document: dom.window.document,
        HTMLInputElement: dom.window.HTMLInputElement,
        KeyboardEvent: dom.window.KeyboardEvent,
    });
    Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: dom.window.navigator,
    });
    Object.defineProperty(dom.window.navigator, 'userAgent', {
        configurable: true,
        value: 'Mozilla/5.0 (WebOS; Linux/SmartTV)',
    });
    dom.window.HTMLElement.prototype.scrollIntoView = function () {
        return undefined;
    };
    return {
        dom,
        cleanup() {
            dom.window.close();
            Object.assign(globalThis, previous);
            if (previousNavigator)
                Object.defineProperty(
                    globalThis,
                    'navigator',
                    previousNavigator
                );
            else delete (globalThis as { navigator?: Navigator }).navigator;
        },
    };
}

test('first Back hides player controls and the next Back navigates', async (t) => {
    const { dom, cleanup } = installDom();
    let remove: () => void = () => undefined;
    t.after(() => {
        remove();
        cleanup();
    });
    let controls: ReturnType<typeof usePlayerControls> | undefined;
    function Player(props: { paused?: boolean; requiresAttention?: boolean }) {
        controls = usePlayerControls(
            true,
            props.paused ?? true,
            props.requiresAttention
        );
        return h(
            'div',
            {
                class: `player-controls ${controls.visible ? 'visible' : 'dormant'}`,
            },
            h('input', {})
        );
    }
    const root = document.createElement('div');
    document.body.append(root);
    await act(() => render(h(Player, { paused: true }), root));
    let navigations = 0;
    remove = installRemote(
        () => navigations++,
        () => true,
        () => undefined
    );
    const back = (target: EventTarget = document, repeat = false) => {
        target.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', {
                key: 'Unidentified',
                keyCode: 461,
                repeat,
                bubbles: true,
                cancelable: true,
            })
        );
    };
    const input = root.querySelector('input');
    assert.ok(input);
    input.focus();
    await act(() => {
        input.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', {
                key: 'Backspace',
                keyCode: 8,
                bubbles: true,
                cancelable: true,
            })
        );
    });
    assert.equal(controls?.visible, true);
    assert.equal(navigations, 0);
    const modal = document.createElement('div');
    modal.dataset.tvModal = '';
    const modalButton = document.createElement('button');
    modal.append(modalButton);
    modalButton.addEventListener('keydown', (event) => event.stopPropagation());
    document.body.append(modal);
    modalButton.focus();
    await act(() => back(modalButton));
    assert.equal(controls?.visible, true);
    assert.equal(navigations, 0);
    modal.remove();
    input.focus();
    await act(() => back(input));
    assert.equal(controls?.visible, false);
    assert.notEqual(document.activeElement, input);
    assert.equal(navigations, 0);
    // Native playback's pause/resume event or a layout-only pointer event must
    // not reopen controls after explicit Back.
    await act(() => render(h(Player, { paused: false }), root));
    assert.equal(controls?.visible, false);
    await act(() => {
        document.dispatchEvent(new dom.window.MouseEvent('mousemove'));
    });
    assert.equal(controls?.visible, false);
    await act(() => back(document, true));
    assert.equal(navigations, 0);
    assert.equal(controls?.visible, false);
    await act(() => back());
    assert.equal(navigations, 1);
    await act(() => back(document, true));
    assert.equal(
        navigations,
        1,
        'holding Back after exiting cannot traverse another route'
    );
    await act(() => controls?.reveal());
    assert.equal(controls?.visible, true);
    await act(() => render(h(Player, { requiresAttention: true }), root));
    await act(() => back());
    assert.equal(
        navigations,
        2,
        'a recovery warning does not consume Back without hiding'
    );
    assert.equal(controls?.visible, true);
    await act(() => render(null, root));
});

test('startup controls hide promptly only after verified motion; remote input and attention retain visibility', async () => {
    const { dom, cleanup } = installDom();
    const root = document.createElement('div');
    document.body.append(root);
    let controls: ReturnType<typeof usePlayerControls> | undefined;
    function Player(props: {
        ready: boolean;
        motion: boolean;
        attention?: boolean;
    }) {
        controls = usePlayerControls(
            true,
            !props.ready,
            props.attention,
            props.motion
        );
        return h('div', {}, String(controls.visible));
    }
    const wait = (ms: number) =>
        act(async () => {
            await new Promise((r) => setTimeout(r, ms));
        });
    try {
        await act(() =>
            render(h(Player, { ready: false, motion: false }), root)
        );
        await wait(1100);
        assert.equal(controls?.visible, true);
        await act(() => render(h(Player, { ready: true, motion: true }), root));
        await wait(1100);
        assert.equal(controls?.visible, false);
        await act(() => {
            document.dispatchEvent(
                new dom.window.KeyboardEvent('keydown', {
                    key: 'ArrowRight',
                    bubbles: true,
                })
            );
        });
        await wait(1100);
        assert.equal(controls?.visible, true);
        await act(() =>
            render(
                h(Player, { ready: true, motion: true, attention: true }),
                root
            )
        );
        await wait(1100);
        assert.equal(controls?.visible, true);
    } finally {
        await act(() => render(null, root));
        cleanup();
    }
});
