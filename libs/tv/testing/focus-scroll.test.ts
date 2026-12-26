import assert from 'node:assert/strict';
import { test } from 'node:test';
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
