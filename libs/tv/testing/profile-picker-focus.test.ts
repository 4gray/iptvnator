import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useState } from 'preact/hooks';
import { ProfilePicker } from '@iptvnator/tv/feature/profile-picker';
import { browser } from './dom';
import { a, b } from './profile-runtime-fixture';

type ProfileSession = Parameters<typeof ProfilePicker>[0]['session'];

for (const [protectedProfile, cancel] of [
    [false, true],
    [true, true],
    [false, false],
]) {
    test(`actual picker keeps ${protectedProfile ? 'PIN submit' : 'selected card'} focus during a held choice, accessible Close and ${cancel ? 'Back cancels' : 'verified choice completes immediately'}`, async (t) => {
        let cleanup = () => undefined;
        t.after(() => cleanup());
        const dom = browser(t);
        const raf = globalThis.requestAnimationFrame;
        const frames: FrameRequestCallback[] = [];
        globalThis.requestAnimationFrame = (callback) => frames.push(callback);
        const style = document.createElement('style');
        style.textContent = readFileSync(
            resolve('apps/tv/src/profile-picker.css'),
            'utf8'
        );
        document.head.append(style);
        const reduced = Array.from(style.sheet!.cssRules).find((rule) =>
            rule.cssText.startsWith('@media (prefers-reduced-motion: reduce)')
        );
        assert.match(
            reduced?.cssText ?? '',
            /\.profile-picker-busy \.profile-card[\s\S]*transition:\s*none/
        );
        const root = document.createElement('div');
        document.body.append(root);
        const origin = document.querySelector('button')!;
        Object.defineProperty(origin, 'offsetHeight', { value: 1 });
        origin.focus();
        const selected = protectedProfile ? a : b;
        let attempts = 0,
            received: AbortSignal | undefined;
        let release!: () => void;
        function Picker() {
            const [open, setOpen] = useState(true);
            const session = {
                profiles: { enabled: true, revision: 1, profiles: [b, a] },
                select: async (
                    id: string,
                    pin: string,
                    signal: AbortSignal
                ) => {
                    assert.equal(id, selected.id);
                    assert.equal(pin, protectedProfile ? '1234' : '');
                    attempts++;
                    received = signal;
                    await new Promise<void>((resolve) => {
                        release = resolve;
                    });
                    if (!signal.aborted) setOpen(false);
                },
                closePicker: () => setOpen(false),
            } as unknown as ProfileSession;
            return open ? h(ProfilePicker, { session }) : null;
        }
        cleanup = () => {
            render(null, root);
            globalThis.requestAnimationFrame = raf;
            return undefined;
        };
        await act(() => render(h(Picker, {}), root));
        const modal = document.querySelector('.profile-picker')!;
        assert.ok(modal.querySelector('.tv-dialog-header button'));
        const card = modal.querySelector<HTMLButtonElement>(
            `[data-focus="profile:${selected.id}"]`
        )!;
        card.focus();
        assert.equal(dom.window.getComputedStyle(card).transition, 'none');
        await act(() => card.click());
        let pending = card;
        if (protectedProfile) {
            const input = modal.querySelector('input')!;
            assert.equal(document.activeElement, input);
            input.value = '1234';
            await act(() => {
                input.dispatchEvent(
                    new dom.window.Event('input', { bubbles: true })
                );
            });
            pending = modal.querySelector<HTMLButtonElement>(
                '[aria-label="Unlock profile"]'
            )!;
            pending.focus();
            await act(() => pending.click());
        }
        assert.equal(attempts, 1);
        assert.equal(document.activeElement, pending);
        assert.equal(pending.disabled, false);
        assert.equal(pending.getAttribute('aria-disabled'), 'true');
        assert.ok(modal.classList.contains('profile-picker-busy'));
        if (!protectedProfile) {
            const peer = modal.querySelector<HTMLButtonElement>(
                `[data-focus="profile:${a.id}"]`
            )!;
            assert.equal(dom.window.getComputedStyle(peer).opacity, '0.18');
            assert.equal(dom.window.getComputedStyle(pending).opacity, '1');
            assert.match(
                dom.window.getComputedStyle(peer).transition,
                /opacity (?:220ms|0\.22s)/
            );
        }
        assert.match(
            modal.querySelector('.profile-opening')?.textContent ?? '',
            /Opening profile/
        );
        await act(() => pending.click());
        assert.equal(attempts, 1);
        if (cancel) {
            await act(() => {
                document.dispatchEvent(
                    new dom.window.KeyboardEvent('keydown', {
                        key: 'Escape',
                        bubbles: true,
                        cancelable: true,
                    })
                );
            });
            assert.equal(received?.aborted, true);
            assert.equal(document.querySelector('.profile-picker'), null);
        } else {
            assert.equal(received?.aborted, false);
            assert.equal(document.querySelector('.profile-picker'), modal);
        }
        await act(async () => {
            release();
            await Promise.resolve();
        });
        // Neither animation end nor an artificial timer is needed to exit.
        assert.equal(document.querySelector('.profile-picker'), null);
        for (const frame of frames.splice(0)) frame(0);
        assert.equal(document.activeElement, origin);
        assert.equal(attempts, 1);
    });
}
