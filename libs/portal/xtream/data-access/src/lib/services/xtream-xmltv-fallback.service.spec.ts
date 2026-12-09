import { TestBed } from '@angular/core/testing';
import { SettingsStore } from '@iptvnator/services';
import { EpgPreferencesService, EpgSourceSettingsService } from '@iptvnator/services';
import { signal } from '@angular/core';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { normalizeEpgName } from './epg-name-normalization';
import { XtreamXmltvFallbackService } from './xtream-xmltv-fallback.service';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { Subject } from 'rxjs';

jest.mock('@iptvnator/portal/shared/util', () => ({
    createLogger: () => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    }),
}));

describe('XtreamXmltvFallbackService', () => {
    type Bridge = {
        getChannelPrograms: jest.Mock<Promise<EpgProgram[]>, [string]>;
        getCurrentProgramsBatch: jest.Mock<
            Promise<Record<string, EpgProgram | null>>,
            [string[], { nowMs?: number }?]
        >;
        getEpgChannels: jest.Mock<Promise<{ channels: Array<{ id: string; displayName: string }> }>, []>;
    };

    let bridge: Bridge;
    let epgOffsetMinutes = 0;
    let sourceRevision: ReturnType<typeof signal<number>>;
    let sourceChanged: Subject<void>;
    let reportProgress: ((progress: { status: string }) => void) | null;
    const originalElectron = (window as { electron?: unknown }).electron;

    beforeEach(() => {
        epgOffsetMinutes = 0;
        sourceRevision = signal(0);
        sourceChanged = new Subject<void>();
        reportProgress = null;
        bridge = {
            getChannelPrograms: jest.fn(),
            getCurrentProgramsBatch: jest.fn(),
            getEpgChannels: jest.fn(),
        };
        (window as { electron?: unknown }).electron = bridge;
    });

    afterEach(() => {
        if (originalElectron === undefined) {
            delete (window as { electron?: unknown }).electron;
        } else {
            (window as { electron?: unknown }).electron = originalElectron;
        }
    });

    function makeService(): XtreamXmltvFallbackService {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                XtreamXmltvFallbackService,
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: {
                        onProgress: (callback: (progress: { status: string }) => void) => {
                            reportProgress = callback;
                        },
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        resolvedEpgOffsetMinutes: () => epgOffsetMinutes,
                    },
                },
                { provide: EpgPreferencesService, useValue: { enabled: () => true } },
                {
                    provide: EpgSourceSettingsService,
                    useValue: { revision: sourceRevision, changed$: sourceChanged },
                },
            ],
        });
        return TestBed.inject(XtreamXmltvFallbackService);
    }

    it('uses uploaded XMLTV after provider failure and preserves the error when XMLTV is empty', async () => {
        const service = makeService();
        const providerError = new Error('Invalid full EPG listing');
        const fetchProvider = jest.fn().mockRejectedValue(providerError);
        const channel = 'sample.guide';
        bridge.getChannelPrograms
            .mockResolvedValueOnce([
                {
                    channel,
                    start: '2026-05-07T08:00:00Z',
                    stop: '2026-05-07T09:00:00Z',
                    title: 'Synthetic Programme',
                    desc: null,
                    category: null,
                },
            ])
            .mockResolvedValueOnce([]);
        const args = {
            epgChannelId: channel,
            preferUploaded: false,
            fetchProvider,
        };
        await expect(service.resolveCurrentEpg(args)).resolves.toEqual([
            expect.objectContaining({
                channel_id: channel,
                title: 'Synthetic Programme',
            }),
        ]);
        await expect(service.resolveCurrentEpg(args)).rejects.toBe(
            providerError
        );
    });

    it('tries name-resolved XMLTV before a nonempty provider guide when uploaded is preferred', async () => {
        const service = makeService();
        bridge.getEpgChannels.mockResolvedValue({
            channels: [{ id: 'fresh.guide', displayName: 'Sample Channel HD' }],
        });
        bridge.getChannelPrograms
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([{
                channel: 'fresh.guide',
                start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z',
                title: 'Uploaded Programme',
                desc: null,
                category: null,
            }]);
        const provider = jest.fn().mockResolvedValue([
            { title: 'Provider Programme' },
        ]);

        await expect(service.resolveCurrentEpg({
            epgChannelId: 'stale.guide',
            channelName: 'Sample Channel',
            preferUploaded: true,
            fetchProvider: provider,
        })).resolves.toEqual([
            expect.objectContaining({ title: 'Uploaded Programme' }),
        ]);
        expect(provider).not.toHaveBeenCalled();
    });

    it.each([true, false])(
        'reports unavailable XMLTV when the provider is empty (uploaded first: %s)',
        async (preferUploaded) => {
            const service = makeService();
            const error = new Error('XMLTV schedule unavailable');
            bridge.getChannelPrograms.mockRejectedValue(error);
            const fetchProvider = jest.fn().mockResolvedValue([]);
            const args = {
                epgChannelId: 'synthetic.channel',
                preferUploaded,
                fetchProvider,
            };
            await expect(service.resolveCurrentEpg(args)).rejects.toBe(error);
            expect(bridge.getChannelPrograms).toHaveBeenCalledWith(
                'synthetic.channel',
                { rejectOnError: true, nowMs: expect.any(Number) }
            );
            const items = [{ title: 'Synthetic Programme' }];
            fetchProvider.mockResolvedValue(items);
            await expect(service.resolveCurrentEpg(args)).resolves.toEqual(
                items
            );
        }
    );

    it('queries the XMLTV schedule in the provider clock with a display offset', async () => {
        const now = Date.parse('2026-05-07T20:00:00Z');
        const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
        try {
            epgOffsetMinutes = 720;
            bridge.getChannelPrograms.mockResolvedValue([]);
            await makeService().getProgramsForChannel('synthetic.channel', 7);

            expect(bridge.getChannelPrograms).toHaveBeenCalledWith(
                'synthetic.channel',
                {
                    rejectOnError: true,
                    nowMs: now - 720 * 60_000,
                    archiveDays: 7,
                }
            );
        } finally {
            clock.mockRestore();
        }
    });

    it('returns [] when window.electron bridge is unavailable', async () => {
        delete (window as { electron?: unknown }).electron;
        const service = makeService();

        await expect(service.getProgramsForChannel('sample.guide')).resolves.toEqual(
            []
        );
        await expect(
            service.getCurrentProgramsBatch(['sample.guide'])
        ).resolves.toEqual({});
        expect(bridge.getChannelPrograms).not.toHaveBeenCalled();
        expect(bridge.getCurrentProgramsBatch).not.toHaveBeenCalled();
    });

    it('maps EpgProgram rows to EpgItem with timestamp pairs preserved', async () => {
        const service = makeService();
        const program: EpgProgram = {
            channel: 'sample.guide',
            start: '2026-05-07T08:00:00Z',
            stop: '2026-05-07T09:00:00Z',
            startTimestamp: 1778155200,
            stopTimestamp: 1778158800,
            title: 'Sample Evening News',
            desc: 'News',
            category: null,
        };
        bridge.getChannelPrograms.mockResolvedValue([program]);

        const items = await service.getProgramsForChannel('sample.guide');

        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
            channel_id: 'sample.guide',
            title: 'Sample Evening News',
            description: 'News',
            start: '2026-05-07T08:00:00Z',
            stop: '2026-05-07T09:00:00Z',
            end: '2026-05-07T09:00:00Z',
            start_timestamp: '1778155200',
            stop_timestamp: '1778158800',
        });
    });

    it('derives timestamps from ISO strings when startTimestamp is missing', async () => {
        const service = makeService();
        bridge.getChannelPrograms.mockResolvedValue([
            {
                channel: 'sample.guide',
                start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z',
                title: 'X',
                desc: null,
                category: null,
            },
        ]);

        const items = await service.getProgramsForChannel('sample.guide');

        expect(Number(items[0].start_timestamp)).toBe(
            Math.floor(Date.parse('2026-05-07T08:00:00Z') / 1000)
        );
        expect(Number(items[0].stop_timestamp)).toBe(
            Math.floor(Date.parse('2026-05-07T09:00:00Z') / 1000)
        );
    });

    it('skips empty / nullish channel IDs in batch lookup', async () => {
        const service = makeService();
        bridge.getCurrentProgramsBatch.mockResolvedValue({
            'sample.guide': {
                channel: 'sample.guide',
                start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z',
                title: 'Show',
                desc: null,
                category: null,
            },
        });

        const result = await service.getCurrentProgramsBatch([
            'sample.guide',
            '',
            null,
            undefined,
            '   ',
        ]);

        expect(bridge.getCurrentProgramsBatch).toHaveBeenCalledWith(
            ['sample.guide'],
            {
                nowMs: expect.any(Number),
            }
        );
        expect(Object.keys(result)).toEqual(['sample.guide']);
    });

    it('asks the bridge for programmes airing at the provider clock under a display offset', async () => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-05-23T10:30:00.000Z'));
        try {
            epgOffsetMinutes = 60;
            const service = makeService();
            bridge.getCurrentProgramsBatch.mockResolvedValue({});

            await service.getCurrentProgramsBatch(['sample.guide']);

            expect(bridge.getCurrentProgramsBatch).toHaveBeenCalledWith(
                ['sample.guide'],
                { nowMs: Date.parse('2026-05-23T09:30:00.000Z') }
            );
        } finally {
            jest.useRealTimers();
        }
    });

    it('uses getChannelPrograms even when getCurrentProgramsBatch is missing', async () => {
        (window as { electron?: unknown }).electron = {
            getChannelPrograms: bridge.getChannelPrograms,
        };
        const service = makeService();
        bridge.getChannelPrograms.mockResolvedValue([
            {
                channel: 'sample.guide',
                start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z',
                title: 'Sample Evening News',
                desc: null,
                category: null,
            },
        ]);

        const items = await service.getProgramsForChannel('sample.guide');
        const batch = await service.getCurrentProgramsBatch(['sample.guide']);

        expect(items).toHaveLength(1);
        expect(batch).toEqual({});
    });

    it('uses getCurrentProgramsBatch even when getChannelPrograms is missing', async () => {
        (window as { electron?: unknown }).electron = {
            getCurrentProgramsBatch: bridge.getCurrentProgramsBatch,
        };
        const service = makeService();
        bridge.getCurrentProgramsBatch.mockResolvedValue({
            'sample.guide': {
                channel: 'sample.guide',
                start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z',
                title: 'Now',
                desc: null,
                category: null,
            },
        });

        const items = await service.getProgramsForChannel('sample.guide');
        const batch = await service.getCurrentProgramsBatch(['sample.guide']);

        expect(items).toEqual([]);
        expect(Object.keys(batch)).toEqual(['sample.guide']);
    });

    it('matches normalized channel names and rejects duplicate normalized names', async () => {
        const service = makeService();
        bridge.getEpgChannels.mockResolvedValue({ channels: [
            { id: 'xml.one', displayName: 'Bétá News HD' },
            { id: 'xml.two', displayName: 'Ambiguous Channel' },
            { id: 'xml.three', displayName: 'Ambiguous-Channel FHD' },
            { id: 'xml.four', displayName: 'Orbit League 1' },
            { id: 'xml.five', displayName: 'Orbit League 2' },
        ] });

        await expect(service.findChannelIdsByName([
            'Beta-News 4K', 'Ambiguous Channel', 'Orbit League 1 UHD', 'Orbit League 2 HD',
        ])).resolves.toEqual({
            'beta news': 'xml.one',
            'ambiguous channel': null,
            'orbit league 1': 'xml.four',
            'orbit league 2': 'xml.five',
        });
        expect(bridge.getEpgChannels).toHaveBeenCalledTimes(1);
    });

    it('matches XMLTV display-name aliases for compact Xtream channel names', async () => {
        const service = makeService();
        bridge.getEpgChannels.mockResolvedValue({ channels: [
            { id: 'guide.synthetic1', displayName: 'Metro+ Champions League 2' },
            { id: 'guide.synthetic1', displayName: 'Metro+ Champions 2 HD' },
            { id: 'guide.synthetic1', displayName: 'Metro+ Champions 2 FULL HD' },
            { id: 'MetroPlus.guide.synthetic9', displayName: 'Metro+ Champions League 10' },
            { id: 'MetroPlus.guide.synthetic9', displayName: 'Metro+Champion10' },
        ] });

        await expect(service.findChannelIdsByName([
            'Metro+ Champions 2 HD',
            'Metro+Champion10',
        ])).resolves.toEqual({
            'metro champions 2': 'guide.synthetic1',
            'metro champion10': 'MetroPlus.guide.synthetic9',
        });
        expect(bridge.getCurrentProgramsBatch).not.toHaveBeenCalled();
    });

    it('uses schedule availability for ambiguous full-guide name recovery', async () => {
        const service = makeService();
        bridge.getEpgChannels.mockResolvedValue({
            channels: [
                { id: 'archive.empty', displayName: 'Sample Event Channel' },
                { id: 'archive.future', displayName: 'Sample Event Channel' },
            ],
        });
        bridge.getChannelPrograms.mockImplementation(async (id: string) =>
            id === 'archive.future'
                ? [{
                      channel: id,
                      start: '2099-01-02T08:00:00Z',
                      stop: '2099-01-02T09:00:00Z',
                      title: 'Future Programme',
                      desc: null,
                      category: null,
                  }]
                : []
        );

        await expect(service.findChannelIdsByName(['Sample Event Channel'], {
            scheduleWindow: true,
            archiveDays: 2,
        })).resolves.toEqual({ 'sample event channel': 'archive.future' });
        expect(bridge.getCurrentProgramsBatch).not.toHaveBeenCalled();
    });

    it.each([false, true])(
        'resolves identical aliases across IDs deterministically (reverse order: %s)',
        async (reverse) => {
            const service = makeService();
            const candidates = [
                { id: 'guide.synthetic.z', displayName: 'Shared Alternate Name' },
                { id: 'guide.synthetic.a', displayName: 'Shared Alternate Name' },
            ];
            bridge.getEpgChannels.mockResolvedValue({
                channels: reverse ? candidates.reverse() : candidates,
            });
            bridge.getCurrentProgramsBatch.mockResolvedValue({
                'guide.synthetic.z': {
                    channel: 'guide.synthetic.z', start: '2026-05-07T08:00:00Z',
                    stop: '2026-05-07T09:00:00Z', title: 'Programme Z', desc: null, category: null,
                },
                'guide.synthetic.a': {
                    channel: 'guide.synthetic.a', start: '2026-05-07T08:00:00Z',
                    stop: '2026-05-07T09:00:00Z', title: 'Programme A', desc: null, category: null,
                },
            });

            await expect(
                service.findChannelIdsByName(['Shared Alternate Name'])
            ).resolves.toEqual({ 'shared alternate name': 'guide.synthetic.a' });
            expect(bridge.getCurrentProgramsBatch).toHaveBeenCalledTimes(1);
        }
    );

    it('matches attached separators and terminal quality suffixes flexibly', async () => {
        const service = makeService();
        bridge.getEpgChannels.mockResolvedValue({ channels: [
            { id: 'field.unique', displayName: 'FieldSport 2' },
            { id: 'orbit.basket', displayName: 'Orbit Baloncesto 2' },
            { id: 'orbit.motogp', displayName: 'Orbit MotoGP' },
            { id: 'metro.plus', displayName: 'Metro Plus+' },
        ] });

        await expect(service.findChannelIdsByName([
            'OrbitBaloncesto2',
            'Orbit MOTO GP FULL HD',
            'Metro Plus+ FULL HD',
            'FIELDSPORT2HD',
        ])).resolves.toEqual({
            'orbitbaloncesto2': 'orbit.basket',
            'orbit moto gp full': 'orbit.motogp',
            'metro plus full': 'metro.plus',
            'fieldsport2hd': 'field.unique',
        });
        expect(bridge.getEpgChannels).toHaveBeenCalledTimes(1);
    });

    it('matches compact abbreviated channel names to the same numbered XMLTV channel', async () => {
        const service = makeService();
        const xmltv = Array.from({ length: 12 }, (_, index) => {
            const number = index + 2;
            const id = number <= 5 ? `guide.synthetic${number - 1}` : `MetroPlus.guide.synthetic${number - 1}`;
            return {
                id,
                displayName: `Metro+ Champions League ${number}`,
            };
        });
        bridge.getEpgChannels.mockResolvedValue({ channels: xmltv });
        bridge.getCurrentProgramsBatch.mockResolvedValue(
            Object.fromEntries(
                xmltv.map(({ id }) => [
                    id,
                    {
                        channel: id,
                        start: '2026-05-07T08:00:00Z',
                        stop: '2026-05-07T09:00:00Z',
                        title: 'Programme',
                        desc: null,
                        category: null,
                    },
                ])
            )
        );

        const suffixes = ['HD', 'HD+', 'FULL HD', '4K', 'SD'];
        const requests = [
            ...Array.from({ length: 12 }, (_, index) => {
                const number = index + 2;
                return `Metro+ Champions ${number} ${suffixes[index % suffixes.length]}`;
            }),
            ...Array.from({ length: 12 }, (_, index) => `Metro+Champion${index + 2}`),
        ];
        const expected = Object.fromEntries(
            requests.map((request, index) => {
                const number = (index % 12) + 2;
                const id = number <= 5 ? `guide.synthetic${number - 1}` : `MetroPlus.guide.synthetic${number - 1}`;
                return [normalizeEpgName(request), id];
            })
        );

        await expect(service.findChannelIdsByName(requests)).resolves.toEqual(expected);
        expect(bridge.getEpgChannels).toHaveBeenCalledTimes(1);
        expect(bridge.getCurrentProgramsBatch).toHaveBeenCalledTimes(1);
    });

    it('rejects fuzzy matches with a different channel number or weak similarity', async () => {
        const service = makeService();
        bridge.getEpgChannels.mockResolvedValue({ channels: [
            { id: 'guide.two', displayName: 'Metro+ Champions League 2' },
            { id: 'guide.abacus', displayName: 'Abacus Network' },
        ] });
        bridge.getCurrentProgramsBatch.mockResolvedValue({
            'guide.two': {
                channel: 'guide.two', start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Programme', desc: null, category: null,
            },
            'guide.abacus': {
                channel: 'guide.abacus', start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Programme', desc: null, category: null,
            },
        });

        await expect(service.findChannelIdsByName([
            'Metro+ Champions 3 HD', 'RST',
        ])).resolves.toEqual({
            'metro champions 3': null,
            rst: null,
        });
        expect(bridge.getCurrentProgramsBatch).not.toHaveBeenCalled();
    });

    it('rejects close fuzzy candidates without a clear winner', async () => {
        const service = makeService();
        bridge.getEpgChannels.mockResolvedValue({ channels: [
            { id: 'guide.a', displayName: 'Champions League Central' },
            { id: 'guide.b', displayName: 'Champions League Channel' },
        ] });
        bridge.getCurrentProgramsBatch.mockResolvedValue({
            'guide.a': {
                channel: 'guide.a', start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Programme', desc: null, category: null,
            },
            'guide.b': {
                channel: 'guide.b', start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Programme', desc: null, category: null,
            },
        });

        await expect(service.findChannelIdsByName(['Champions League'])).resolves.toEqual({
            'champions league': null,
        });
    });

    it('ranks multiple flexible matches by the original name and requires current programmes', async () => {
        const service = makeService();
        bridge.getEpgChannels.mockResolvedValue({ channels: [
            { id: 'field.one', displayName: 'FieldSport 2' },
            { id: 'field.two', displayName: 'FieldSport 2 HD' },
            { id: 'league.one', displayName: 'Metro+ Sample League TV' },
            { id: 'league.two', displayName: 'Metro+ Sample League TV HD' },
            { id: 'orbit.two', displayName: 'Orbit 2' },
        ] });
        bridge.getCurrentProgramsBatch.mockResolvedValue({
            'field.one': null,
            'field.two': {
                channel: 'field.two', start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Sports', desc: null, category: null,
            },
            'league.one': {
                channel: 'league.one', start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Football', desc: null, category: null,
            },
            'league.two': {
                channel: 'league.two', start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Football HD', desc: null, category: null,
            },
        });

        await expect(service.findChannelIdsByName([
            'FIELDSPORT2HD',
            'Metro+ SampleLeagueTVHD+',
            'Orbit1HD',
        ])).resolves.toEqual({
            'fieldsport2hd': 'field.two',
            [normalizeEpgName('Metro+ SampleLeagueTVHD+')]: 'league.two',
            'orbit1hd': null,
        });
        expect(bridge.getEpgChannels).toHaveBeenCalledTimes(1);
        expect(bridge.getCurrentProgramsBatch).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['SPORT HD PLUS', 'SPORT PLUS'],
        ['SPORT PLUS', 'SPORT HD PLUS'],
    ])('breaks equal-score candidates deterministically regardless of input order (%s first)', async (...names) => {
        const service = makeService();
        bridge.getEpgChannels.mockResolvedValue({ channels: [
            { id: 'sport.hd', displayName: 'SPORTHDPLUS' },
            { id: 'sport.base', displayName: 'SPORTPLUS' },
        ] });
        bridge.getCurrentProgramsBatch.mockResolvedValue({
            'sport.hd': {
                channel: 'sport.hd', start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Sports HD', desc: null, category: null,
            },
            'sport.base': {
                channel: 'sport.base', start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Sports', desc: null, category: null,
            },
        });

        await expect(service.findChannelIdsByName(names)).resolves.toEqual({
            'sport plus': 'sport.base',
        });
        expect(bridge.getEpgChannels).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['xml.z', 'xml.a'],
        ['xml.a', 'xml.z'],
    ])('does not depend on SQLite row order for tied names (%s first)', async (firstId, secondId) => {
        const service = makeService();
        bridge.getEpgChannels.mockResolvedValue({ channels: [
            { id: firstId, displayName: 'Same Channel' },
            { id: secondId, displayName: 'Same-Channel' },
        ] });
        bridge.getCurrentProgramsBatch.mockResolvedValue({
            [firstId]: {
                channel: firstId, start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Show', desc: null, category: null,
            },
            [secondId]: {
                channel: secondId, start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Show', desc: null, category: null,
            },
        });

        await expect(service.findChannelIdsByName(['Same Channel'])).resolves.toEqual({
            'same channel': 'xml.a',
        });
    });

    it.each([
        ['xml.z', 'xml.a'],
        ['xml.a', 'xml.z'],
    ])('selects the closest programmed Metro+ League candidate with stable ties (%s first)', async (firstId, secondId) => {
        const service = makeService();
        bridge.getEpgChannels.mockResolvedValue({ channels: [
            { id: firstId, displayName: 'Metro+ Sample League TV' },
            { id: 'sampleleague.hd', displayName: 'Metro+ Sample League TV UHD' },
            { id: secondId, displayName: 'Metro+ Sample League TV' },
        ] });
        bridge.getCurrentProgramsBatch.mockResolvedValue({
            [firstId]: {
                channel: firstId, start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Football', desc: null, category: null,
            },
            'sampleleague.hd': {
                channel: 'sampleleague.hd', start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Football UHD', desc: null, category: null,
            },
            [secondId]: {
                channel: secondId, start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Football', desc: null, category: null,
            },
        });

        await expect(service.findChannelIdsByName(['Metro+ SampleLeagueTVHD+'])).resolves.toEqual({
            [normalizeEpgName('Metro+ SampleLeagueTVHD+')]: 'sampleleague.hd',
        });

        const serviceWithNoProgramForClosest = makeService();
        bridge.getEpgChannels.mockResolvedValue({ channels: [
            { id: 'sampleleague.base', displayName: 'Metro+ Sample League TV' },
            { id: 'sampleleague.hd', displayName: 'Metro+ Sample League TV UHD' },
            { id: 'metro.league', displayName: 'Metro+ Sample League TV' },
        ] });
        bridge.getCurrentProgramsBatch.mockResolvedValue({
            'sampleleague.base': {
                channel: 'sampleleague.base', start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Football', desc: null, category: null,
            },
            'sampleleague.hd': null,
            'metro.league': {
                channel: 'metro.league', start: '2026-05-07T08:00:00Z',
                stop: '2026-05-07T09:00:00Z', title: 'Football', desc: null, category: null,
            },
        });
        await expect(serviceWithNoProgramForClosest.findChannelIdsByName([
            'Metro+ SampleLeagueTVHD+',
        ])).resolves.toEqual({
            [normalizeEpgName('Metro+ SampleLeagueTVHD+')]: 'metro.league',
        });
    });

    it.each([
        ['FIELDSPORT2HD', 'FIELDSPORT2HD+'],
        ['FIELDSPORT2HD+', 'FIELDSPORT2HD'],
    ])('keeps the FIELDSPORT2HD collision order-independent (%s first)', async (...names) => {
        const service = makeService();
        bridge.getEpgChannels.mockResolvedValue({ channels: [
            { id: 'field.unique', displayName: 'FieldSport 2' },
        ] });

        await expect(service.findChannelIdsByName(names)).resolves.toEqual({
            'fieldsport2hd': 'field.unique',
        });
    });

    it('shares the pending name-index read and caches the normalized index for a source revision', async () => {
        const service = makeService();
        let finish!: (value: { channels: Array<{ id: string; displayName: string }> }) => void;
        bridge.getEpgChannels.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));

        const first = service.findChannelIdsByName(['Channel One']);
        const second = service.findChannelIdsByName(['Channel Two']);
        expect(bridge.getEpgChannels).toHaveBeenCalledTimes(1);

        finish({ channels: [
            { id: 'guide.one', displayName: 'Channel One HD' },
            { id: 'guide.two', displayName: 'Channel Two' },
        ] });
        await expect(Promise.all([first, second])).resolves.toEqual([
            { 'channel one': 'guide.one' },
            { 'channel two': 'guide.two' },
        ]);
        await expect(service.findChannelIdsByName(['Channel One FHD'])).resolves.toEqual({
            'channel one': 'guide.one',
        });
        expect(bridge.getEpgChannels).toHaveBeenCalledTimes(1);
    });

    it('invalidates after a completed import and discards a pending pre-import index', async () => {
        const service = makeService();
        let finish!: (value: { channels: Array<{ id: string; displayName: string }> }) => void;
        bridge.getEpgChannels.mockImplementationOnce(
            () => new Promise((resolve) => { finish = resolve; })
        );
        const staleRead = service.findChannelIdsByName(['Channel One']);
        reportProgress?.({ status: 'complete' });
        bridge.getEpgChannels.mockResolvedValueOnce({
            channels: [{ id: 'fresh.guide', displayName: 'Channel One' }],
        });
        finish({ channels: [{ id: 'old.guide', displayName: 'Channel One' }] });

        await expect(staleRead).resolves.toEqual({});
        await expect(service.findChannelIdsByName(['Channel One'])).resolves.toEqual({
            'channel one': 'fresh.guide',
        });
        expect(bridge.getEpgChannels).toHaveBeenCalledTimes(2);
    });

    it('reloads the name index after the EPG source revision changes', async () => {
        const service = makeService();
        bridge.getEpgChannels
            .mockResolvedValueOnce({ channels: [{ id: 'old.guide', displayName: 'Channel One' }] })
            .mockResolvedValueOnce({ channels: [{ id: 'new.guide', displayName: 'Channel One' }] });

        await expect(service.findChannelIdsByName(['Channel One'])).resolves.toEqual({
            'channel one': 'old.guide',
        });
        sourceRevision.update((revision) => revision + 1);
        await expect(service.findChannelIdsByName(['Channel One'])).resolves.toEqual({
            'channel one': 'new.guide',
        });
        expect(bridge.getEpgChannels).toHaveBeenCalledTimes(2);
    });
});
