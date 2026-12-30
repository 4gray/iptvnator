import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { mediaTitle, type Media, type Progress } from '@iptvnator/tv/util';
import { Poster, Hero, ResumeCard, ChannelCard } from '@iptvnator/tv/ui';
import { tvDisplayTitle } from '@iptvnator/tv/ui';
import { browser } from './dom';
import { EpisodeCard } from '@iptvnator/tv/feature/episode-card';
import type { TvModel } from '@iptvnator/tv/feature';

test('only known decorative tokens after a language prefix are replaced for TV display', () => {
    for (const [raw, expected] of [
        ['EN \uD83C\uDDFA\uD83C\uDDF8 Home fixture', 'EN Home fixture'],
        ['FR \uE123 Démo à Montréal 072', 'FR Démo à Montréal 072'],
        ['EN \u25A1 Home fixture', 'EN Home fixture'],
        ['EN \u22C6 Fixture 053', 'EN * Fixture 053'],
        ['FR \u22C6 Démo à Montréal 072', 'FR * Démo à Montréal 072'],
        ['[FR] \u22C6 Été 071', '[FR] * Été 071'],
        ['EN * Fixture 053', 'EN * Fixture 053'],
        ['EN Fixture \u22C6 053', 'EN Fixture \u22C6 053'],
        ['Fixture \u22C6 053', 'Fixture \u22C6 053'],
        ['EN \u22C6', 'EN \u22C6'],
        ['EN \u2759 Home fixture', 'EN Home fixture'],
        ['EN \uFFFD Home fixture', 'EN Home fixture'],
        ['[FR] \uD83C\uDFF3\uFE0F\u200D\uD83C\uDF08 Été 071', '[FR] Été 071'],
        ['AR \u25A0 مرحبا بالعالم', 'AR مرحبا بالعالم'],
        ['JA \uD83C\uDDEF\uD83C\uDDF5 日本語の映画', 'JA 日本語の映画'],
        ['EN - Home fixture', 'EN - Home fixture'],
        ['Démo à Montréal 072', 'Démo à Montréal 072'],
        ['Український фільм', 'Український фільм'],
        ['中文电影', '中文电影'],
        ['EN Film \uD83D\uDE00 sequel', 'EN Film \uD83D\uDE00 sequel'],
        [
            'A title □ with a meaningful symbol',
            'A title □ with a meaningful symbol',
        ],
        ['EN \u25A0', 'EN \u25A0'],
    ]) {
        assert.equal(tvDisplayTitle(raw), expected);
        assert.equal(
            tvDisplayTitle(expected),
            expected,
            'idempotent display copy'
        );
    }
});

test('Home card, hero, and poster display a safe title without changing the media handed to playback or details', async (t) => {
    browser(t);
    const root = document.createElement('div');
    const item: Media = Object.freeze({
        id: 'original:id',
        sourceId: 'source',
        providerId: '007',
        title: 'EN \uD83C\uDDEC\uD83C\uDDE7 Film fixture',
        kind: 'movie',
        raw: Object.freeze({
            title: 'EN \uD83C\uDDEC\uD83C\uDDE7 Film fixture',
        }),
    });
    const progress: Progress = { item, seconds: 30, duration: 120, updated: 1 };
    const seen: Media[] = [];
    const open = (media: Media) => seen.push(media);
    try {
        await act(() =>
            render(h(ResumeCard, { progress, open: () => open(item) }), root)
        );
        assert.equal(
            root.querySelector('strong')?.textContent,
            'EN Film fixture'
        );
        assert.equal(
            root.querySelector('article')?.getAttribute('aria-label'),
            'EN Film fixture'
        );
        assert.equal(
            root.querySelector('progress')?.getAttribute('aria-label'),
            'EN Film fixture: viewing progress'
        );
        assert.equal(
            root.querySelector('button')?.dataset.focus,
            'original:id'
        );
        root.querySelector('button')?.click();
        await act(() =>
            render(h(Hero, { item, progress, open, play: open }), root)
        );
        assert.equal(root.querySelector('h1')?.textContent, 'EN Film fixture');
        root.querySelector<HTMLButtonElement>('[data-focus="hero"]')?.click();
        root.querySelector<HTMLButtonElement>(
            '[data-focus="hero-resume"]'
        )?.click();
        await act(() => render(h(Poster, { item, open }), root));
        assert.equal(
            root.querySelector('strong')?.textContent,
            'EN Film fixture'
        );
        assert.equal(
            root.querySelector('.poster-fallback')?.textContent,
            'EN Film fixture'
        );
        root.querySelector('button')?.click();
        assert.equal(seen.length, 4);
        assert.ok(seen.every((media) => media === item));
        assert.equal(
            mediaTitle(item),
            'EN \uD83C\uDDEC\uD83C\uDDE7 Film fixture'
        );
        assert.equal(item.providerId, '007');
    } finally {
        await act(() => render(null, root));
    }
});

test('channel and episode display sanitize only provider media titles and retain raw actions and source label', async (t) => {
    browser(t);
    const root = document.createElement('div');
    const sourceName = 'EN \uE123 Source name';
    const channel: Media = Object.freeze({
        id: 'live:007',
        sourceId: 'source',
        providerId: '007',
        title: 'EN \u25A1 Channel fixture',
        kind: 'live',
        raw: Object.freeze({}),
    });
    const episode: Media = Object.freeze({
        ...channel,
        id: 'episode:008',
        providerId: '008',
        title: 'FR \uE123 Episode fixture',
        kind: 'episode',
        episode: 2,
    });
    const seen: Media[] = [];
    const play = (item: Media) => seen.push(item);
    const tv = { data: { positions: {} }, play } as unknown as TvModel;
    try {
        await act(() =>
            render(
                h(ChannelCard, { item: channel, sourceName, open: play }),
                root
            )
        );
        assert.equal(
            root.querySelector('strong')?.textContent,
            'EN Channel fixture'
        );
        assert.equal(root.querySelector('small')?.textContent, sourceName);
        assert.equal(root.querySelector('button')?.dataset.focus, channel.id);
        root.querySelector('button')?.click();
        await act(() =>
            render(
                h(EpisodeCard, {
                    tv,
                    item: episode,
                    index: 0,
                    onFocus: () => undefined,
                }),
                root
            )
        );
        assert.equal(
            root.querySelector('strong')?.textContent,
            'FR Episode fixture'
        );
        assert.equal(
            root.querySelector('button')?.getAttribute('aria-label'),
            'Episode 2: FR Episode fixture'
        );
        assert.equal(root.querySelector('button')?.dataset.focus, episode.id);
        root.querySelector('button')?.click();
        assert.deepEqual(seen, [channel, episode]);
        assert.equal(seen[0], channel);
        assert.equal(seen[1], episode);
        assert.equal(channel.title, 'EN \u25A1 Channel fixture');
        assert.equal(episode.title, 'FR \uE123 Episode fixture');
    } finally {
        await act(() => render(null, root));
    }
});

test('actual language-tagged star operator is ASCII on the resume card without changing the stored title', async (t) => {
    browser(t);
    const root = document.createElement('div');
    const rawTitle = 'EN \u22C6 Fixture 053';
    const item: Media = Object.freeze({
        id: 'movie:fixture',
        sourceId: 'source',
        providerId: '007',
        title: rawTitle,
        kind: 'movie',
        raw: Object.freeze({ title: rawTitle }),
    });
    const progress: Progress = { item, seconds: 30, duration: 120, updated: 1 };
    const seen: Media[] = [];
    try {
        await act(() =>
            render(
                h(ResumeCard, { progress, open: () => seen.push(item) }),
                root
            )
        );
        assert.equal(
            root.querySelector('strong')?.textContent,
            'EN * Fixture 053'
        );
        assert.equal(
            root.querySelector('article')?.getAttribute('aria-label'),
            'EN * Fixture 053'
        );
        assert.equal(
            root.querySelector('progress')?.getAttribute('aria-label'),
            'EN * Fixture 053: viewing progress'
        );
        assert.equal(
            root.querySelector('button')?.dataset.focus,
            'movie:fixture'
        );
        root.querySelector('button')?.click();
        assert.equal(seen[0], item);
        assert.equal(item.title, rawTitle);
        assert.equal(item.raw.title, rawTitle);
        assert.equal(mediaTitle(item), rawTitle);
        assert.equal(item.providerId, '007');
    } finally {
        await act(() => render(null, root));
    }
});
