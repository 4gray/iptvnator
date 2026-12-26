import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useState } from 'preact/hooks';
import { installImeGuard, installRemote, TvDialog } from '@iptvnator/tv/ui';
import { browser } from './dom';

for (const keyCode of [461, 10009]) {
    test(`document-level legacy Back ${keyCode} closes a live player menu before global navigation`, async (t) => {
        let cleanup: () => void = () => undefined;
        t.after(() => cleanup());
        const dom = browser(t);
        const raf = globalThis.requestAnimationFrame;
        globalThis.requestAnimationFrame = () => 1;
        const root = document.createElement('div');
        document.body.append(root);
        let closes = 0,
            backs = 0;
        const removeIme = installImeGuard();
        const removeRemote = installRemote(
            () => backs++,
            () => true,
            () => undefined
        );
        function PlayerMenu() {
            const [open, setOpen] = useState(true);
            return h(
                'div',
                {},
                open
                    ? h(TvDialog, {
                          title: 'Stream format',
                          close: () => {
                              closes++;
                              setOpen(false);
                          },
                          children: h('button', {}, 'Fixture format'),
                      })
                    : null
            );
        }
        cleanup = () => {
            render(null, root);
            removeIme();
            removeRemote();
            globalThis.requestAnimationFrame = raf;
        };
        await act(() => render(h(PlayerMenu, {}), root));
        const menu = document.querySelector('[role="dialog"]');
        assert.ok(menu);
        const press = async (repeat = false) => {
            const event = new dom.window.KeyboardEvent('keydown', {
                key: 'Unidentified',
                keyCode,
                repeat,
                bubbles: true,
                cancelable: true,
            });
            await act(() => {
                document.dispatchEvent(event);
            });
            return event.defaultPrevented;
        };
        assert.equal(await press(true), true);
        assert.equal(closes, 0, 'held Back must not cascade into a menu');
        assert.equal(await press(), true);
        assert.equal(closes, 1);
        assert.equal(
            backs,
            0,
            'legacy document target must not skip the visible menu'
        );
        assert.equal(document.querySelector('[role="dialog"]'), null);
        assert.equal(await press(true), true);
        assert.equal(
            backs,
            0,
            'holding Back after close must not leave playback'
        );
        assert.equal(await press(), true);
        assert.equal(backs, 1, 'next deliberate press goes to the player');
    });
}

test('portaled modal pointer leaves active text editor alone, including legacy erase', async (t) => {
    let cleanup: () => void = () => undefined;
    t.after(() => cleanup());
    const dom = browser(t);
    const raf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    const root = document.createElement('div');
    document.body.append(root);
    let closes = 0,
        backs = 0;
    const removeIme = installImeGuard();
    const removeRemote = installRemote(
        () => backs++,
        () => false,
        () => undefined
    );
    cleanup = () => {
        render(null, root);
        removeIme();
        removeRemote();
        globalThis.requestAnimationFrame = raf;
    };
    await act(() =>
        render(
            h(TvDialog, {
                title: 'Fixture search',
                close: () => closes++,
                children: h('input', { type: 'search' }),
            }),
            root
        )
    );
    const menu = document.querySelector('[role="dialog"]');
    assert.ok(menu);
    const input = menu.querySelector('input');
    const button = menu.querySelector('button');
    assert.ok(input && button);
    input.focus();
    input.click();
    const hover = new dom.window.MouseEvent('mousemove', { bubbles: true });
    Object.defineProperty(hover, 'movementX', { value: 10 });
    button.dispatchEvent(hover);
    assert.equal(
        document.activeElement,
        input,
        'portal hover must not close the native keyboard'
    );
    const erase = new dom.window.KeyboardEvent('keydown', {
        keyCode: 8,
        bubbles: true,
        cancelable: true,
    });
    document.dispatchEvent(erase);
    assert.equal(erase.defaultPrevented, false);
    assert.equal(closes, 0);
    assert.equal(backs, 0);
    // Legacy firmware may deliver composition-owned keydowns to document.
    input.dispatchEvent(
        new dom.window.CompositionEvent('compositionstart', { bubbles: true })
    );
    const composingBack = new dom.window.KeyboardEvent('keydown', {
        keyCode: 461,
        key: 'Unidentified',
        bubbles: true,
        cancelable: true,
    });
    document.dispatchEvent(composingBack);
    assert.equal(composingBack.defaultPrevented, false);
    assert.equal(closes, 0);
    assert.equal(backs, 0);
    input.dispatchEvent(
        new dom.window.CompositionEvent('compositionend', { bubbles: true })
    );
    button.focus();
    button.click();
    assert.equal(closes, 1, 'explicit outside button still closes');
});
