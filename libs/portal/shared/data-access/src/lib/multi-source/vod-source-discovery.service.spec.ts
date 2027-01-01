import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ParentalLockService, SettingsStore } from '@iptvnator/services';
import { VodSourceDiscoveryService } from './vod-source-discovery.service';

const withholdsEverything = signal(false);
const lockActive = signal(false);
const stalkerLab = signal(false);

function createService(): VodSourceDiscoveryService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
        providers: [
            {
                provide: ParentalLockService,
                useValue: {
                    withholdsEverything,
                    active: lockActive,
                    lockedStalkerIds: (playlistId: string) =>
                        playlistId === 'locked' ? ['18'] : [],
                    isStalkerCategoryLocked: (
                        playlistId: string,
                        _type: string,
                        categoryId: string
                    ) => playlistId === 'locked' && categoryId === '18',
                },
            },
            {
                provide: SettingsStore,
                useValue: { stalkerCatalogLab: stalkerLab },
            },
        ],
    });
    return TestBed.inject(VodSourceDiscoveryService);
}

/**
 * Discovery talks to a foreign playlist, and Xtream carries the account in the
 * URL — so anything it fails on has to go through the redacting logger before
 * it reaches the console.
 */
describe('VodSourceDiscoveryService — failure logging', () => {
    const CREDENTIAL_URL =
        'http://portal.example.com:8080/player_api.php' +
        '?username=alice&password=hunter2&action=get_vod_info';

    let warnSpy: jest.SpyInstance;
    let service: VodSourceDiscoveryService;

    beforeEach(() => {
        warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {
            /* captured */
        });
        service = createService();
    });

    afterEach(() => {
        warnSpy.mockRestore();
        delete (window as { electron?: unknown }).electron;
    });

    it('never lets a portal error carry credentials to the console', async () => {
        (window as { electron?: unknown }).electron = {
            dbFindTitleSources: jest
                .fn()
                .mockRejectedValue(
                    new Error(`Request to ${CREDENTIAL_URL} failed`)
                ),
        };

        await expect(
            service.discover({
                title: 'Dune',
            })
        ).resolves.toEqual({ sources: [], matchKind: 'title-year' });

        expect(warnSpy).toHaveBeenCalled();
        const logged = loggedText();
        expect(logged).not.toContain('hunter2');
        expect(logged).not.toContain('alice');
        // Still useful: the failure is reported, only the account is not.
        expect(logged).toContain('VOD source discovery failed');
    });

    /**
     * What a console would actually show.
     *
     * `JSON.stringify` on an Error yields `{}` — its message and stack are
     * non-enumerable — so stringifying the call list would hide a raw error's
     * credentials and quietly pass whatever this asserts.
     */
    function loggedText(): string {
        return warnSpy.mock.calls
            .flat()
            .map((arg) => {
                if (arg instanceof Error) {
                    return `${arg.message}\n${arg.stack ?? ''}`;
                }
                return typeof arg === 'string' ? arg : JSON.stringify(arg);
            })
            .join('\n');
    }
});

describe('VodSourceDiscoveryService — candidate mapping', () => {
    afterEach(() => {
        delete (window as { electron?: unknown }).electron;
    });

    it('also finds the versions listed under the catalog name', async () => {
        const own = (id: number) => ({
            ...row(id, undefined),
            playlistId: 'here',
        });
        const find = jest.fn(async ({ title }: { title: string }) =>
            title === 'Dune'
                ? [own(1)]
                : [
                      own(1),
                      own(2),
                      { ...row(3, undefined), playlistId: 'elsewhere' },
                  ]
        );
        (window as { electron?: unknown }).electron = {
            dbFindTitleSources: find,
        };
        const service = createService();
        const playlistId = 'here';
        const discover = (title: string) =>
            service.discover({
                title: 'Dune',
                year: 2021,
                catalog: { playlistId, title },
            });

        const { sources } = await discover('Der Wüstenplanet (2021)');
        expect(sources.map((source) => source.contentId)).toEqual([101, 102]);

        // The same name needs no second search.
        find.mockClear();
        await discover('Dune (2021) 4K');
        expect(find).toHaveBeenCalledTimes(1);
    });

    it('derives the category language, leaving conflicts and noise empty', async () => {
        (window as { electron?: unknown }).electron = {
            dbFindTitleSources: jest
                .fn()
                .mockResolvedValue([
                    row(1, ['EN | Netflix', 'EN | Action']),
                    row(2, ['EN | Netflix', 'DE | Cinema']),
                    row(3, ['TOP | 250']),
                    row(4, undefined),
                ]),
        };
        const service = createService();

        const result = await service.discover({
            title: 'Dune',
        });

        expect(result.sources.map((source) => source.categoryLanguage)).toEqual(
            ['EN', null, null, null]
        );
    });

    function row(id: number, categoryNames: string[] | undefined) {
        return {
            playlistId: `playlist-${id}`,
            playlistName: `Portal ${id}`,
            categoryId: id,
            xtreamId: 100 + id,
            title: 'Dune',
            posterUrl: null,
            matchConfidence: 'exact' as const,
            year: null,
            categoryNames,
        };
    }
});

describe('VodSourceDiscoveryService — parental lock', () => {
    afterEach(() => {
        withholdsEverything.set(false);
        delete (window as { electron?: unknown }).electron;
    });

    it('asks the worker nothing while the lock withholds everything', async () => {
        const dbFindTitleSources = jest.fn().mockResolvedValue([]);
        (window as { electron?: unknown }).electron = { dbFindTitleSources };
        withholdsEverything.set(true);

        const result = await createService().discover({
            title: 'Dune',
        });

        expect(result.sources).toEqual([]);
        expect(dbFindTitleSources).not.toHaveBeenCalled();
    });
});

describe('VodSourceDiscoveryService — Stalker copies', () => {
    const stalkerRow = (
        playlistId: string,
        id: number,
        categoryId: string | null
    ) => ({
        playlistId,
        playlistName: `Portal ${playlistId}`,
        categoryId: 0,
        xtreamId: id,
        title: 'Dune 4K',
        posterUrl: null,
        matchConfidence: 'exact' as const,
        year: 2021,
        stalker: { providerId: String(id), categoryId, item: { id } },
    });
    const find = jest.fn();

    beforeEach(() => {
        find.mockReset().mockResolvedValue([
            stalkerRow('open', 7, '3'),
            stalkerRow('locked', 8, '18'),
            stalkerRow('locked', 9, '4'),
            stalkerRow('locked', 10, null),
        ]);
        (window as { electron?: unknown }).electron = {
            dbFindTitleSources: find,
        };
    });

    afterEach(() => {
        stalkerLab.set(false);
        lockActive.set(false);
        delete (window as { electron?: unknown }).electron;
    });

    it('asks for them only while the lab that stores them is on', async () => {
        const service = createService();
        await service.discover({ title: 'Dune' });
        stalkerLab.set(true);
        await service.discover({ title: 'Dune' });

        expect(find.mock.calls.map(([request]) => request.stalker)).toEqual([
            undefined,
            true,
        ]);
    });

    it('marks them as Stalker and keeps the row their stream needs', async () => {
        stalkerLab.set(true);
        const { sources } = await createService().discover({ title: 'Dune' });

        expect(sources[0]).toMatchObject({
            id: 'open:stalker:7',
            portalType: 'stalker',
            contentId: 7,
            quality: { value: '2160p', provenance: 'parsed' },
            stalker: { providerId: '7', categoryId: '3', item: { id: 7 } },
        });
        expect(sources).toHaveLength(4);
    });

    it('also searches by the name the portal gives the movie being viewed', async () => {
        stalkerLab.set(true);
        const own = { ...stalkerRow('open', 7, '3'), title: 'Дюна' };
        const other = { ...stalkerRow('other', 12, '5'), title: 'Дюна HD' };
        find.mockImplementation(async ({ title }) =>
            title === 'Dune' ? [own] : [own, other]
        );
        const service = createService();
        const request = { title: 'Dune', year: 2021 };
        const { sources } = await service.discover({
            ...request,
            catalog: { title: 'Дюна' },
        });

        expect(find).toHaveBeenLastCalledWith({
            title: 'Дюна',
            year: 2021,
            stalker: true,
        });
        expect(sources.map((source) => source.contentId)).toEqual([7, 12]);

        // Also with the lab off, where the portal has no saved catalog.
        stalkerLab.set(false);
        await service.discover({ ...request, catalog: { title: 'Дюна' } });
        expect(find).toHaveBeenLastCalledWith({ title: 'Дюна', year: 2021 });

        // Any other page has no name of its own to add.
        find.mockClear();
        await service.discover(request);
        expect(find).toHaveBeenCalledTimes(1);
    });

    it('leaves out what the parental lock withholds or may withhold', async () => {
        stalkerLab.set(true);
        lockActive.set(true);
        const { sources } = await createService().discover({ title: 'Dune' });

        expect(sources.map((source) => source.contentId)).toEqual([7, 9]);
    });
});
