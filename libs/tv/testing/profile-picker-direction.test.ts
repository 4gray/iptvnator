import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installRemote } from '@iptvnator/tv/ui';
import { browser } from './dom';

/** Actual legacy key handler; geometry read count is deterministic, not a hardware timing claim. */
test('profile D-pad moves to the next enabled sibling without measuring every card; wrapped rows retain directional geometry', (t) => {
    let remove: () => void = () => undefined;
    t.after(() => remove());
    const dom = browser(t);
    const picker = document.createElement('div');
    picker.className = 'profile-picker';
    picker.setAttribute('data-tv-modal', '');
    const row = document.createElement('div');
    row.className = 'profile-cards';
    picker.append(row);
    document.body.append(picker);
    let measurements = 0;
    const create = (x: number, y: number, disabled = false) => {
        const card = document.createElement('button');
        card.className = 'profile-card';
        card.disabled = disabled;
        const rect = {
            left: x,
            top: y,
            right: x + 120,
            bottom: y + 120,
            width: 120,
            height: 120,
            x,
            y,
            toJSON: () => ({}),
        };
        Object.defineProperties(card, {
            offsetTop: { value: y },
            offsetLeft: { value: x },
            offsetWidth: { value: 120 },
            offsetHeight: { value: 120 },
            getClientRects: { value: () => [rect] },
        });
        card.getBoundingClientRect = () => {
            measurements++;
            return rect;
        };
        row.append(card);
        return card;
    };
    const a = create(0, 0);
    create(150, 0, true);
    const b = create(300, 0);
    const c = create(450, 0);
    const d = create(300, 160);
    remove = installRemote(
        () => undefined,
        () => false,
        () => undefined
    );

    const key = (keyCode: number) =>
        document.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', {
                key: 'Unidentified',
                keyCode,
                bubbles: true,
                cancelable: true,
            })
        );
    a.focus();
    key(39);
    assert.equal(document.activeElement, b);
    key(39);
    assert.equal(document.activeElement, c);
    key(37);
    assert.equal(document.activeElement, b);
    assert.equal(
        measurements,
        0,
        'same-row steps should avoid all bounding-box measurements'
    );
    key(40);
    assert.equal(document.activeElement, d);
    assert.ok(
        measurements > 0,
        'wrapped row navigation retains ordinary geometric selection'
    );
});
