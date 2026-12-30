import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { installRemote } from '@iptvnator/tv/ui';
import { browser } from './dom';
import {
    focusWithoutScroll,
    nearestScrollDelta,
    revealInScroller,
} from '@iptvnator/tv/ui/focus-scroll';

test('legacy focus restores scroll positions even if preventScroll is ignored', (t) => {
    browser(t);
    const outer = document.createElement('div'),
        inner = document.createElement('div'),
        target = document.createElement('button');
    outer.append(inner);
    inner.append(target);
    document.body.append(outer);
    outer.scrollTop = 40;
    inner.scrollLeft = 80;
    target.focus = () => {
        outer.scrollTop = 300;
        inner.scrollLeft = 350;
    };
    focusWithoutScroll(target);
    assert.equal(outer.scrollTop, 40);
    assert.equal(inner.scrollLeft, 80);
});
test('nearest reveal does not move contained controls or oversized overlapping controls', () => {
    assert.equal(nearestScrollDelta(25, 75, 0, 100), 0);
    assert.equal(nearestScrollDelta(-10, 130, 0, 100), 0);
    assert.equal(nearestScrollDelta(120, 260, 0, 100), 120);
    assert.equal(nearestScrollDelta(-180, -40, 0, 100), -140);
    assert.equal(nearestScrollDelta(85, 115, 0, 100), 15);
    assert.equal(nearestScrollDelta(-12, 30, 0, 100), -12);
});
test('minimum explicit vertical and horizontal scroll preserve unrelated direction', (t) => {
    browser(t);
    const pane = document.createElement('div'),
        target = document.createElement('button');
    pane.append(target);
    for (const [key, value] of Object.entries({
        clientHeight: 100,
        scrollHeight: 500,
        clientWidth: 100,
        scrollWidth: 500,
        clientTop: 0,
        clientLeft: 0,
    }))
        Object.defineProperty(pane, key, { value });
    const rect = (
        left: number,
        top: number,
        right: number,
        bottom: number
    ) => ({
        left,
        top,
        right,
        bottom,
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
        toJSON: () => ({}),
    });
    pane.getBoundingClientRect = () => rect(0, 0, 100, 100);
    target.getBoundingClientRect = () => rect(10, 80, 60, 130);
    revealInScroller(target, pane);
    assert.equal(pane.scrollTop, 30);
    assert.equal(pane.scrollLeft, 0);
    target.getBoundingClientRect = () => rect(85, 20, 120, 60);
    revealInScroller(target, pane, false, true);
    assert.equal(pane.scrollTop, 30);
    assert.equal(pane.scrollLeft, 20);
});

// Exercise actual D-pad ownership with deterministic DOM geometry. The browser
// fixtures exercise the same production key listener with rendered layout.
function directionalFixture(t: TestContext) {
    const dom = browser(t);
    const main = document.createElement('main');
    const aside = document.createElement('aside');
    document.body.replaceChildren(aside, main);
    const button = (
        parent: HTMLElement,
        id: string,
        x: number,
        y: number,
        width = 100,
        height = 40
    ) => {
        const target = document.createElement('button');
        target.dataset.focus = id;
        const rect = {
            left: x,
            right: x + width,
            top: y,
            bottom: y + height,
            x,
            y,
            width,
            height,
            toJSON: () => ({}),
        };
        Object.defineProperties(target, {
            offsetWidth: { value: width },
            offsetHeight: { value: height },
            getClientRects: { value: () => [rect] },
        });
        target.getBoundingClientRect = () => rect;
        parent.append(target);
        return target;
    };
    const remove = installRemote(
        () => undefined,
        () => false,
        () => undefined
    );
    const press = (key: string) => {
        (document.activeElement ?? document.body).dispatchEvent(
            new dom.window.KeyboardEvent('keydown', {
                key,
                bubbles: true,
                cancelable: true,
            })
        );
    };
    return { main, aside, button, press, remove };
}

test('D-pad vertical ownership skips hidden and same-band controls, stops at edges and recovers inside the refreshed page', (t) => {
    const { main, aside, button, press, remove } = directionalFixture(t);
    try {
        const home = button(aside, 'nav:home', 0, 120);
        const live = button(aside, 'nav:live', 0, 220);
        const top = button(main, 'top', 240, 100);
        button(main, 'same-band', 400, 100, 100, 80);
        const hidden = button(main, 'hidden', 240, 200);
        hidden.style.visibility = 'hidden';
        const bottom = button(main, 'bottom', 620, 320);
        top.focus();
        press('ArrowUp');
        assert.equal(document.activeElement, top);
        press('ArrowDown');
        assert.equal(document.activeElement, bottom);
        press('ArrowDown');
        assert.equal(document.activeElement, bottom);
        bottom.remove();
        press('ArrowUp');
        assert.equal(document.activeElement, top);
        press('ArrowLeft');
        assert.equal(document.activeElement, home);
        press('ArrowDown');
        assert.equal(document.activeElement, live);
        press('ArrowUp');
        assert.equal(document.activeElement, home);
    } finally {
        remove();
    }
});

test('Home follows semantic rail order when the prior row is behind the hero, and never wraps horizontally', (t) => {
    const { main, aside, button, press, remove } = directionalFixture(t);
    try {
        const home = button(aside, 'nav:home', 0, 120);
        const rows = document.createElement('div');
        rows.className = 'home-rows';
        main.append(rows);
        const rail = () => {
            const element = document.createElement('section');
            element.className = 'rail';
            element.setAttribute('data-tv-horizontal', '');
            rows.append(element);
            return element;
        };
        const first = rail();
        const second = rail();
        const a = button(first, 'rail-a', 240, 650);
        const b = button(first, 'rail-b', 480, 650);
        const c = button(second, 'rail-c', 240, 300);
        const d = button(second, 'rail-d', 480, 300);
        b.focus();
        press('ArrowDown');
        assert.equal(document.activeElement, d);
        press('ArrowDown');
        assert.equal(document.activeElement, d);
        press('ArrowRight');
        assert.equal(document.activeElement, d);
        press('ArrowUp');
        assert.equal(document.activeElement, b);
        press('ArrowLeft');
        assert.equal(document.activeElement, a);
        press('ArrowLeft');
        assert.equal(document.activeElement, home);
        c.focus();
        press('ArrowUp');
        assert.equal(document.activeElement, a);
    } finally {
        remove();
    }
});
