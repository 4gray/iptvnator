import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideMockStore } from '@ngrx/store/testing';
import { TranslateModule } from '@ngx-translate/core';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { UnifiedRecentDataService } from '@iptvnator/portal/shared/data-access';
import { SettingsStore } from '@iptvnator/services';
import { CatalogTitleMatchService } from '@iptvnator/services/catalog-title-match';
import { SportsGuideService } from '@iptvnator/services/sports';
import {
    ExploreAiringsService,
    ExploreGraphService,
} from '@iptvnator/shared/tmdb-runtime';
import {
    EXPLORE_LAB,
    findLabDefinition,
    LAB_DEFINITIONS,
    SPORTS_LAB,
    type LabDefinition,
} from '@iptvnator/shared/interfaces';
import {
    countMissingLabRequirements,
    injectLabRequirements,
    LAB_REQUIREMENT_CHECKS,
} from '@iptvnator/workspace/shell/util';
import { LabRequirementsComponent } from './lab-requirements.component';

interface Scenario {
    tmdb?: boolean;
    matcher?: boolean;
    airings?: boolean;
    epgUrl?: string[];
    playlists?: {
        serverUrl?: string;
        macAddress?: string;
        epgUrls?: string[];
    }[];
    sports?: boolean;
    epgEnabled?: boolean;
    recents?: { contentType: string }[];
}

// Synthetic sources only.
function setup(scenario: Scenario = {}, lab: LabDefinition = EXPLORE_LAB) {
    const tmdb = signal(scenario.tmdb ?? false);
    TestBed.configureTestingModule({
        imports: [LabRequirementsComponent, TranslateModule.forRoot()],
        providers: [
            provideRouter([]),
            provideMockStore({
                selectors: [
                    {
                        selector: selectAllPlaylistsMeta,
                        value: scenario.playlists ?? [],
                    },
                ],
            }),
            {
                provide: ExploreGraphService,
                useValue: {
                    get tmdbEnabled() {
                        return tmdb();
                    },
                },
            },
            {
                provide: CatalogTitleMatchService,
                useValue: { isAvailable: scenario.matcher ?? false },
            },
            {
                provide: ExploreAiringsService,
                useValue: { isAvailable: scenario.airings ?? false },
            },
            {
                provide: SettingsStore,
                useValue: { epgUrl: signal(scenario.epgUrl ?? []) },
            },
            {
                provide: SportsGuideService,
                useValue: {
                    isAvailable: scenario.sports ?? false,
                    epgEnabled: signal(scenario.epgEnabled ?? true),
                },
            },
            {
                provide: UnifiedRecentDataService,
                useValue: {
                    getRecentItems: vi
                        .fn()
                        .mockResolvedValue(scenario.recents ?? []),
                },
            },
        ],
    });
    const states = TestBed.runInInjectionContext(() =>
        injectLabRequirements(lab)
    );
    const status = () =>
        Object.fromEntries(
            states().map((item) => [item.definition.check, item.status])
        );
    return { states, status, tmdb };
}

describe('lab requirements', () => {
    it('has a live check for every requirement of every lab', () => {
        for (const lab of LAB_DEFINITIONS)
            for (const requirement of lab.requirements)
                expect(LAB_REQUIREMENT_CHECKS[requirement.check]).toBeDefined();
    });

    it('reads everything as missing on a bare desktop setup', async () => {
        const { status, states } = setup({ airings: true, matcher: true });
        await Promise.resolve();
        expect(status()).toEqual({
            tmdb: 'missing',
            network: 'ok',
            library: 'missing',
            epg: 'missing',
            history: 'missing',
        });
        expect(countMissingLabRequirements(states())).toBe(4);
    });

    it('follows the settings and sources as they are set up', async () => {
        const { status, tmdb } = setup({
            tmdb: true,
            matcher: true,
            airings: true,
            epgUrl: ['https://epg.example.test/guide.xml'],
            playlists: [{ serverUrl: 'https://portal.example.test' }],
            recents: [{ contentType: 'live' }, { contentType: 'movie' }],
        });
        await Promise.resolve();
        await Promise.resolve();
        expect(new Set(Object.values(status()))).toEqual(new Set(['ok']));
        tmdb.set(false);
        expect(status()['tmdb']).toBe('missing');
    });

    it('tells a reduced match and a desktop-only feature apart', () => {
        // The PWA: no catalog matcher, no programme store.
        expect(
            setup({
                playlists: [{ serverUrl: 'https://portal.example.test' }],
            }).status()
        ).toMatchObject({ library: 'partial', epg: 'unavailable' });
        TestBed.resetTestingModule();
        expect(
            setup({
                matcher: true,
                playlists: [{ macAddress: '00:1A:79:00:00:01' }],
            }).status()['library']
        ).toBe('partial');
        TestBed.resetTestingModule();
        // An M3U playlist alone has nothing to match.
        expect(
            setup({ matcher: true, playlists: [{}] }).status()['library']
        ).toBe('missing');
    });

    it('reads an unregistered check as missing', () => {
        setup();
        const lab = {
            ...EXPLORE_LAB,
            requirements: [
                {
                    check: 'nope',
                    level: 'required',
                    labelKey: 'A',
                    hintKey: 'B',
                },
            ],
        } as LabDefinition;
        const states = TestBed.runInInjectionContext(() =>
            injectLabRequirements(lab)
        );
        expect(states()[0].status).toBe('missing');
    });
});

describe('LabRequirementsComponent', () => {
    it('lists each requirement with its status and a link where one helps', async () => {
        setup({ tmdb: true, airings: false });
        const fixture = TestBed.createComponent(LabRequirementsComponent);
        fixture.componentRef.setInput('lab', EXPLORE_LAB);
        fixture.detectChanges();
        await fixture.whenStable();
        const host = fixture.nativeElement as HTMLElement;
        const row = (check: string) =>
            host.querySelector(`[data-test-id="lab-req-explore-${check}"]`);

        expect(host.querySelectorAll('.lab-req')).toHaveLength(
            EXPLORE_LAB.requirements.length
        );
        expect(row('tmdb')?.getAttribute('data-status')).toBe('ok');
        expect(row('tmdb')?.querySelector('a')).toBeNull();
        expect(row('library')?.getAttribute('data-status')).toBe('missing');
        expect(row('library')?.querySelector('a')?.getAttribute('href')).toBe(
            '/workspace/sources'
        );
        // Nothing to set up for a feature this runtime lacks.
        expect(row('epg')?.getAttribute('data-status')).toBe('unavailable');
        expect(row('epg')?.querySelector('a')).toBeNull();
        expect(fixture.componentInstance.ready()).toBe(2);
    });

    it('reads the Sports lab as desktop only in the browser', () => {
        expect(setup({}, SPORTS_LAB).status()).toEqual({
            'sports-runtime': 'unavailable',
            'sports-guide': 'unavailable',
            'sports-channels': 'missing',
        });
    });

    it('asks the Stalker catalog copy for the desktop app and a Stalker source', () => {
        const lab = findLabDefinition('stalkerCatalog') as LabDefinition;
        expect(setup({}, lab).status()).toEqual({
            'stalker-catalog-runtime': 'unavailable',
            'stalker-source': 'missing',
        });
        TestBed.resetTestingModule();
        (window as unknown as { electron: unknown }).electron = {
            dbSaveStalkerCatalogPage: vi.fn(),
        };
        try {
            expect(
                setup(
                    { playlists: [{ macAddress: '00:1A:79:00:00:01' }] },
                    lab
                ).status()
            ).toEqual({
                'stalker-catalog-runtime': 'ok',
                'stalker-source': 'ok',
            });
        } finally {
            delete (window as unknown as { electron?: unknown }).electron;
        }
    });

    it('asks Sports for a guide by URL and a saved channel list', () => {
        const portal = { macAddress: '00:1A:79:00:00:01' };
        expect(
            setup({ sports: true, playlists: [portal] }, SPORTS_LAB).status()
        ).toEqual({
            'sports-runtime': 'ok',
            'sports-guide': 'missing',
            'sports-channels': 'partial',
        });
        TestBed.resetTestingModule();
        const guide = 'https://epg.example.test/guide.xml';
        expect(
            setup(
                { sports: true, playlists: [{ epgUrls: [guide] }] },
                SPORTS_LAB
            ).status()
        ).toEqual({
            'sports-runtime': 'ok',
            'sports-guide': 'ok',
            'sports-channels': 'ok',
        });
        TestBed.resetTestingModule();
        // A local file path is not a guide Sports can read, and a guide
        // that is switched off is not read at all.
        expect(
            setup(
                { sports: true, epgUrl: ['/tmp/guide.xml'] },
                SPORTS_LAB
            ).status()['sports-guide']
        ).toBe('missing');
        TestBed.resetTestingModule();
        expect(
            setup(
                { sports: true, epgUrl: [guide], epgEnabled: false },
                SPORTS_LAB
            ).status()['sports-guide']
        ).toBe('missing');
    });
});
