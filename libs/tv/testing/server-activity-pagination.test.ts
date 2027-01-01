import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readServerActivity } from '@iptvnator/tv/data-access';
import {
    type ActivityAddress,
    type ActivityListResponse,
    emptyActivityState,
} from '@iptvnator/shared/interfaces/activity-sync';
import { profileScope } from '@iptvnator/shared/interfaces/profiles';
import type { Source } from '@iptvnator/tv/util';

const source: Source = {
    id: 'synthetic-tv-source',
    libraryId: 'source',
    provider: 'xtream',
    name: 'Synthetic source',
    url: 'https://provider.test/',
    username: 'synthetic-user',
    password: 'synthetic-password',
};
const scope = profileScope('11111111-2222-4333-8444-555555555555');
const context = {
    sourceId: 'source',
    sourceIncarnation: 'activity-incarnation',
    provider: 'xtream',
};
const address: ActivityAddress = {
    instanceId: 'instance',
    scope,
    sourceId: context.sourceId,
    sourceIncarnation: context.sourceIncarnation,
    content: { provider: 'xtream', kind: 'vod', id: '101' },
};
const entry = (id: string) => ({
    address: { ...address, content: { ...address.content, id } },
    state: emptyActivityState(),
});

function read(
    page: (cursor?: string) => ActivityListResponse,
    signal = new AbortController().signal
) {
    return readServerActivity(
        {
            supportsActivity: async () => true,
            activitySource: async () => source,
            activityContext: async () => context,
            activityPage: async (_id, _scope, _signal, cursor) => page(cursor),
        },
        source,
        address.instanceId,
        scope,
        signal
    );
}

test('fresh cursors on empty nonterminal activity pages abort without returning a partial snapshot', async () => {
    let requests = 0;
    const result = read(() => {
        requests++;
        if (requests === 1) return { entries: [entry('101')], cursor: 'next' };
        // A finite stand-in for a server returning fresh cursors indefinitely.
        return requests < 5
            ? { entries: [], cursor: `empty-${requests}` }
            : { entries: [] };
    });
    await assert.rejects(result, /Invalid activity cursor/);
    assert.equal(requests, 2);
});

test('nonempty activity pages may have short lengths and an empty terminal page', async () => {
    const cursors: Array<string | undefined> = [];
    const rows = await read((cursor) => {
        cursors.push(cursor);
        if (!cursor) return { entries: [entry('101')], cursor: 'one' };
        if (cursor === 'one') return { entries: [entry('102')], cursor: 'two' };
        return { entries: [] };
    });
    assert.deepEqual(cursors, [undefined, 'one', 'two']);
    assert.deepEqual(
        rows.map((row) => row.address.content.id),
        ['101', '102']
    );
    assert.deepEqual(await read(() => ({ entries: [] })), []);
});

test('a repeated cursor with distinct entries still fails closed', async () => {
    let requests = 0;
    await assert.rejects(
        read(() => ({
            entries: [entry(String(++requests))],
            cursor: 'repeat',
        })),
        /Invalid activity cursor/
    );
    assert.equal(requests, 2);
});

test('cancellation between activity pages does not fetch another page or return partial rows', async () => {
    const controller = new AbortController();
    let requests = 0;
    await assert.rejects(
        read(() => {
            if (++requests === 2) controller.abort();
            return {
                entries: [entry(String(requests))],
                cursor: `next-${requests}`,
            };
        }, controller.signal),
        /Activity read cancelled/
    );
    assert.equal(requests, 2);
});

test('fresh nonempty pages stop at the page budget, even below the entry budget', async () => {
    let requests = 0;
    await assert.rejects(
        read(() => {
            requests++;
            return requests < 205
                ? {
                      entries: [entry(String(requests))],
                      cursor: `next-${requests}`,
                  }
                : { entries: [] };
        }),
        /Activity page limit exceeded/
    );
    assert.equal(requests, 201);
});

test('the full entry budget fits in half-full pages plus an empty terminal page', async () => {
    let requests = 0;
    const rows = await read(() => {
        const page = requests++;
        return page < 200
            ? {
                  entries: Array.from({ length: 50 }, (_, i) =>
                      entry(String(page * 50 + i + 1))
                  ),
                  cursor: `next-${page}`,
              }
            : { entries: [] };
    });
    assert.equal(rows.length, 10000);
    assert.equal(requests, 201);
});
