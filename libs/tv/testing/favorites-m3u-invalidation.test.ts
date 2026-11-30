import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    FavoriteM3uCatalogs,
    ProviderTransport,
} from '@iptvnator/tv/data-access';
import { m3uFavoriteReference } from '@iptvnator/shared/interfaces/favorites-sync';
import type { Source } from '@iptvnator/tv/util';

for (const inline of [false, true])
    test(`invalidating an in-flight M3U read prevents its result from repopulating the cache (inline ${inline})`, async () => {
        const row = {
            name: 'Synthetic returning channel',
            url: 'https://media.example/returning',
        };
        const source: Source = {
            id: 'synthetic-source',
            name: 'Synthetic playlist',
            provider: 'm3u',
            url: 'https://playlist.example/list.m3u',
            ...(inline ? { m3uItems: [] } : {}),
        };
        const catalogs = new FavoriteM3uCatalogs();
        const transport = new ProviderTransport('https://backend.example');
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let reads = 0;
        transport.request = async () => {
            const first = reads++ === 0;
            if (first) await gate;
            return { playlist: { items: first ? [] : [row] } };
        };
        const signal = new AbortController().signal;
        const old = catalogs.index(source, transport, signal, false);
        catalogs.invalidate(source);
        if (inline) source.m3uItems!.push(row);
        release();
        await assert.rejects(old, /superseded|aborted/i);
        const fresh = await catalogs.index(source, transport, signal, false);
        assert.equal(
            fresh.get((await m3uFavoriteReference(row.url)).urlHash)?.url,
            row.url
        );
        assert.equal(
            await catalogs.index(source, transport, signal, false),
            fresh
        );
        if (!inline) assert.equal(reads, 2);
    });
