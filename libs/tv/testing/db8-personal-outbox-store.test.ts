import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
    nativePersonalOutboxStore,
    PERSONAL_OUTBOX_KEY,
    PERSONAL_OUTBOX_LIMIT,
    FRESH_STATE_KEY,
    nativeFreshStateStore,
} from '@iptvnator/tv/data-access';
import { nativeFixture, owner, kind } from './fresh-client-state-fixture';

const outboxKind = owner + '.personal-outbox:1';
const slot = 'personal-outbox-v1';
function store() {
    const value = nativePersonalOutboxStore(owner);
    assert.ok(value);
    return value;
}

test('private native outbox is separate from existing profile state, survives reload and never opens browser IDB', async (t) => {
    const fixture = nativeFixture(t);
    const profile = nativeFreshStateStore(owner);
    assert.ok(profile);
    assert.equal(await profile.getItem(FRESH_STATE_KEY), null);
    await profile.setItem(FRESH_STATE_KEY, 'owner profile state');
    const outbox = store();
    assert.equal(await outbox.getItem(PERSONAL_OUTBOX_KEY), null);
    await outbox.setItem(PERSONAL_OUTBOX_KEY, '{"pending":1}');
    assert.equal(await store().getItem(PERSONAL_OUTBOX_KEY), '{"pending":1}');
    assert.equal(await profile.getItem(FRESH_STATE_KEY), 'owner profile state');
    assert.equal(fixture.saved.get(kind)?.length, 1);
    assert.equal(fixture.saved.get(outboxKind)?.length, 1);
    assert.equal(fixture.idbOpens(), 0);
    const initial = fixture.saved.get(outboxKind)?.[0];
    assert.equal(initial?._id, 'C5vhf2FvdCI');
    assert.equal(initial?.slot, slot);
    const registration = fixture.calls.find(
        (call) => call.method === 'putKind' && call.input.id === outboxKind
    );
    assert.deepEqual(registration?.input, {
        id: outboxKind,
        owner,
        private: true,
        sync: false,
        indexes: [{ name: 'slot', props: [{ name: 'slot' }] }],
    });
});

test('concurrent first puts and stale revisions fail closed without overwriting pending intent', async (t) => {
    const fixture = nativeFixture(t);
    const first = store(),
        second = store();
    assert.deepEqual(
        await Promise.all([
            first.getItem(PERSONAL_OUTBOX_KEY),
            second.getItem(PERSONAL_OUTBOX_KEY),
        ]),
        [null, null]
    );
    const results = await Promise.allSettled([
        first.setItem(PERSONAL_OUTBOX_KEY, 'intent one'),
        second.setItem(PERSONAL_OUTBOX_KEY, 'intent two'),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(fixture.saved.get(outboxKind)?.length, 1);
    const stale = store(),
        current = store();
    await stale.getItem(PERSONAL_OUTBOX_KEY);
    await current.getItem(PERSONAL_OUTBOX_KEY);
    await current.setItem(PERSONAL_OUTBOX_KEY, 'new pending');
    await assert.rejects(stale.setItem(PERSONAL_OUTBOX_KEY, 'stale overwrite'));
    assert.equal(await store().getItem(PERSONAL_OUTBOX_KEY), 'new pending');
});

test('byte budget is explicit and failures do not drop previous durable payload', async (t) => {
    const fixture = nativeFixture(t);
    const outbox = store();
    await assert.rejects(outbox.setItem(PERSONAL_OUTBOX_KEY, 'blind'));
    await assert.rejects(outbox.getItem(FRESH_STATE_KEY));
    await outbox.getItem(PERSONAL_OUTBOX_KEY);
    await outbox.setItem(PERSONAL_OUTBOX_KEY, 'pending');
    await assert.rejects(
        outbox.setItem(
            PERSONAL_OUTBOX_KEY,
            'é'.repeat(PERSONAL_OUTBOX_LIMIT / 2 + 1)
        ),
        { name: 'QuotaExceededError' }
    );
    assert.equal(await store().getItem(PERSONAL_OUTBOX_KEY), 'pending');
    fixture.fail();
    await assert.rejects(outbox.setItem(PERSONAL_OUTBOX_KEY, 'uncommitted'));
    assert.equal(await store().getItem(PERSONAL_OUTBOX_KEY), 'pending');
});

test('malformed or duplicate private rows are never interpreted as fresh state', async (t) => {
    const fixture = nativeFixture(t);
    const outbox = store();
    const row = {
        _kind: outboxKind,
        _id: 'C5vhf2FvdCI',
        _rev: 1,
        slot,
        payload: 'pending',
    };
    fixture.saved.set(outboxKind, [{ ...row, _id: 'unknown' }]);
    await assert.rejects(outbox.getItem(PERSONAL_OUTBOX_KEY));
    fixture.saved.set(outboxKind, [row, { ...row, _rev: 2 }]);
    await assert.rejects(outbox.getItem(PERSONAL_OUTBOX_KEY));
    assert.equal(fixture.calls.filter((c) => c.method === 'put').length, 0);
});

function nightlyFixture(t: TestContext) {
    const nightly = 'com.iptvnator.tv.nightly.serverclient';
    let row: Record<string, unknown> | undefined;
    const calls: Record<string, unknown>[] = [];
    class Bridge {
        onservicecallback?: (text: string) => void;
        cancel() {
            /* no outside effect */
        }
        call(uri: string, value: string) {
            const request = JSON.parse(value);
            calls.push(request);
            const method = uri.split('/').pop();
            const reply: Record<string, unknown> = { returnValue: true };
            if (method === 'putKind') {
                assert.equal(request.owner, nightly);
                assert.equal(request.id, nightly + '.personal-outbox:1');
                assert.equal(request.private, true);
                assert.equal(request.sync, false);
            } else if (method === 'find') {
                assert.equal(
                    request.query.from,
                    nightly + '.personal-outbox:1'
                );
                reply.results = row ? [row] : [];
            } else if (method === 'put') {
                const next = request.objects[0];
                assert.equal(
                    next._id,
                    createHash('sha256')
                        .update(nightly + '/' + slot)
                        .digest()
                        .subarray(0, 8)
                        .toString('base64')
                        .replace(/=+$/, '')
                );
                row = { ...next, _rev: 1 };
            } else assert.fail('unexpected method');
            queueMicrotask(() =>
                this.onservicecallback?.(JSON.stringify(reply))
            );
        }
    }
    const runtime = {
        PalmServiceBridge: Bridge,
        PalmSystem: { identifier: nightly },
        location: { origin: 'file://' + nightly },
    };
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', {
        value: runtime,
        configurable: true,
    });
    t.after(() =>
        previous
            ? Object.defineProperty(globalThis, 'window', previous)
            : Reflect.deleteProperty(globalThis, 'window')
    );
    return { nightly, runtime, calls };
}

test('nightly owner uses separate deterministic native row and cannot access stable or forged origin', async (t) => {
    const { nightly, runtime, calls } = nightlyFixture(t);
    assert.equal(nativePersonalOutboxStore(owner), undefined);
    const outbox = nativePersonalOutboxStore(nightly);
    assert.ok(outbox);
    await outbox.getItem(PERSONAL_OUTBOX_KEY);
    await outbox.setItem(PERSONAL_OUTBOX_KEY, 'nightly pending');
    assert.equal(await outbox.getItem(PERSONAL_OUTBOX_KEY), 'nightly pending');
    runtime.location.origin = 'file://' + owner;
    assert.equal(nativePersonalOutboxStore(nightly), undefined);
    const prior = calls.length;
    await assert.rejects(outbox.getItem(PERSONAL_OUTBOX_KEY));
    assert.equal(calls.length, prior);
});
