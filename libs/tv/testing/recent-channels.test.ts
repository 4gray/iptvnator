import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as util from '@iptvnator/tv/util';
import type { Media, Source } from '@iptvnator/tv/util';
import { scopeFavoriteSelection } from '@iptvnator/tv/data-access';

const a: Source = {
    id: 'a',
    provider: 'xtream',
    name: 'Demo North',
    url: 'https://north.example',
};
const b: Source = { ...a, id: 'b', name: 'Demo South' };
const channel = (source: Source, id: string): Media => ({
    id: util.identity(source, 'live', id),
    sourceId: source.id,
    providerId: id,
    kind: 'live',
    title: `Demo channel ${id}`,
    raw: {},
});

for (const provider of ['xtream', 'stalker', 'm3u'] as const)
    test(`replacement ${provider} channels retain Recents and Previous without exposing retired channels`, () => {
        const source = { ...a, provider, libraryId: 'synthetic-library' };
        const providerId =
            provider === 'm3u' ? 'https://media.example/channel' : '42';
        const old: Media = {
            ...channel(source, providerId),
            id: util.identity(
                source,
                'live',
                provider === 'stalker' ? 'live:42' : providerId
            ),
            raw: { sharedFavoriteIncarnation: 'first' },
        };
        let data: util.UserData = {
            ...util.initialData(),
            sources: [source],
            library: {
                url: 'https://library.example',
                instanceId: 'synthetic-instance',
                token: '',
                originals: {},
                lastSync: 0,
            },
            sharedFavoriteContexts: {
                'synthetic-library': {
                    sourceId: 'synthetic-library',
                    sourceIncarnation: 'second',
                    provider,
                },
            },
        };
        data = util.recordProgress(data, progress(old, 1));
        const current = scopeFavoriteSelection(
            { ...old, raw: { sharedFavoriteIncarnation: 'second' } },
            data
        );
        assert.notEqual(current.id, old.id);
        assert.equal(current.viewingBaseId, old.id);
        const other = {
            ...channel(
                source,
                provider === 'm3u' ? 'https://media.example/other' : '43'
            ),
            raw: { sharedFavoriteIncarnation: 'second' },
        };
        if (provider === 'stalker')
            other.id = util.identity(source, 'live', 'live:43');
        data = util.recordProgress(data, progress(current, 2));
        data = util.recordProgress(data, progress(other, 3));
        assert.deepEqual(
            util.recentChannels(data).map((item) => item.id),
            [other.id, current.id]
        );
        const pair = new util.ConfirmedLiveChannels();
        pair.confirm(old, data);
        pair.confirm(current, data);
        pair.confirm(other, data);
        assert.equal(pair.previous(data), current);
    });
const progress = (item: Media, updated: number) => ({
    item,
    updated,
    seconds: 0,
    duration: 0,
});

test('recent channels are newest-first, unique, source/provider scoped and bounded after JSON reload', () => {
    const data = util.initialData();
    data.sources = [a, b];
    const first = channel(a, '1');
    data.history = [
        progress(first, 1),
        progress(channel(b, '1'), 4),
        progress({ ...first, title: 'Updated demo title' }, 5),
        progress({ ...channel(a, 'film'), kind: 'movie' }, 8),
        progress(channel({ ...a, id: 'removed' }, '1'), 10),
        progress(channel({ ...a, provider: 'stalker' }, '1'), 11),
    ];
    const before = JSON.stringify(data);
    assert.deepEqual(
        util
            .recentChannels(util.hydrateUserData(JSON.parse(before)))
            .map((m) => m.title),
        ['Updated demo title', 'Demo channel 1']
    );
    assert.equal(
        JSON.stringify(data),
        before,
        'deriving recents does not touch VOD positions or history'
    );
    data.history = Array.from({ length: 20 }, (_, n) =>
        progress(channel(a, String(n)), n)
    );
    assert.deepEqual(
        util.recentChannels(data).map((m) => m.providerId),
        Array.from({ length: 12 }, (_, n) => String(19 - n))
    );
    assert.deepEqual(
        util.recentChannels(util.removeSourceData(data, a.id)),
        []
    );
});

test('Stalker Live recents retain the provider catalog prefix and raw playback command', () => {
    const source: Source = { ...a, provider: 'stalker' };
    const item: Media = {
        ...channel(source, '5'),
        id: util.identity(source, 'live', 'live:5'),
        raw: { cmd: 'https://stream.example/five.ts' },
    };
    const data = {
        ...util.initialData(),
        sources: [source],
        history: [progress(item, 1)],
    };
    assert.deepEqual(util.recentChannels(data), [item]);
});

test('migrated Stalker radio remains distinct from TV in recents and the previous-channel pair', () => {
    const source: Source = { ...a, provider: 'stalker' };
    const radio: Media = {
        ...channel(source, '42'),
        id: util.identity(source, 'live', 'live:42'),
        raw: { radio: 'true' },
    };
    const data = util.hydrateUserData({
        sources: [source],
        history: [progress(radio, 1)],
    });
    const station = data.history[0].item;
    assert.equal(station.id, util.identity(source, 'live', 'radio:42'));
    const television = { ...radio, raw: {} };
    const pair = new util.ConfirmedLiveChannels();
    pair.confirm(station, data);
    pair.confirm(television, data);
    assert.equal(pair.previous(data), station);
    assert.deepEqual(
        util.recentChannels({
            ...data,
            history: [progress(television, 2), ...data.history],
        }),
        [television, station]
    );
});
