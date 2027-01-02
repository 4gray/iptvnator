import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ResumeArtworkReferenceCache } from '@iptvnator/tv/data-access';
import {
    ResumeArtworkMemory,
    warmResumePrefetchArtwork,
} from '@iptvnator/tv/data-access';
import type { ResumePreviewPage } from '@iptvnator/tv/data-access';
import { identity, tvStorageKey, type Source } from '@iptvnator/tv/util';
import { ProfileResumePrefetch } from '@iptvnator/tv/feature';
import { browser } from './dom';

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
const origin = 'https://poster.test';
const path = '/t/p/w500/synthetic.jpg';
const url = origin + path;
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
        new ResumeArtworkReferenceCache(store, undefined, origin)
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
        new ResumeArtworkReferenceCache(store, undefined, origin)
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
        origin,
    ])
        assert.ok(!persisted.includes(raw));
    new ResumeArtworkReferenceCache(store, undefined, origin).clear();
    assert.equal(values.size, 0);
});

test('compact reference record validates URL, malformed and oversized storage', (t) => {
    const { store, values } = fixture();
    const cache = new ResumeArtworkReferenceCache(store, undefined, origin);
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
        refs: unpacked[2].map(([id, ref]) => ({ id, url: origin + ref })),
    });
    t.diagnostic(
        `12 ref UTF16 plain ${plain.length * 2}, compact ${compact.length * 2}`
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
        compact.replace(path, path + '?signature=temporary'),
        compact.replace(path, path + '#temporary'),
        compact.replace(path, '/t/p/w500/private%2Dpassword.jpg'),
        compact.replace(path, '/t/p/w500/private-password.jpg'),
        compact.replace(path, '/signature/synthetic/cover.jpg'),
        compact.replace(path, 'https://other.test' + path),
    ]) {
        values.set(slot, invalid);
        assert.equal(cache.read(binding, ids, source, () => true).size, 0);
    }
});

test('signed links and embedded credentials never enter the persistent cache', () => {
    const { store, values } = fixture();
    const cache = new ResumeArtworkReferenceCache(store, undefined, origin);
    for (const unsafe of [
        url + '?signature=temporary',
        url + '#temporary',
        url + '%3Fsignature=temporary',
        'https://private-user:private-password@poster.test/cover.png',
        'https://poster.test/private%2Dpassword.jpg',
        'https://poster.test/private-user/cover.jpg',
        'https://poster.test/synthetic-token/cover.jpg',
        'https://poster.test/exp=1893456000~hmac=synthetic/cover.jpg',
        'https://poster.test/signature/synthetic/cover.jpg',
        'https://poster.test/t/p/w500/synthetic-token.jpg',
        'https://poster.test.invalid/t/p/w500/cover.jpg',
        'https://other.test/t/p/w500/cover.jpg',
        'https://poster.test/t/p/w500/../signed/cover.jpg',
    ]) {
        cache.remember(
            binding,
            [id],
            { ...source, token: 'synthetic-token' },
            new Map([[id, unsafe]]),
            () => true
        );
        assert.equal(values.size, 0);
    }
});

test('cold cache survives the first grant and is purged on withdrawal or replacement', (t) => {
    const dom = browser(t);
    const { store, values } = fixture();
    Object.defineProperty(dom.window, 'localStorage', {
        configurable: true,
        value: store,
    });
    store.setItem('unrelated', 'preserved');
    const cache = new ResumeArtworkReferenceCache(store, undefined, origin);
    for (const next of [undefined, 'replacement']) {
        cache.remember(binding, [id], source, new Map([[id, url]]), () => true);
        const pool = new ProfileResumePrefetch();
        pool.checkArtworkGrant(undefined);
        pool.checkArtworkGrant('original');
        pool.checkArtworkGrant('original');
        assert.equal(
            cache.read(binding, [id], source, () => true).get(id),
            url
        );
        pool.checkArtworkGrant(next);
        assert.deepEqual([...values], [['unrelated', 'preserved']]);
    }
});

test('artwork switch and local browsing block both memory and persistent reuse', (t) => {
    const dom = browser(t);
    const { store, values } = fixture();
    Object.defineProperty(dom.window, 'localStorage', {
        configurable: true,
        value: store,
    });
    const memory = new ResumeArtworkMemory(
        new ResumeArtworkReferenceCache(store, undefined, origin)
    );
    const posters = new Map([[id, url]]);
    memory.rememberReferences(binding, page, source, posters, () => true);
    memory.remember(binding, posters);
    assert.deepEqual(
        memory.forPage(binding, page, source, () => true),
        posters
    );
    assert.equal(memory.forPage(binding, page, source, () => false).size, 0);
    const disabled = tvStorageKey('iptvnator.tv.disableCatalogueArtwork');
    for (const local of [false, true]) {
        if (local) store.removeItem(disabled);
        else store.setItem(disabled, '1');
        const selected: Source = local
            ? { ...source, searchBrowsing: 'tv' }
            : source;
        const before = [...values];
        assert.equal(
            memory.forPage(binding, page, selected, () => true).size,
            0
        );
        memory.rememberReferences('other', page, selected, posters, () => true);
        assert.deepEqual([...values], before);
    }
    memory.clear();
    assert.equal(memory.forPage(binding, page, source, () => true).size, 0);
    assert.equal(values.size, 0);
});

test('legacy fallback bounded LRU and modern quota probe once, without affecting noncache keys', async () => {
    const { store, values } = fixture();
    const legacy = new ResumeArtworkReferenceCache(store, undefined, origin);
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
    const modern = new ResumeArtworkReferenceCache(
        store,
        async () => {
            probes++;
            return { quota: 60 * 1024, usage: 20 * 1024 };
        },
        origin
    );
    modern.read('missing', [id], source, () => true);
    await Promise.resolve();
    modern.remember('new', [id], source, new Map([[id, url]]), () => true);
    assert.equal(probes, 1);
    assert.equal(values.size, 3); // two slots within 24KiB after reserve
    assert.equal(modern.read('new', [id], source, () => true).size, 1);
});
