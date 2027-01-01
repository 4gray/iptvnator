import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL(
    '../android/app/src/main/assets/tvshell/tv.js', import.meta.url
), 'utf8');

/**
 * Runs tv.js against a minimal page: a playing video in fullscreen, with the
 * M3U player present so that a zap would be possible, and presses ArrowDown.
 * Returns the keys the layer sent to the page and whether it took the key.
 */
function pressDownInFullscreen(layout) {
    const handlers = {};
    const sent = [];
    const classes = new Set();
    const element = {
        classList: { add: name => classes.add(name), contains: name => classes.has(name), remove() {} },
        querySelector: () => null, querySelectorAll: () => [], contains: () => false,
        getBoundingClientRect: () => ({ width: 0, height: 0, left: 0, top: 0, right: 0, bottom: 0 }),
    };
    const video = {
        tagName: 'VIDEO', isConnected: true, paused: false, readyState: 4,
        getBoundingClientRect: () => ({ width: 1920, height: 1080, left: 0, top: 0, right: 1920, bottom: 1080 }),
        hasAttribute: () => false, getAttribute: () => null, closest: selector => (selector === '[data-tv-passthrough]' ? video : null),
        dispatchEvent: event => { sent.push(event.key); return true; },
        contains: () => true, matches: () => false, querySelector: () => null, querySelectorAll: () => [],
    };
    const document = {
        currentScript: { getAttribute: name => (name === 'data-layout' && layout !== 'tv' ? layout : null) },
        documentElement: element,
        body: element,
        head: { appendChild() {} },
        fullscreenElement: video,
        activeElement: video,
        createElement: () => ({ setAttribute() {}, style: {} }),
        addEventListener: (name, handler) => { handlers[name] = handler; },
        getElementById: () => null,
        querySelector: selector => (selector === 'app-video-player' ? {} : null),
        querySelectorAll: selector => (selector === 'video,audio' ? [video] : []),
    };
    const window = { addEventListener() {}, innerWidth: 1920, innerHeight: 1080 };
    runInNewContext(script, {
        document, window,
        location: { href: 'http://127.0.0.1:43330/' },
        navigator: {},
        history: { pushState() {} },
        XMLHttpRequest: class {},
        MutationObserver: class { observe() {} },
        KeyboardEvent: class { constructor(type, init) { Object.assign(this, init, { type }); } },
        performance: { now: () => 1000 },
        requestAnimationFrame: () => 0,
        setInterval: () => 0, clearInterval() {}, setTimeout: () => 0, clearTimeout() {},
        console: { log() {} },
    });
    let prevented = false;
    try {
        handlers.keydown({
            key: 'ArrowDown', defaultPrevented: false, timeStamp: 1000,
            target: video, preventDefault() { prevented = true; }, stopImmediatePropagation() {},
        });
    } catch {
        // The page is a stub: what happens after the zap decision is not under test.
    }
    return { sent, prevented };
}

test('the TV shell zaps channels with Up/Down on a fullscreen picture', () => {
    const { sent } = pressDownInFullscreen('tv');
    assert.deepEqual(sent, ['PageDown']);
});

test('the desktop couch mode leaves Up/Down on a fullscreen picture to the volume', () => {
    const { sent, prevented } = pressDownInFullscreen('desktop');
    assert.deepEqual(sent, []);
    assert.equal(prevented, false);
});
