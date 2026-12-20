import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type {
    ElectronBridgeSportsGuideRequest,
    SportsGuideResponse,
} from '@iptvnator/shared/interfaces';
import { EpgPreferencesService } from '../epg-preferences.service';
import { ParentalLockService } from '../parental-lock';
import { SettingsStore } from '../settings-store.service';
import { sportsDayWindow, toDisplaySportsGuide } from './sports-guide-time';
import { readSportsFollows, SportsGuideService } from './sports-guide.service';

// Synthetic guide data only.
const HOUR = 3_600_000;

function answer(): SportsGuideResponse {
    return {
        rows: 10,
        guideSources: 1,
        guideChannels: 2,
        selection: 'confirmed',
        confirmedCount: 1,
        allCount: 1,
        playlists: [],
        stalkerPlaylists: 0,
        totals: { live: 1, replay: 0, unknown: 0, unmatched: 0 },
        truncated: false,
        matches: [
            {
                id: 'a',
                title: 'North City - South Town',
                sport: 'soccer',
                watch: 'live',
                state: 'live',
                startMs: 10 * HOUR,
                evidence: {
                    state: 'live',
                    reason: 'earlierLive',
                    atMs: 8 * HOUR,
                },
                dispute: {
                    atMs: 10 * HOUR,
                    startMs: 8 * HOUR,
                    stopMs: 10 * HOUR,
                    channels: ['Arena Two'],
                },
                showings: [
                    {
                        startMs: 10 * HOUR,
                        stopMs: 12 * HOUR,
                        state: 'live',
                        shows: [
                            {
                                channel: 'Sample Sport 1',
                                source: 1,
                                startMs: 10 * HOUR,
                                stopMs: 12 * HOUR,
                                title: 'Football. North City - South Town',
                                evidence: { state: 'live', reason: 'title' },
                                options: [],
                            },
                        ],
                    },
                ],
                channels: 1,
                sources: 1,
            },
        ],
    };
}

describe('sports guide time', () => {
    it('moves every instant of an answer by the offset, once', () => {
        const guide = answer();
        expect(toDisplaySportsGuide(guide, 0)).toBe(guide);
        const [match] = toDisplaySportsGuide(guide, HOUR).matches;
        expect(match.startMs).toBe(11 * HOUR);
        expect(match.evidence?.atMs).toBe(9 * HOUR);
        expect(match.dispute).toMatchObject({
            atMs: 11 * HOUR,
            startMs: 9 * HOUR,
            stopMs: 11 * HOUR,
        });
        expect(match.showings[0]).toMatchObject({
            startMs: 11 * HOUR,
            stopMs: 13 * HOUR,
        });
        const [show] = match.showings[0].shows;
        expect([show.startMs, show.stopMs]).toEqual([11 * HOUR, 13 * HOUR]);
        // Evidence without an instant is passed through.
        expect(show.evidence).toBe(
            guide.matches[0].showings[0].shows[0].evidence
        );
        expect(guide.matches[0].startMs).toBe(10 * HOUR);
    });

    it('cuts days at local midnight, also across a clock change', () => {
        const noon = new Date(2031, 2, 30, 12).getTime();
        const today = sportsDayWindow(noon, 0);
        expect(new Date(today.fromMs).getHours()).toBe(0);
        expect(new Date(today.toMs).getDate()).toBe(31);
        // 30 March 2031 is a 23-hour day in Europe/Berlin.
        expect([23, 24]).toContain((today.toMs - today.fromMs) / HOUR);
        const yesterday = sportsDayWindow(noon, -1);
        expect(yesterday.toMs).toBe(today.fromMs);
        expect(sportsDayWindow(noon, 1).fromMs).toBe(today.toMs);
    });
});

describe('SportsGuideService', () => {
    interface Scenario {
        lab?: boolean;
        epg?: boolean;
        offsetMinutes?: number;
        lockActive?: boolean;
        withholds?: boolean;
        bridge?: boolean;
    }

    function setup(scenario: Scenario = {}) {
        const version = signal(0);
        const find = jest
            .fn<
                Promise<SportsGuideResponse | null>,
                [ElectronBridgeSportsGuideRequest]
            >()
            .mockResolvedValue(answer());
        (window as { electron?: unknown }).electron =
            scenario.bridge === false ? {} : { findSportsGuide: find };
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: {
                        labs: signal({ sports: scenario.lab ?? true }),
                        resolvedEpgOffsetMinutes: signal(
                            scenario.offsetMinutes ?? 0
                        ),
                    },
                },
                {
                    provide: EpgPreferencesService,
                    useValue: {
                        enabled: signal(scenario.epg ?? true),
                        ready: async () => scenario.epg ?? true,
                    },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        version,
                        active: () => scenario.lockActive ?? false,
                        withholdsEverything: () => scenario.withholds ?? false,
                        lockedGroupTitles: (id: string) =>
                            id === 'p1' ? ['Adults'] : [],
                    },
                },
            ],
        });
        return { service: TestBed.inject(SportsGuideService), find, version };
    }

    const query = { fromMs: 24 * HOUR, toMs: 48 * HOUR };

    afterEach(() => {
        delete (window as { electron?: unknown }).electron;
        localStorage.clear();
    });

    it('keeps follows on this device and drops what it cannot read', () => {
        const first = setup().service;
        expect(first.follows()).toEqual({ teams: [], leagues: [], pins: [] });
        first.setFollows({ teams: ['Q1'], leagues: ['L1'], pins: [] });
        expect(first.follows().teams).toEqual(['Q1']);

        TestBed.resetTestingModule();
        expect(setup().service.follows()).toEqual({
            teams: ['Q1'],
            leagues: ['L1'],
            pins: [],
        });

        const now = Date.parse('2031-04-10T12:00:00Z');
        expect(
            readSportsFollows(
                JSON.stringify({
                    teams: ['Q1', 7, ''],
                    leagues: 'L1',
                    pins: ['Q1/Q2@2031-04-09', 'Q1/Q3@2031-04-01', 'plain-id'],
                }),
                now
            )
        ).toEqual({
            teams: ['Q1'],
            leagues: [],
            pins: ['Q1/Q2@2031-04-09', 'plain-id'],
        });
        expect(readSportsFollows('not json').teams).toEqual([]);
    });

    it('asks for names in the app language', async () => {
        const { service, find } = setup();
        await service.load({ ...query, locale: 'ru' });
        expect(find.mock.calls[0][0].locale).toBe('ru');
    });

    it('reads nothing without the bridge, the lab or the guide', async () => {
        const web = setup({ bridge: false });
        expect(web.service.isAvailable).toBe(false);
        expect(await web.service.load(query)).toEqual({
            status: 'unavailable',
        });
        TestBed.resetTestingModule();
        const off = setup({ lab: false });
        expect(await off.service.load(query)).toEqual({ status: 'off' });
        expect(off.find).not.toHaveBeenCalled();
        TestBed.resetTestingModule();
        const noEpg = setup({ epg: false });
        expect(await noEpg.service.load(query)).toEqual({ status: 'off' });
        expect(noEpg.find).not.toHaveBeenCalled();
    });

    it('asks in the provider clock and answers in the corrected one', async () => {
        const { service, find } = setup({ offsetMinutes: 60 });
        const result = await service.load(
            { ...query, playlistId: '', selection: 'all', remainingOnly: true },
            30 * HOUR
        );
        expect(find).toHaveBeenCalledWith({
            fromMs: 23 * HOUR,
            toMs: 47 * HOUR,
            nowMs: 29 * HOUR,
            playlistId: undefined,
            selection: 'all',
            remainingOnly: true,
            refresh: undefined,
        });
        expect(result.status).toBe('ok');
        if (result.status === 'ok')
            expect(result.guide.matches[0].startMs).toBe(11 * HOUR);
    });

    it('names locked M3U groups, or withholds every channel list', async () => {
        const locked = setup({ lockActive: true });
        await locked.service.load({ ...query, m3uPlaylistIds: ['p1', 'p2'] });
        expect(locked.find.mock.calls[0][0]).toMatchObject({
            lockedM3uGroups: { p1: ['Adults'] },
        });
        expect(locked.find.mock.calls[0][0].withholdCatalog).toBeUndefined();
        TestBed.resetTestingModule();
        const closed = setup({ lockActive: true, withholds: true });
        await closed.service.load({ ...query, m3uPlaylistIds: ['p1'] });
        expect(closed.find.mock.calls[0][0]).toMatchObject({
            withholdCatalog: true,
        });
        expect(closed.find.mock.calls[0][0].lockedM3uGroups).toBeUndefined();
    });

    it('drops an answer that crossed a lock change and reports failures', async () => {
        const { service, find, version } = setup();
        find.mockImplementationOnce(async () => {
            version.set(1);
            return answer();
        });
        expect(await service.load(query)).toEqual({ status: 'stale' });
        find.mockResolvedValueOnce(null);
        expect(await service.load(query)).toEqual({ status: 'failed' });
        find.mockRejectedValueOnce(new Error('worker stopped'));
        expect(await service.load(query)).toEqual({ status: 'failed' });
    });
});
