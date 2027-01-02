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
        splash: () => doc.getElementById('tv-boot-splash'),
        end(name: string) {
            const event = new dom.window.Event('animationend');
            Object.defineProperty(event, 'animationName', { value: name });
            brand.dispatchEvent(event);
        },
    };
}

test('ready dismisses an unfinished intro synchronously without an end event', (t) => {
    const f = fixture(t);
    dismissBootSplash(f.doc);
    assert.equal(f.splash(), null);
    dismissBootSplash(f.doc);
    assert.equal(f.splash(), null);
});

test('finishing the intro cannot dismiss the splash while loading', (t) => {
    const f = fixture(t);
    const splash = f.splash();
    assert.ok(splash);
    f.end('tv-name-in');
    assert.equal(f.splash(), splash);
    dismissBootSplash(f.doc);
    assert.equal(f.splash(), null);
});

test('completed animation and reduced motion hand off immediately', (t) => {
    for (const [name, opacity] of [
        ['tv-name-in', 1],
        ['none', 0.3],
    ] as const) {
        const f = fixture(t, name, opacity);
        dismissBootSplash(f.doc);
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
        /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.tv-startup-spinner\s*\{\s*animation: none;/
    );
});

test('the first remote input reaches the focused profile as soon as the view is ready', (t) => {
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
    dismissBootSplash(f.doc);
    assert.equal(send('keydown', 'ArrowRight'), true);
    assert.equal(received, 1);
    assert.equal(send('keydown', 'Enter'), true);
    assert.equal(received, 2);
    assert.equal(f.doc.activeElement, card);
});
