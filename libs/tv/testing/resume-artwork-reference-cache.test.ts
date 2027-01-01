import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ResumeArtworkReferenceCache } from '../data-access/src/resume-artwork-reference-cache';
import {
    ResumeArtworkMemory,
    warmResumePrefetchArtwork,
} from '../data-access/src/resume-prefetch-artwork';
import type { ResumePreviewPage } from '../data-access/src/activity-resume-preview';
import { identity, type Source } from '@iptvnator/tv/util';

const source: Source = {
    id: 'local',
    libraryId: 'source',
    provider: 'xtream',
    name: 'Synthetic',
    searchBrowsing: 'server',
    url: 'https://private-source.test',
    username: 'private-user',
    password: 'private-password',
};
const id = identity(source, 'series', '123');
const url = 'https://poster.test/cover.png';
const page: ResumePreviewPage = {
    etag: '"tag"',
    incarnation: 'incarnation',
    revision: 'a'.repeat(64),
    entries: [
        {
            address: {
                instanceId: 'instance',
                scope: 'shared',
                sourceId: 'source',
                sourceIncarnation: 'incarnation',
                content: {
                    provider: 'xtream',
                    kind: 'episode',
                    id: '321',
                    seriesId: '123',
                },
            },
            state: {
                revision: 1,
                generation: 1,
                owner: null,
                watched: false,
                watchedOrigin: null,
                resume: { positionSeconds: 99 },
            },
        },
    ],
};
const binding = '[profile/consent/owner/source/etag/incarnation]';
function fixture() {
    const values = new Map<string, string>();
    let reads = 0;
    const store = {
        getItem: (key: string) => {
            reads++;
            return values.get(key) ?? null;
        },
        setItem: (key: string, value: string) => {
            values.set(key, value);
        },
        removeItem: (key: string) => {
            values.delete(key);
        },
    };
    return { values, store, reads: () => reads };
}

test('cold artwork reference cache reuses only authorized current page without provider/catalogue lookup', async () => {
    const { store, values, reads } = fixture();
    const first = new ResumeArtworkMemory(
        new ResumeArtworkReferenceCache(store)
    );
    first.rememberReferences(
        binding,
        page,
        source,
        new Map([
            [id, url],
            [
                identity(source, 'movie', 'other'),
                'https://poster.test/not-current.jpg',
            ],
        ]),
        () => true
    );
    // A newly constructed memory instance, no surviving in-memory entries.
    const cold = new ResumeArtworkMemory(
        new ResumeArtworkReferenceCache(store)
    );
    assert.deepEqual(
        cold.readReferences(binding, page, source, () => true),
        new Map([[id, url]])
    );
    let requests = 0;
    await warmResumePrefetchArtwork(
        page,
        source,
        {
            supportsWarmArtwork: async () => {
                requests++;
                return true;
            },
            catalogue: async () => {
                requests++;
                throw Error('Unexpected lookup');
            },
        },
        new AbortController().signal,
        () => true,
        () => undefined,
        undefined,
        cold.readReferences(binding, page, source, () => true)
    );
    assert.equal(requests, 0);
    const before = reads();
    assert.equal(
        cold.readReferences(binding, page, source, () => false).size,
        0
    );
    assert.equal(reads(), before);
    assert.equal(
        cold.readReferences(binding + 'changed-etag', page, source, () => true)
            .size,
        0
    );
    assert.equal(
        cold.readReferences(
            binding + 'changed-consent',
            page,
            source,
            () => true
        ).size,
        0
    );
    const persisted = [...values.values()].join('');
    for (const raw of [
        binding,
        id,
        'private-user',
        'private-password',
        'private-source',
        'positionSeconds',
        'not-current',
    ])
        assert.ok(!persisted.includes(raw));
    new ResumeArtworkReferenceCache(store).clear();
    assert.equal(values.size, 0);
});

test('compact reference record validates URL, malformed and oversized storage', () => {
    const { store, values } = fixture();
    const cache = new ResumeArtworkReferenceCache(store);
    const ids = Array.from({ length: 12 }, (_, n) => 'canonical-' + n);
    const posters = new Map(ids.map((id) => [id, url]));
    cache.remember(binding, ids, source, posters, () => true);
    assert.equal(cache.read(binding, ids, source, () => true).size, 12);
    const slot = [...values.keys()].find((key) => !key.endsWith(':index'))!;
    const compact = values.get(slot)!;
    const unpacked = JSON.parse(compact) as [
        number,
        string,
        [string, string][],
    ];
    const plain = JSON.stringify({
        version: 1,
        binding: unpacked[1],
        refs: unpacked[2].map(([id, url]) => ({ id, url })),
    });
    console.log(
        '12 ref UTF16 plain',
        plain.length * 2,
        'compact',
        compact.length * 2
    );
    assert.ok(compact.length < plain.length);
    for (const invalid of [
        '{',
        'X'.repeat(6000),
        JSON.stringify([
            1,
            unpacked[1],
            [[unpacked[2][0][0], 'https://poster.test/?token=secret']],
        ]),
    ]) {
        values.set(slot, invalid);
        assert.equal(cache.read(binding, ids, source, () => true).size, 0);
    }
});

test('legacy fallback bounded LRU and modern quota probe once, without affecting noncache keys', async () => {
    const { store, values } = fixture();
    const legacy = new ResumeArtworkReferenceCache(store, undefined);
    for (let n = 0; n < 50; n++)
        legacy.remember(
            'binding-' + n,
            [id],
            source,
            new Map([[id, url]]),
            () => true
        );
    assert.equal(values.size, 33);
    assert.equal(legacy.read('binding-49', [id], source, () => true).size, 1);
    assert.ok(
        [...values.entries()].reduce(
            (n, [k, v]) => n + 2 * (k.length + v.length),
            0
        ) <
            512 * 1024
    );
    let probes = 0;
    const modern = new ResumeArtworkReferenceCache(store, async () => {
        probes++;
        return { quota: 60 * 1024, usage: 20 * 1024 };
    });
    modern.read('missing', [id], source, () => true);
    await Promise.resolve();
    modern.remember('new', [id], source, new Map([[id, url]]), () => true);
    assert.equal(probes, 1);
    assert.equal(values.size, 3); // two slots within 24KiB after reserve
    assert.equal(modern.read('new', [id], source, () => true).size, 1);
});
