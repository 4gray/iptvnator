import assert from 'node:assert/strict';
import { test } from 'node:test';
import { receivePersonalState } from '@iptvnator/tv/data-access';
import { initialData, type Source } from '@iptvnator/tv/util';

const source = (id: string): Source => ({
    id: 'local-' + id,
    libraryId: id,
    provider: 'xtream',
    name: 'Synthetic library ' + id,
    url: 'https://' + id + '.test/',
    username: 'test-user',
    password: 'test-password',
});
const a = source('a');
const b = source('b');
const data = { ...initialData(), sources: [a, b] };
const row = (source: Source, count = 1) => ({ source, count });

test('healthy durable refresh uses no duplicate remote reads', async () => {
    let reads = 0;
    const result = await receivePersonalState(
        data,
        () => data,
        () => true,
        async (source) => {
            reads++;
            return row(source);
        },
        (value) => value.count,
        async () => [row(b), row(a)]
    );
    assert.equal(reads, 0);
    assert.deepEqual(result, {
        rows: [row(a), row(b)],
        readFailed: false,
        writeFailed: false,
    });
});

test('writer quota failure preserves verified server rows with write failure explicit', async () => {
    const reads: string[] = [];
    const result = await receivePersonalState(
        data,
        () => data,
        () => true,
        async (source) => {
            reads.push(source.id);
            return row(source, 42);
        },
        (value) => value.count,
        async () => {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
    );
    assert.deepEqual(reads, [a.id, b.id]);
    assert.deepEqual(result, {
        rows: [row(a, 42), row(b, 42)],
        readFailed: false,
        writeFailed: true,
    });
});

test('partial durable refresh retries only the omitted source; verified remote failure stays visible', async () => {
    const reads: string[] = [];
    const result = await receivePersonalState(
        data,
        () => data,
        () => true,
        async (source) => {
            reads.push(source.id);
            throw new Error('Server unavailable');
        },
        (value: ReturnType<typeof row>) => value.count,
        async () => [row(a)]
    );
    assert.deepEqual(reads, [b.id]);
    assert.deepEqual(result, {
        rows: [row(a)],
        readFailed: true,
        writeFailed: true,
    });
});

test('retired owner cannot publish late read fallback', async () => {
    let owns = true;
    let published = 0;
    const result = await receivePersonalState(
        data,
        () => data,
        () => owns,
        async (source) => {
            owns = false;
            return row(source);
        },
        (value) => value.count,
        async () => [],
        () => published++
    );
    assert.equal(result, undefined);
    assert.equal(published, 0);
});

test('foreign or changed source cannot enter projection and global read limit holds', async () => {
    const result = await receivePersonalState(
        data,
        () => data,
        () => true,
        async (source) => row(source, 6000),
        (value) => value.count,
        async () => [row({ ...a, password: 'other-password' })]
    );
    assert.deepEqual(result, {
        rows: [row(a, 6000)],
        readFailed: true,
        writeFailed: true,
    });
});
