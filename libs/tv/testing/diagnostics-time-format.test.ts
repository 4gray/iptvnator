import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDiagnosticsTimeFormatter } from '@iptvnator/tv/util';

const today = new Date(2026, 0, 15, 0, 1).getTime();
const yesterday = new Date(2026, 0, 14, 23, 59, 43).getTime();
const clock = (at: number) =>
    new Date(at).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });
const day = (at: number) =>
    new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' });

test('diagnostic batches preserve localized times across midnight', () => {
    const format = createDiagnosticsTimeFormatter(today);
    assert.equal(format(today), clock(today));
    assert.equal(format(yesterday), `${day(yesterday)} ${clock(yesterday)}`);
    assert.equal(
        createDiagnosticsTimeFormatter(yesterday)(yesterday),
        clock(yesterday)
    );
});

test('one clock and one lazy date formatter serve a whole diagnostic batch', (t) => {
    const original = Intl.DateTimeFormat;
    let calls = 0;
    Intl.DateTimeFormat = new Proxy(original, {
        construct(target, args) {
            calls++;
            return Reflect.construct(target, args);
        },
    });
    t.after(() => {
        Intl.DateTimeFormat = original;
    });
    const format = createDiagnosticsTimeFormatter(today);
    assert.equal(calls, 0);
    for (let i = 0; i < 500; i++) format(today + i);
    assert.equal(calls, 1);
    for (let i = 0; i < 500; i++) format(yesterday - i);
    assert.equal(calls, 2);
    // Reopen/refresh the log after a system locale or timezone change:
    // a fresh batch will use new platform defaults, not the old pair.
    const next = createDiagnosticsTimeFormatter(today);
    next(today);
    assert.equal(calls, 3);
});

test('rollback and a missing or broken Intl keep native localized fallback', (t) => {
    const expected = `${day(yesterday)} ${clock(yesterday)}`;
    const original = Intl.DateTimeFormat;
    let attempts = 0;
    Intl.DateTimeFormat = new Proxy(original, {
        construct() {
            attempts++;
            throw new Error('Formatter unavailable');
        },
    });
    t.after(() => {
        Intl.DateTimeFormat = original;
    });
    const rollback = createDiagnosticsTimeFormatter(today, false);
    assert.equal(rollback(yesterday), expected);
    assert.equal(attempts, 0);
    const format = createDiagnosticsTimeFormatter(today);
    assert.equal(format(yesterday), expected);
    assert.equal(format(yesterday), expected);
    assert.equal(attempts, 1);

    Object.defineProperty(Intl, 'DateTimeFormat', {
        value: undefined,
        writable: true,
        configurable: true,
    });
    assert.equal(createDiagnosticsTimeFormatter(today)(yesterday), expected);
});

test('invalid timestamps and a platform without locale methods remain readable', (t) => {
    const originalTime = Date.prototype.toLocaleTimeString;
    const originalDate = Date.prototype.toLocaleDateString;
    Date.prototype.toLocaleTimeString = Date.prototype.toLocaleDateString =
        () => {
            throw new Error('No locale support');
        };
    t.after(() => {
        Date.prototype.toLocaleTimeString = originalTime;
        Date.prototype.toLocaleDateString = originalDate;
    });
    const fallback = createDiagnosticsTimeFormatter(today, false);
    assert.equal(fallback(today), '00:01:00');
    assert.equal(
        fallback(yesterday),
        new Date(yesterday).toDateString() + ' 23:59:43'
    );
    assert.equal(fallback(NaN), 'Invalid Date');
});
