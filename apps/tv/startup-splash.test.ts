import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import {
    dismissBootSplash,
    installBootSplashInputGuard,
} from './src/startup-splash';

function fixture(t: TestContext, animationName = 'tv-name-in', opacity = 0.3) {
    const dom = new JSDOM(
        `<div id="tv-boot-splash"><strong class="tv-startup-wordmark" style="animation-name:${animationName};opacity:${opacity}">IPTVnator</strong></div>`,
        { pretendToBeVisual: true }
    );
    t.after(() => dom.window.close());
    const doc = dom.window.document;
    const brand = doc.querySelector('.tv-startup-wordmark')!;
    return {
        doc,
        brand,
        splash: () => doc.getElementById('tv-boot-splash'),
        end(name: string) {
            const event = new dom.window.Event('animationend');
            Object.defineProperty(event, 'animationName', { value: name });
            brand.dispatchEvent(event);
        },
    };
}

test('ready early keeps the same intro until its end and hides the now unnecessary spinner', (t) => {
    const f = fixture(t);
    const splash = f.splash();
    dismissBootSplash(false, f.doc);
    dismissBootSplash(false, f.doc);
    assert.equal(f.splash(), splash);
    assert.equal(splash?.classList.contains('tv-startup-ready'), true);
    f.end('unrelated-animation');
    assert.equal(f.splash(), splash);
    f.end('tv-name-in');
    assert.equal(f.splash(), null);
});

test('completed animation, reduced motion and recovery hand off immediately', (t) => {
    for (const [name, opacity, immediate] of [
        ['tv-name-in', 1, false],
        ['none', 0.3, false],
        ['tv-name-in', 0.3, true],
    ] as const) {
        const f = fixture(t, name, opacity);
        dismissBootSplash(immediate, f.doc);
        assert.equal(f.splash(), null);
    }
});

test('the four-second cinematic intro delays the larger slower spinner and respects reduced motion', () => {
    const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
    for (const name of ['tv-logo-out', 'tv-name-in', 'tv-wait-in'])
        assert.match(html, new RegExp(`animation: ${name} 4s ease both`));
    assert.match(html, /width: 48px;\s+height: 48px;/);
    assert.match(html, /border: 5px solid rgba\(243, 245, 248, 0\.2\)/);
    assert.match(html, /animation: tv-startup-spin 2s linear infinite/);
    assert.match(html, /@keyframes tv-wait-in\s*\{\s*0%,\s*90%/);
    assert.match(
        html,
        /\.tv-startup-ready \.tv-startup-wait\s*\{\s*visibility: hidden;/
    );
    assert.match(
        html,
        /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.tv-startup-spinner\s*\{\s*animation: none;/
    );
});

test('a missing animation-end event uses only the remaining boot safety budget', (t) => {
    const f = fixture(t);
    const win = f.doc.defaultView!;
    let finish: (() => void) | undefined;
    let delay: number | undefined;
    t.mock.method(win.performance, 'now', () => 3000);
    t.mock.method(win, 'setTimeout', (callback: () => void, ms?: number) => {
        finish = callback;
        delay = ms;
        return 1;
    });
    dismissBootSplash(false, f.doc);
    assert.equal(delay, 1200);
    assert.equal(f.splash()?.classList.contains('tv-startup-ready'), true);
    assert.ok(finish);
    finish();
    assert.equal(f.splash(), null);
});

test('hidden profile cannot be activated or dismissed by remote input until splash handoff', (t) => {
    for (const immediate of [false, true]) {
        const f = fixture(t);
        const win = f.doc.defaultView!;
        const card = f.doc.createElement('button');
        f.doc.body.appendChild(card);
        card.focus();
        let received = 0;
        for (const type of ['keydown', 'keyup', 'keypress', 'click']) {
            f.doc.addEventListener(type, () => received++, true);
        }
        installBootSplashInputGuard(f.doc);
        installBootSplashInputGuard(f.doc);
        const send = (type: string, key: string) =>
            card.dispatchEvent(
                new win.KeyboardEvent(type, {
                    key,
                    bubbles: true,
                    cancelable: true,
                })
            );
        assert.equal(send('keydown', 'Enter'), false);
        assert.equal(send('keyup', 'Enter'), false);
        assert.equal(send('keydown', 'Escape'), false);
        assert.equal(send('keypress', 'Enter'), false);
        assert.equal(
            card.dispatchEvent(
                new win.MouseEvent('click', { bubbles: true, cancelable: true })
            ),
            false
        );
        assert.equal(received, 0);
        dismissBootSplash(immediate, f.doc);
        if (!immediate) {
            assert.equal(send('keydown', 'ArrowRight'), false);
            f.end('tv-name-in');
        }
        assert.equal(f.splash(), null);
        assert.equal(send('keydown', 'Enter'), true);
        assert.equal(received, 1);
    }
});
