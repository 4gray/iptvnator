import { TestBed } from '@angular/core/testing';
import { SettingsStore } from '@iptvnator/services';
import { EpgSourceSettingsService } from '@iptvnator/services';
import { Subject } from 'rxjs';
import { EpgQueueResult, EpgQueueService } from './epg-queue.service';
import { XtreamApiService } from './xtream-api.service';
import { XtreamXmltvFallbackService } from './xtream-xmltv-fallback.service';
import type { EpgItem } from '@iptvnator/shared/interfaces';
import { buildXtreamEpgMappingKey } from '@iptvnator/shared/interfaces';
import { normalizeEpgName } from './epg-name-normalization';

describe('EpgQueueService', () => {
    let service: EpgQueueService;
    let xtreamApi: { getShortEpg: jest.Mock; getFullEpg: jest.Mock };
    let fallback: {
        getProgramsForChannel: jest.Mock;
        getCurrentProgramsBatch: jest.Mock;
        findChannelIdsByName: jest.Mock;
    };
    let settings: {
        preferUploadedEpgOverXtream: jest.Mock;
        resolvedEpgOffsetMinutes: jest.Mock;
    };

    const credentials = {
        serverUrl: 'https://xtream.example.com',
        username: 'user',
        password: 'pass',
    };

    type ServicePrivates = {
        fetchEpg: (
            portalCredentials: typeof credentials,
            streamId: number
        ) => Promise<void>;
        shouldFetch: (streamId: number) => boolean;
        xmltvPreviewByStreamId: Map<number, EpgItem>;
        epgChannelByStreamId: Map<number, string>;
    };

    beforeEach(() => {
        jest.useFakeTimers();

        xtreamApi = {
            getShortEpg: jest.fn().mockResolvedValue([]),
            getFullEpg: jest.fn().mockResolvedValue([]),
        };
        fallback = {
            getProgramsForChannel: jest.fn().mockResolvedValue([]),
            getCurrentProgramsBatch: jest.fn().mockResolvedValue({}),
            findChannelIdsByName: jest.fn().mockResolvedValue({}),
        };
        settings = {
            preferUploadedEpgOverXtream: jest.fn(() => false),
            resolvedEpgOffsetMinutes: jest.fn(() => 0),
        };

        TestBed.configureTestingModule({
            providers: [
                EpgQueueService,
                { provide: XtreamApiService, useValue: xtreamApi },
                { provide: XtreamXmltvFallbackService, useValue: fallback },
                { provide: SettingsStore, useValue: settings },
                {
                    provide: EpgSourceSettingsService,
                    useValue: { changed$: new Subject<void>() },
                },
            ],
        });

        service = TestBed.inject(EpgQueueService);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    function priv(): ServicePrivates {
        return service as unknown as ServicePrivates;
    }

    function seedXmltvPreview(streamId: number, channelId: string): EpgItem {
        const item = makeEpgItem(channelId, `${channelId} now`);
        priv().xmltvPreviewByStreamId.set(streamId, item);
        return item;
    }

    function listing(
        title: string,
        startOffsetMin: number,
        durationMin: number
    ): EpgItem {
        const nowSeconds = Math.floor(Date.now() / 1000);
        const start = nowSeconds + startOffsetMin * 60;
        const stop = start + durationMin * 60;
        return {
            id: title,
            epg_id: title,
            title,
            lang: 'en',
            start: new Date(start * 1000).toISOString(),
            end: new Date(stop * 1000).toISOString(),
            stop: new Date(stop * 1000).toISOString(),
            description: '',
            channel_id: 'channel-42',
            start_timestamp: String(start),
            stop_timestamp: String(stop),
        };
    }

    it('cuts the preview window out of the full guide at the provider clock when a display offset is set', async () => {
        settings.resolvedEpgOffsetMinutes.mockReturnValue(60);
        xtreamApi.getFullEpg.mockResolvedValue([
            listing('Next', 15, 30),
            listing('Provider now', -15, 30),
            listing('Really on air', -75, 60),
            listing('Long gone', -180, 60),
            listing('Later', 45, 30),
        ]);

        await priv().fetchEpg(credentials, 42);

        // +60: the programme really on air is the one the provider filed an
        // hour ago, which the short EPG (starting at provider-now) never has.
        expect(xtreamApi.getShortEpg).not.toHaveBeenCalled();
        expect(service.getCached(42)?.map((item) => item.title)).toEqual([
            'Really on air',
            'Provider now',
            'Next',
        ]);
    });

    it('keeps using the cheap short EPG without an offset and drops the cache when the offset changes', async () => {
        xtreamApi.getShortEpg.mockResolvedValue([
            listing('Provider now', -15, 30),
        ]);

        await priv().fetchEpg(credentials, 42);

        expect(xtreamApi.getFullEpg).not.toHaveBeenCalled();
        expect(service.getCached(42)).toHaveLength(1);

        settings.resolvedEpgOffsetMinutes.mockReturnValue(30);

        // A different offset is a different window; the cached one is stale.
        expect(service.getCached(42)).toBeNull();
    });

    it('discards a preview window fetched for a previous offset and fetches again', async () => {
        let resolveShort!: (items: EpgItem[]) => void;
        xtreamApi.getShortEpg.mockImplementationOnce(
            () =>
                new Promise<EpgItem[]>((resolve) => {
                    resolveShort = resolve;
                })
        );
        xtreamApi.getFullEpg.mockResolvedValue([
            listing('Provider now', -15, 30),
            listing('Really on air', -75, 60),
        ]);
        const emitted: string[][] = [];
        const sub = service.epgResult$.subscribe(({ items }) =>
            emitted.push(items.map((item) => item.title))
        );
        const settle = async () => {
            for (let i = 0; i < 10; i++) await Promise.resolve();
        };

        await service.enqueue([{ streamId: 42 }], new Set([42]), credentials);
        expect(xtreamApi.getShortEpg).toHaveBeenCalledTimes(1);

        // The setting changes while the short-EPG request is on the wire;
        // the reload it triggers finds the stream in flight and skips it.
        settings.resolvedEpgOffsetMinutes.mockReturnValue(60);
        await service.enqueue([{ streamId: 42 }], new Set([42]), credentials);
        resolveShort([listing('Provider now', -15, 30)]);
        await settle();
        jest.advanceTimersByTime(201);
        await settle();

        // The stale window is neither committed nor emitted; the stream is
        // fetched again from the full guide at the new provider clock.
        expect(emitted).toEqual([['Really on air', 'Provider now']]);
        expect(xtreamApi.getShortEpg).toHaveBeenCalledTimes(1);
        expect(xtreamApi.getFullEpg).toHaveBeenCalledTimes(1);
        expect(service.getCached(42)?.map((item) => item.title)).toEqual([
            'Really on air',
            'Provider now',
        ]);
        sub.unsubscribe();
    });

    it('retires a request that fails after the offset changed and fetches again', async () => {
        let rejectShort!: (error: Error) => void;
        xtreamApi.getShortEpg.mockImplementationOnce(
            () =>
                new Promise<EpgItem[]>((_, reject) => {
                    rejectShort = reject;
                })
        );
        xtreamApi.getFullEpg.mockResolvedValue([
            listing('Provider now', -15, 30),
            listing('Really on air', -75, 60),
        ]);
        const settle = async () => {
            for (let i = 0; i < 10; i++) await Promise.resolve();
        };

        await service.enqueue([{ streamId: 42 }], new Set([42]), credentials);
        settings.resolvedEpgOffsetMinutes.mockReturnValue(60);
        await service.enqueue([{ streamId: 42 }], new Set([42]), credentials);
        rejectShort(new Error('provider down'));
        await settle();
        jest.advanceTimersByTime(201);
        await settle();

        // The failure belonged to the retired request: no cooldown, and the
        // stream was fetched again at the new provider clock.
        expect(xtreamApi.getFullEpg).toHaveBeenCalledTimes(1);
        expect(service.getCached(42)?.map((item) => item.title)).toEqual([
            'Really on air',
            'Provider now',
        ]);
    });

    it('drops a failure cooldown together with the cache when the offset changes', async () => {
        xtreamApi.getShortEpg.mockRejectedValueOnce(new Error('provider down'));
        xtreamApi.getFullEpg.mockResolvedValue([
            listing('Really on air', -75, 60),
        ]);

        await priv().fetchEpg(credentials, 42);
        expect(priv().shouldFetch(42)).toBe(false);

        // The cooldown answered "no short EPG at the provider's now"; a new
        // offset asks a different question and must fetch again at once.
        settings.resolvedEpgOffsetMinutes.mockReturnValue(60);
        expect(priv().shouldFetch(42)).toBe(true);

        await priv().fetchEpg(credentials, 42);
        expect(xtreamApi.getFullEpg).toHaveBeenCalledTimes(1);
        expect(service.getCached(42)?.map((item) => item.title)).toEqual([
            'Really on air',
        ]);
    });

    it('caches empty EPG responses and does not immediately refetch them', async () => {
        xtreamApi.getShortEpg.mockResolvedValue([]);

        await priv().fetchEpg(credentials, 101);

        expect(service.getCached(101)).toEqual([]);
        expect(xtreamApi.getShortEpg).toHaveBeenCalledWith(
            credentials,
            101,
            3,
            { suppressErrorLog: true }
        );
        expect(priv().shouldFetch(101)).toBe(false);
    });

    it('applies a cooldown after EPG request failures', async () => {
        xtreamApi.getShortEpg.mockRejectedValue(new Error('EPG failed'));

        await priv().fetchEpg(credentials, 202);

        expect(priv().shouldFetch(202)).toBe(false);

        jest.advanceTimersByTime(60_001);

        expect(priv().shouldFetch(202)).toBe(true);
    });

    it('falls back to pre-fetched XMLTV when Xtream returns empty', async () => {
        xtreamApi.getShortEpg.mockResolvedValue([]);
        const xmltvItem = seedXmltvPreview(303, 'sample.guide');

        await priv().fetchEpg(credentials, 303);

        expect(service.getCached(303)).toEqual([xmltvItem]);
        expect(fallback.getProgramsForChannel).not.toHaveBeenCalled();
    });

    it('does not consult XMLTV when Xtream already returned programs', async () => {
        const apiItems = [makeEpgItem('sample.guide', 'Sample Noon')];
        xtreamApi.getShortEpg.mockResolvedValue(apiItems);
        seedXmltvPreview(404, 'sample.guide');

        await priv().fetchEpg(credentials, 404);

        expect(service.getCached(404)).toEqual(apiItems);
    });

    it('skips XMLTV when Xtream is empty AND no XMLTV preview was prefetched', async () => {
        xtreamApi.getShortEpg.mockResolvedValue([]);

        await priv().fetchEpg(credentials, 505);

        expect(service.getCached(505)).toEqual([]);
        expect(fallback.getCurrentProgramsBatch).not.toHaveBeenCalled();
    });

    it('batch-prefetches XMLTV for entries with epgChannelId on enqueue', async () => {
        fallback.getCurrentProgramsBatch.mockResolvedValue({
            'sample.guide': makeEpgItem('sample.guide', 'Sample Evening News'),
            'sample.secondary.guide': makeEpgItem(
                'sample.secondary.guide',
                'Sample Case'
            ),
        });
        xtreamApi.getShortEpg.mockResolvedValue([]);

        await service.enqueue(
            [
                { streamId: 1, epgChannelId: 'sample.guide' },
                { streamId: 2, epgChannelId: 'sample.secondary.guide' },
                { streamId: 3 },
            ],
            new Set([1, 2, 3]),
            credentials
        );

        expect(fallback.getCurrentProgramsBatch).toHaveBeenCalledTimes(1);
        expect(fallback.getCurrentProgramsBatch).toHaveBeenCalledWith([
            'sample.guide',
            'sample.secondary.guide',
        ]);
    });

    it('uses XMLTV directly when the user prefers uploaded EPG', async () => {
        fallback.getCurrentProgramsBatch.mockResolvedValue({
            'sample.guide': makeEpgItem(
                'sample.guide',
                'Sample Evening News (XMLTV)'
            ),
        });
        settings.preferUploadedEpgOverXtream.mockReturnValue(true);

        await service.enqueue(
            [{ streamId: 707, epgChannelId: 'sample.guide' }],
            new Set([707]),
            credentials
        );

        expect(xtreamApi.getShortEpg).not.toHaveBeenCalled();
        const cached = service.getCached(707);
        expect(cached?.[0].title).toBe('Sample Evening News (XMLTV)');
    });

    it('resolves same missing provider ID by each stream name without sharing matches', async () => {
        fallback.findChannelIdsByName.mockResolvedValue({
            'alpha one': 'xml.alpha',
            'beta two': 'xml.beta',
            'gamma three': 'xml.gamma',
        });
        fallback.getCurrentProgramsBatch
            .mockResolvedValueOnce({})
            .mockImplementation((ids: string[]) =>
                Promise.resolve(
                    Object.fromEntries(
                        ids.map((id) => [
                            id,
                            makeEpgItem(id, `${id} programme`),
                        ])
                    )
                )
            );
        settings.preferUploadedEpgOverXtream.mockReturnValue(true);

        await service.enqueue(
            [
                {
                    streamId: 1,
                    epgChannelId: 'missing',
                    channelName: 'Alpha One HD',
                },
                {
                    streamId: 2,
                    epgChannelId: 'missing',
                    channelName: 'Béta-Two FHD',
                },
                {
                    streamId: 3,
                    epgChannelId: 'missing',
                    channelName: 'Gamma Three 4K',
                },
            ],
            new Set([1, 2, 3]),
            credentials
        );

        expect(service.getCached(1)?.[0].channel_id).toBe('xml.alpha');
        expect(service.getCached(2)?.[0].channel_id).toBe('xml.beta');
        expect(service.getCached(3)?.[0].channel_id).toBe('xml.gamma');
    });

    it('passes the original channel name to fallback matching', async () => {
        fallback.findChannelIdsByName.mockResolvedValue({
            [normalizeEpgName('Sample League TV HD+')]: 'xml.league',
        });
        fallback.getCurrentProgramsBatch
            .mockResolvedValueOnce({})
            .mockResolvedValueOnce({
                'xml.league': makeEpgItem('xml.league', 'Football'),
            });
        settings.preferUploadedEpgOverXtream.mockReturnValue(true);

        await service.enqueue(
            [
                {
                    streamId: 31,
                    epgChannelId: 'missing',
                    channelName: 'Sample League TV HD+',
                },
            ],
            new Set([31]),
            credentials
        );

        expect(fallback.findChannelIdsByName).toHaveBeenCalledWith([
            'Sample League TV HD+',
        ]);
        expect(service.getCached(31)?.[0].channel_id).toBe('xml.league');
    });

    it('keeps a visible name-only XMLTV preview while a merged enqueue runs', async () => {
        settings.preferUploadedEpgOverXtream.mockReturnValue(false);
        fallback.findChannelIdsByName.mockResolvedValue({
            'sample channel': 'sample.guide',
        });
        fallback.getCurrentProgramsBatch.mockResolvedValueOnce({
            'sample.guide': makeEpgItem('sample.guide', 'Uploaded Preview'),
        });
        const providerResolvers: Array<(items: EpgItem[]) => void> = [];
        xtreamApi.getShortEpg.mockImplementation(
            () =>
                new Promise((resolve) => {
                    providerResolvers.push(resolve);
                })
        );

        await service.enqueue(
            [{ streamId: 88, channelName: 'Sample Channel' }],
            new Set([88, 89]),
            credentials
        );
        expect(priv().xmltvPreviewByStreamId.get(88)?.title).toBe(
            'Uploaded Preview'
        );

        await service.enqueue(
            [{ streamId: 89 }],
            new Set([88, 89]),
            credentials
        );
        expect(priv().xmltvPreviewByStreamId.get(88)?.title).toBe(
            'Uploaded Preview'
        );
        providerResolvers[0]([]);
        await Promise.resolve();
        await Promise.resolve();

        expect(service.getCached(88)?.[0].title).toBe('Uploaded Preview');
    });

    it('keeps numbered sports channels distinct and leaves ambiguous names unmapped', async () => {
        fallback.findChannelIdsByName.mockResolvedValue({
            'sample sports 1': 'xml.one',
            'sample sports 2': 'xml.two',
            'ambiguous channel': null,
        });
        fallback.getCurrentProgramsBatch
            .mockResolvedValueOnce({})
            .mockImplementation((ids: string[]) =>
                Promise.resolve(
                    Object.fromEntries(
                        ids.map((id) => [
                            id,
                            makeEpgItem(id, `${id} programme`),
                        ])
                    )
                )
            );
        settings.preferUploadedEpgOverXtream.mockReturnValue(true);

        await service.enqueue(
            [
                {
                    streamId: 10,
                    epgChannelId: 'missing',
                    channelName: 'Sample Sports 1 HD',
                },
                {
                    streamId: 11,
                    epgChannelId: 'missing',
                    channelName: 'Sample Sports 2 UHD',
                },
                {
                    streamId: 12,
                    epgChannelId: 'missing',
                    channelName: 'Ambiguous Channel',
                },
            ],
            new Set([10, 11, 12]),
            credentials
        );

        expect(service.getCached(10)?.[0].channel_id).toBe('xml.one');
        expect(service.getCached(11)?.[0].channel_id).toBe('xml.two');
        expect(service.getCached(12)).toBeNull();
        expect(xtreamApi.getShortEpg).toHaveBeenCalledWith(credentials, 12, 3, {
            suppressErrorLog: true,
        });
    });

    it('keeps exact valid shared IDs and manual mappings ahead of name recovery', async () => {
        fallback.getCurrentProgramsBatch.mockResolvedValue({
            'valid.epg': makeEpgItem('valid.epg', 'Exact guide'),
            'manual.epg': makeEpgItem('manual.epg', 'Manual guide'),
        });
        settings.preferUploadedEpgOverXtream.mockReturnValue(true);
        const originalElectron = window.electron;
        window.electron = {
            getEpgMappingsBatch: jest.fn().mockResolvedValue({
                [buildXtreamEpgMappingKey('playlist', 21)]: 'manual.epg',
            }),
        } as unknown as typeof window.electron;
        try {
            await service.enqueue(
                [
                    {
                        streamId: 20,
                        epgChannelId: 'valid.epg',
                        channelName: 'Other Name',
                    },
                    {
                        streamId: 21,
                        epgChannelId: 'missing',
                        channelName: 'Other Name',
                        playlistId: 'playlist',
                    },
                    {
                        streamId: 22,
                        epgChannelId: 'valid.epg',
                        channelName: 'Different Name',
                    },
                ],
                new Set([20, 21, 22]),
                credentials
            );
        } finally {
            window.electron = originalElectron;
        }
        expect(service.getCached(20)?.[0].channel_id).toBe('valid.epg');
        expect(service.getCached(21)?.[0].channel_id).toBe('manual.epg');
        expect(service.getCached(22)?.[0].channel_id).toBe('valid.epg');
        expect(fallback.findChannelIdsByName).not.toHaveBeenCalled();
    });

    it('does not use name recovery when a manual EPG mapping has no programmes', async () => {
        const mappings = jest.fn().mockResolvedValue({
            [buildXtreamEpgMappingKey('playlist', 23)]: 'manual.empty',
        });
        const originalElectron = window.electron;
        window.electron = {
            getEpgMappingsBatch: mappings,
        } as unknown as typeof window.electron;
        settings.preferUploadedEpgOverXtream.mockReturnValue(true);
        fallback.getCurrentProgramsBatch.mockResolvedValue({});
        xtreamApi.getShortEpg.mockResolvedValue([]);
        try {
            await service.enqueue(
                [
                    {
                        streamId: 23,
                        epgChannelId: 'provider.id',
                        channelName: 'A plausible name match',
                        playlistId: 'playlist',
                    },
                ],
                new Set([23]),
                credentials
            );
        } finally {
            window.electron = originalElectron;
        }

        expect(mappings).toHaveBeenCalledTimes(1);
        expect(fallback.getCurrentProgramsBatch).toHaveBeenCalledWith([
            'manual.empty',
        ]);
        expect(fallback.findChannelIdsByName).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(201);
        expect(xtreamApi.getShortEpg).toHaveBeenCalledWith(credentials, 23, 3, {
            suppressErrorLog: true,
        });
        expect(service.getCached(23)).toEqual([]);
    });

    it('only the latest enqueue commits queue state when prefetches overlap', async () => {
        // Defer batch resolutions so we can interleave them.
        let resolveA!: (v: Record<string, EpgItem>) => void;
        let resolveB!: (v: Record<string, EpgItem>) => void;
        fallback.getCurrentProgramsBatch
            .mockImplementationOnce(
                () =>
                    new Promise<Record<string, EpgItem>>((res) => {
                        resolveA = res;
                    })
            )
            .mockImplementationOnce(
                () =>
                    new Promise<Record<string, EpgItem>>((res) => {
                        resolveB = res;
                    })
            );

        // preferUploaded=true makes the commit path call recordSuccess
        // directly when XMLTV has a hit, so a stale older commit would
        // be observable as an unwanted emit.
        settings.preferUploadedEpgOverXtream.mockReturnValue(true);

        const events: number[] = [];
        const sub = service.epgResult$.subscribe(({ streamId }) =>
            events.push(streamId)
        );

        // A: streams 11, 12 — both with epgChannelId so both would emit
        //    via XMLTV-first path if A's commit ran.
        const enqueueA = service.enqueue(
            [
                { streamId: 11, epgChannelId: 'a-only-1' },
                { streamId: 12, epgChannelId: 'a-only-2' },
            ],
            new Set([11, 12]),
            credentials
        );
        // B: streams 21 only.
        const enqueueB = service.enqueue(
            [{ streamId: 21, epgChannelId: 'b-only' }],
            new Set([21]),
            credentials
        );

        // Resolve B first — it's the latest, should commit.
        resolveB({ 'b-only': makeEpgItem('b-only', 'B-current') });
        await enqueueB;

        // Then resolve A — older, should bail without touching state.
        resolveA({
            'a-only-1': makeEpgItem('a-only-1', 'A1-current'),
            'a-only-2': makeEpgItem('a-only-2', 'A2-current'),
        });
        await enqueueA;

        expect(events).toEqual([21]);
        expect(service.getCached(21)?.[0].title).toBe('B-current');
        expect(service.getCached(11)).toBeNull();
        expect(service.getCached(12)).toBeNull();
        expect(priv().xmltvPreviewByStreamId.has(11)).toBe(false);
        expect(priv().xmltvPreviewByStreamId.has(12)).toBe(false);

        sub.unsubscribe();
    });

    it('does not let an older name lookup overwrite the latest XMLTV preview', async () => {
        let resolveOldName!: (matches: Record<string, string | null>) => void;
        let resolveLatestBatch!: (items: Record<string, EpgItem>) => void;
        fallback.findChannelIdsByName.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolveOldName = resolve;
                })
        );
        fallback.getCurrentProgramsBatch.mockImplementation((ids: string[]) => {
            if (ids.includes('new.xml')) {
                return new Promise((resolve) => {
                    resolveLatestBatch = resolve;
                });
            }
            return Promise.resolve({});
        });
        settings.preferUploadedEpgOverXtream.mockReturnValue(true);

        const oldEnqueue = service.enqueue(
            [{ streamId: 50, channelName: 'Old name' }],
            new Set([50]),
            credentials
        );
        await Promise.resolve();
        await Promise.resolve();

        const latestEnqueue = service.enqueue(
            [{ streamId: 50, epgChannelId: 'new.xml' }],
            new Set([50]),
            credentials
        );
        resolveLatestBatch({ 'new.xml': makeEpgItem('new.xml', 'Latest') });
        await latestEnqueue;
        await jest.advanceTimersByTimeAsync(201);
        expect(service.getCached(50)?.[0].title).toBe('Latest');

        resolveOldName({ 'old name': 'old.xml' });
        await oldEnqueue;

        expect(priv().xmltvPreviewByStreamId.get(50)?.title).toBe('Latest');
        expect(service.getCached(50)?.[0].title).toBe('Latest');
    });

    it('drops stale queued provider fetches while a newer XMLTV prefetch is pending', async () => {
        let resolveLatestBatch!: (v: Record<string, EpgItem>) => void;
        fallback.getCurrentProgramsBatch.mockImplementationOnce(
            () =>
                new Promise<Record<string, EpgItem>>((resolve) => {
                    resolveLatestBatch = resolve;
                })
        );
        xtreamApi.getShortEpg.mockResolvedValue([]);

        await service.enqueue([1, 2], new Set([1, 2]), credentials);
        expect(xtreamApi.getShortEpg).toHaveBeenCalledWith(credentials, 1, 3, {
            suppressErrorLog: true,
        });

        const latestEnqueue = service.enqueue(
            [{ streamId: 3, epgChannelId: 'three.epg' }],
            new Set([3]),
            credentials
        );

        jest.advanceTimersByTime(201);
        await Promise.resolve();

        expect(xtreamApi.getShortEpg).not.toHaveBeenCalledWith(
            credentials,
            2,
            3,
            { suppressErrorLog: true }
        );

        resolveLatestBatch({});
        await latestEnqueue;
    });

    describe('across accounts', () => {
        // Panels number streams from 1, so stream ids collide between them.
        const other = {
            serverUrl: 'https://other-panel.example.com',
            username: 'viewer',
            password: 'secret',
        };
        const titleFor = (portal: { username: string }) =>
            portal.username === credentials.username ? 'A-Show' : 'B-Show';

        it("answers only the account that filled the cache and fetches another account's stream itself", async () => {
            xtreamApi.getShortEpg.mockImplementation(
                async (portal: { username: string }) => [
                    makeEpgItem('channel-1', titleFor(portal)),
                ]
            );

            await service.enqueue([1], new Set([1]), credentials);
            await jest.advanceTimersByTimeAsync(0);
            expect(service.getCached(1, credentials)?.[0]?.title).toBe(
                'A-Show'
            );
            expect(service.getCached(1, other)).toBeNull();

            await service.enqueue([1], new Set([1]), other);
            // The running loop picks it up after its inter-request delay.
            await jest.advanceTimersByTimeAsync(500);

            expect(xtreamApi.getShortEpg).toHaveBeenLastCalledWith(
                other,
                1,
                3,
                { suppressErrorLog: true }
            );
            expect(service.getCached(1, other)?.[0]?.title).toBe('B-Show');
        });

        it('tags each result with its account', async () => {
            xtreamApi.getShortEpg.mockResolvedValue([
                makeEpgItem('channel-1', 'A-Show'),
            ]);
            const results: EpgQueueResult[] = [];
            service.epgResult$.subscribe((result) => results.push(result));

            await service.enqueue([1], new Set([1]), credentials);
            await jest.advanceTimersByTimeAsync(0);

            expect(results).toHaveLength(1);
            expect(service.isResultFor(results[0], credentials)).toBe(true);
            expect(service.isResultFor(results[0], other)).toBe(false);
            // The same account written another way is the same account.
            expect(
                service.isResultFor(results[0], {
                    ...credentials,
                    serverUrl: `${credentials.serverUrl}/`,
                })
            ).toBe(true);
        });

        it("moves a running queue to the new account and drops the old one's late results", async () => {
            let releaseOldRequest!: (items: EpgItem[]) => void;
            xtreamApi.getShortEpg.mockImplementation(
                (portal: { username: string }, streamId: number) =>
                    portal === credentials && streamId === 1
                        ? new Promise<EpgItem[]>((resolve) => {
                              releaseOldRequest = resolve;
                          })
                        : Promise.resolve([
                              makeEpgItem(
                                  `channel-${streamId}`,
                                  titleFor(portal)
                              ),
                          ])
            );

            await service.enqueue([1, 2, 3], new Set([1, 2, 3]), credentials);
            await service.enqueue([1, 2], new Set([1, 2]), other);
            await jest.advanceTimersByTimeAsync(1_000);
            releaseOldRequest([makeEpgItem('channel-1', 'A-Show')]);
            await jest.advanceTimersByTimeAsync(0);

            const calls = xtreamApi.getShortEpg.mock.calls;
            expect(calls[0]?.[0]).toBe(credentials);
            expect(calls.slice(1).map(([portal]) => portal)).toEqual(
                calls.slice(1).map(() => other)
            );
            expect(calls.slice(1).map(([, streamId]) => streamId)).toEqual([
                1, 2,
            ]);
            expect(service.getCached(1, other)?.[0]?.title).toBe('B-Show');
        });
    });

    it('clones the caller visibleIds Set so external mutation is harmless', async () => {
        const visible = new Set([1, 2, 3]);
        await service.enqueue(
            [{ streamId: 1, epgChannelId: 'a' }],
            visible,
            credentials
        );

        visible.delete(1);
        visible.delete(2);

        // Internal visible set must still contain 1.
        const internal = (service as unknown as { visibleSet: Set<number> })
            .visibleSet;
        expect(internal.has(1)).toBe(true);
        expect(internal.has(2)).toBe(true);
        expect(internal.has(3)).toBe(true);
    });

    it('clears stale XMLTV preview when a re-enqueue removes the channel id', async () => {
        // First enqueue: stream 100 has a hit.
        fallback.getCurrentProgramsBatch.mockResolvedValueOnce({
            'sample.guide': makeEpgItem('sample.guide', 'Sample Evening News'),
        });
        xtreamApi.getShortEpg.mockResolvedValue([]);

        await service.enqueue(
            [{ streamId: 100, epgChannelId: 'sample.guide' }],
            new Set([100]),
            credentials
        );
        expect(priv().xmltvPreviewByStreamId.get(100)?.title).toBe(
            'Sample Evening News'
        );

        // Second enqueue: same stream 100 but no longer has an epgChannelId.
        // Batch isn't called (no ids to fetch); preview must be cleared.
        fallback.getCurrentProgramsBatch.mockResolvedValueOnce({});
        await service.enqueue(
            [{ streamId: 100, epgChannelId: undefined }],
            new Set([100]),
            credentials
        );

        expect(priv().xmltvPreviewByStreamId.has(100)).toBe(false);
        expect(priv().epgChannelByStreamId.has(100)).toBe(false);
    });

    it('prunes XMLTV preview when its cache entry has expired (TTL-aware)', async () => {
        fallback.getCurrentProgramsBatch.mockResolvedValueOnce({
            'sample.guide': makeEpgItem('sample.guide', 'Sample Evening News'),
        });
        xtreamApi.getShortEpg.mockResolvedValue([]);

        // Initial enqueue: stream 100 visible, gets cached.
        await service.enqueue(
            [{ streamId: 100, epgChannelId: 'sample.guide' }],
            new Set([100]),
            credentials
        );
        expect(priv().xmltvPreviewByStreamId.has(100)).toBe(true);

        // Stream 100 leaves the viewport but still has a (live) cache entry,
        // so prune keeps the preview alive — by design.
        await service.enqueue([], new Set([]), credentials);
        expect(priv().xmltvPreviewByStreamId.has(100)).toBe(true);

        // Advance past the 5-minute cache TTL. Now the cache entry is stale;
        // prune must drop the preview rather than cling to an expired hit.
        jest.advanceTimersByTime(5 * 60 * 1000 + 1);
        await service.enqueue([], new Set([]), credentials);

        expect(priv().xmltvPreviewByStreamId.has(100)).toBe(false);
        expect(priv().epgChannelByStreamId.has(100)).toBe(false);
    });

    it('prunes XMLTV previews with no corresponding EPG channel entry', async () => {
        seedXmltvPreview(999, 'orphan.xml');

        await service.enqueue([], new Set(), credentials);

        expect(priv().xmltvPreviewByStreamId.has(999)).toBe(false);
    });

    it('does not re-emit on empty→empty transitions', async () => {
        xtreamApi.getShortEpg.mockResolvedValue([]);
        const events: number[] = [];
        const sub = service.epgResult$.subscribe(({ streamId }) =>
            events.push(streamId)
        );

        await priv().fetchEpg(credentials, 808);
        await priv().fetchEpg(credentials, 808);

        expect(events).toEqual([808]);
        sub.unsubscribe();
    });
});

function makeEpgItem(channelId: string, title: string): EpgItem {
    return {
        id: `${channelId}|x`,
        epg_id: '',
        title,
        lang: '',
        start: '2026-05-07T08:00:00Z',
        end: '2026-05-07T09:00:00Z',
        stop: '2026-05-07T09:00:00Z',
        description: '',
        channel_id: channelId,
        start_timestamp: '0',
        stop_timestamp: '0',
    };
}
