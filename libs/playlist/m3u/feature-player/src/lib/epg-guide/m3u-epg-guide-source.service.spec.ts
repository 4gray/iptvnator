import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, Subject } from 'rxjs';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { ChannelActions, EpgActions } from '@iptvnator/m3u-state';
import { SettingsStore, RecordingsService } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    Channel,
    EpgProgram,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { M3uEpgGuideSourceService } from './m3u-epg-guide-source.service';

function makeChannel(
    id: string,
    overrides: Omit<Partial<Channel>, 'group'> & {
        tvgId?: string;
        group?: string;
    } = {}
): Channel {
    return {
        id,
        url: `https://example.com/${id}.m3u8`,
        name: overrides.name ?? `Channel ${id}`,
        group: { title: overrides.group ?? 'News' },
        tvg: {
            id: overrides.tvgId ?? '',
            name: '',
            url: '',
            logo: overrides.tvg?.logo ?? '',
            rec: '',
        },
        http: { referrer: '', 'user-agent': '', origin: '' },
        radio: overrides.radio ?? 'false',
        ...(overrides.catchup ? { catchup: overrides.catchup } : {}),
        ...(overrides.timeshift ? { timeshift: overrides.timeshift } : {}),
    } as Channel;
}

function program(channel: string): EpgProgram {
    return {
        start: '2026-09-06T16:00:00.000Z',
        stop: '2026-09-06T17:00:00.000Z',
        channel,
        title: `${channel} show`,
        desc: null,
        category: null,
    };
}

describe('M3uEpgGuideSourceService', () => {
    const channels = signal<Channel[]>([]);
    const favoriteKeys = signal<string[]>([]);
    const activeChannel = signal<Channel | null>(null);
    const activePlaybackUrl = signal<string | null>(null);
    const selectedGroup = signal<string | null>(null);
    const playlistId = signal<string | null>('playlist-1');
    const playlistMeta = signal<PlaylistMeta | null>({
        _id: 'playlist-1',
        title: 'Synthetic M3U',
        userAgent: 'PlaylistAgent/1.0',
    } as PlaylistMeta);
    const resolvedEpgOffsetMinutes = signal(0);
    const supportsDvr = signal(true);
    const scheduleDvrRecording = jest.fn();
    const stopRecording = jest.fn();
    const findScheduledRecordingId = jest.fn();
    const dispatch = jest.fn();
    const notifySuccess = jest.fn();
    const notifyInfo = jest.fn();
    const notifyError = jest.fn();
    const getProgramsForChannels = jest.fn();
    const getProgramCoverage = jest.fn();
    const searchPrograms = jest.fn();
    let service: M3uEpgGuideSourceService;
    let translateStub: { instant: (key: string) => string };
    let onLangChange: Subject<{ lang: string }>;

    beforeEach(() => {
        dispatch.mockReset();
        notifySuccess.mockReset();
        notifyInfo.mockReset();
        notifyError.mockReset();
        scheduleDvrRecording.mockReset().mockResolvedValue({ success: true, id: 12 });
        stopRecording.mockReset().mockResolvedValue({ success: true });
        findScheduledRecordingId.mockReset().mockReturnValue(undefined);
        supportsDvr.set(true);
        getProgramsForChannels.mockReset();
        getProgramCoverage.mockReset();
        searchPrograms.mockReset();
        onLangChange = new Subject<{ lang: string }>();
        translateStub = { instant: (key: string) => key };
        channels.set([
            makeChannel('a', { tvgId: 'a.tv', group: 'News' }),
            makeChannel('b', { name: 'Beta', group: 'Sports' }),
            makeChannel('c', { name: '   ', group: 'Sports' }),
        ]);
        favoriteKeys.set(['https://example.com/b.m3u8']);
        activeChannel.set(channels()[0]);
        selectedGroup.set(null);
        resolvedEpgOffsetMinutes.set(0);
        TestBed.configureTestingModule({
            providers: [
                M3uEpgGuideSourceService,
                { provide: Store, useValue: { dispatch } },
                {
                    provide: NotificationService,
                    useValue: {
                        success: notifySuccess,
                        info: notifyInfo,
                        error: notifyError,
                    },
                },
                {
                    provide: RecordingsService,
                    useValue: {
                        supportsDvr,
                        scheduleDvrRecording,
                        stopRecording,
                        findScheduledRecordingId,
                        activeRecordings: signal([]),
                        scheduledRecordings: signal([]),
                    },
                },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: {
                        getProgramsForChannels,
                        getProgramCoverage,
                        searchPrograms,
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        stripCountryPrefix: signal(false),
                        resolvedEpgOffsetMinutes,
                        getRecordingFolder: () => '/tmp/dvr',
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        get instant() {
                            return translateStub.instant;
                        },
                        onLangChange,
                        onDefaultLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                    },
                },
            ],
        });
        service = TestBed.inject(M3uEpgGuideSourceService);
        service.bind({
            channels,
            favoriteKeys,
            activeChannel,
            activePlaybackUrl,
            selectedGroup,
            playlistId,
            playlistMeta,
        });
    });

    it('offers all / groups / favorites scopes and lists channels in playlist order', () => {
        expect(service.scopes().map((scope) => scope.id)).toEqual([
            'all',
            'favorites',
            'group:News',
            'group:Sports',
        ]);
        expect(service.channels().map((channel) => channel.number)).toEqual([
            1, 2, 3,
        ]);
        service.setScope('group:Sports');
        // Row ids are scope-local: the position inside the scope, then the
        // channel id.
        expect(service.channels().map((channel) => channel.id)).toEqual([
            '0:b',
            '1:c',
        ]);
        expect(service.channels()[0].number).toBe(1);
        service.setScope('favorites');
        expect(service.channels().map((channel) => channel.id)).toEqual([
            '0:b',
        ]);
        // Legacy rows saved before URL keys are still matched by channel id.
        favoriteKeys.set(['c']);
        expect(service.channels().map((channel) => channel.id)).toEqual([
            '0:c',
        ]);
    });

    it('derives the EPG key from tvg-id, then name, and null for blank names', () => {
        const keys = service.channels().map((channel) => channel.epgKey);
        expect(keys).toEqual(['a.tv', 'Beta', null]);
    });

    it('loads programmes and coverage through the bridge keyed back by channel id', async () => {
        getProgramsForChannels.mockResolvedValue({
            'a.tv': [program('a.tv')],
            Beta: [],
        });
        getProgramCoverage.mockResolvedValue(['a.tv']);
        const window = { channels: service.channels(), fromMs: 1, toMs: 2 };

        const programs = await service.loadPrograms(window);
        expect(getProgramsForChannels).toHaveBeenCalledWith({
            channelIds: ['a.tv', 'Beta'],
            fromMs: 1,
            toMs: 2,
        });
        expect(programs.get('0:a')?.[0].title).toBe('a.tv show');
        expect(programs.get('1:b')).toEqual([]);
        expect(programs.has('2:c')).toBe(false);

        const covered = await service.loadCoverage(window);
        expect(covered).toEqual(new Set(['0:a']));
    });

    it('answers empty results when the bridge is unavailable', async () => {
        getProgramsForChannels.mockResolvedValue(null);
        getProgramCoverage.mockResolvedValue(null);
        const window = { channels: service.channels(), fromMs: 1, toMs: 2 };
        expect((await service.loadPrograms(window)).size).toBe(0);
        expect((await service.loadCoverage(window)).size).toBe(0);
    });

    it('marks the duplicate whose stream url matches the playing channel', () => {
        const first = makeChannel('dup');
        const second = {
            ...makeChannel('dup'),
            url: 'https://example.com/second.m3u8',
        };
        channels.set([first, second]);
        activeChannel.set(second);
        expect(service.activeChannelId()).toBe('1:dup');
        activeChannel.set({
            ...makeChannel('dup'),
            url: 'https://example.com/unknown.m3u8',
        });
        expect(service.activeChannelId()).toBe('0:dup');
    });

    it('marks the copy in the selected group when a stream is listed twice', () => {
        const news = makeChannel('dup', { group: 'News' });
        const sports = makeChannel('dup', { group: 'Sports' });
        channels.set([news, sports]);
        activeChannel.set({ ...sports });
        expect(service.activeChannelId()).toBe('1:dup');
        activeChannel.set({ ...news });
        expect(service.activeChannelId()).toBe('0:dup');
    });

    it('marks the copy whose playback headers match when everything else is equal', () => {
        const plain = makeChannel('dup');
        const withUa = {
            ...makeChannel('dup'),
            http: { referrer: '', 'user-agent': 'VLC/3', origin: '' },
        };
        channels.set([plain, withUa]);
        activeChannel.set({ ...withUa, epgParams: '' });
        expect(service.activeChannelId()).toBe('1:dup');
        activeChannel.set({ ...plain, epgParams: '' });
        expect(service.activeChannelId()).toBe('0:dup');
    });

    it('reports live playback unless the host plays a catch-up url', () => {
        expect(service.livePlayback()).toBe(true);
        activePlaybackUrl.set('https://example.com/archive.m3u8');
        expect(service.livePlayback()).toBe(false);
    });

    it('propagates a coverage failure so the guide keeps coverage unknown', async () => {
        getProgramCoverage.mockRejectedValue(new Error('bridge down'));
        await expect(
            service.loadCoverage({
                channels: service.channels(),
                fromMs: 1,
                toMs: 2,
            })
        ).rejects.toThrow('bridge down');
    });

    it('mirrors the active channel and dispatches playback on activate', () => {
        expect(service.activeChannelId()).toBe('0:a');
        service.activate('1:b');
        expect(dispatch).toHaveBeenCalledWith(
            ChannelActions.setActiveChannel({
                channel: channels()[1],
                startPlayback: true,
            })
        );
        service.activate('missing');
        expect(dispatch).toHaveBeenCalledTimes(1);
    });

    it('keeps duplicate channel ids apart and activates the row that was clicked', () => {
        // `createChannel` falls back to the URL as the id, so one stream
        // listed twice yields two channels sharing an id. A real id can also
        // look like a generated suffix (`x#1`), so suffixing the repeats made
        // the third row collide with the second; the position prefix cannot.
        const duplicated = signal<Channel[]>([
            makeChannel('x', { name: 'First copy', group: 'News' }),
            makeChannel('x', { name: 'Second copy', group: 'News' }),
            makeChannel('x#1', { name: 'Hashed id', group: 'News' }),
        ]);
        service.bind({
            channels: duplicated,
            favoriteKeys,
            activeChannel: signal<Channel | null>(duplicated()[0]),
            activePlaybackUrl,
            selectedGroup,
        });

        const rowIds = service.channels().map((channel) => channel.id);
        expect(rowIds).toEqual(['0:x', '1:x', '2:x#1']);
        expect(new Set(rowIds).size).toBe(3);
        // The playing channel marks the first of the two rows.
        expect(service.activeChannelId()).toBe('0:x');

        service.activate('1:x');
        expect(dispatch).toHaveBeenLastCalledWith(
            ChannelActions.setActiveChannel({
                channel: duplicated()[1],
                startPlayback: true,
            })
        );

        service.activate('2:x#1');
        expect(dispatch).toHaveBeenLastCalledWith(
            ChannelActions.setActiveChannel({
                channel: duplicated()[2],
                startPlayback: true,
            })
        );
    });

    it('seeds the initial scope from the sidebar view', () => {
        service.applyInitialScope('favorites');
        expect(service.scopeId()).toBe('favorites');
        service.applyInitialScope('groups');
        expect(service.scopeId()).toBe('group:News');
        service.applyInitialScope('all');
        expect(service.scopeId()).toBe('all');
    });

    it("prefers the sidebar's selected group over the playing channel's group", () => {
        selectedGroup.set('Sports');

        service.applyInitialScope('groups');

        expect(service.scopeId()).toBe('group:Sports');
    });

    it('falls back to the playing group when the selected one offers no rows', () => {
        selectedGroup.set('Nothing Here');

        service.applyInitialScope('groups');

        expect(service.scopeId()).toBe('group:News');
    });

    it("falls back to the all scope when the active channel's group has no eligible channels", () => {
        const sportsOnlyChannels = signal<Channel[]>([
            makeChannel('b', { name: 'Beta', group: 'Sports' }),
        ]);
        const newsActiveChannel = signal<Channel | null>(
            makeChannel('a', { tvgId: 'a.tv', group: 'News' })
        );
        service.bind({
            channels: sportsOnlyChannels,
            favoriteKeys,
            activeChannel: newsActiveChannel,
            activePlaybackUrl,
            selectedGroup,
        });

        service.applyInitialScope('groups');

        expect(service.scopeId()).toBe('all');
    });

    it('re-labels scopes when the active language changes', () => {
        expect(service.scopes()[0].label).toBe('CHANNELS.ALL_CHANNELS');

        translateStub.instant = (key: string) => `${key}!`;
        onLangChange.next({ lang: 'de' });

        expect(service.scopes()[0].label).toBe('CHANNELS.ALL_CHANNELS!');
    });

    it('forwards programme search to the bridge', async () => {
        searchPrograms.mockResolvedValue([program('a.tv'), program('x')]);
        const hits = await service.searchPrograms('news');
        expect(hits.map((hit) => hit.channelId)).toEqual(['0:a', null]);
        expect(hits.map((hit) => hit.channelName)).toEqual(['Channel a', null]);
        expect(hits[1].program.title).toBe('x show');
        searchPrograms.mockResolvedValue([
            { ...program('x'), channelName: 'XMLTV Name' },
        ]);
        expect((await service.searchPrograms('x'))[0].channelName).toBe(
            'XMLTV Name'
        );
        expect(searchPrograms).toHaveBeenCalledWith('news', 20);
    });

    it('falls back to all when the active group scope disappears from channels', () => {
        service.setScope('group:News');
        expect(service.scopeId()).toBe('group:News');
        expect(service.channels().map((channel) => channel.name)).toEqual([
            'Channel a',
        ]);

        const originalChannels = channels();
        // Hidden/locked News group removed from host channels
        channels.set([makeChannel('b', { name: 'Beta', group: 'Sports' })]);

        expect(service.scopeId()).toBe('all');
        expect(service.channels().map((channel) => channel.name)).toEqual([
            'Beta',
        ]);

        channels.set(originalChannels);
        expect(service.scopeId()).toBe('group:News');
        expect(service.channels().map((channel) => channel.name)).toEqual([
            'Channel a',
        ]);
    });

    describe('catchUp', () => {
        const nowMs = Date.UTC(2026, 11, 6, 12, 0, 0);
        let nowSpy: jest.SpyInstance<number, []>;

        function timedProgram(
            channel: string,
            startOffsetMs: number,
            durationMs = 60 * 60_000
        ): EpgProgram {
            const startMs = nowMs + startOffsetMs;
            const stopMs = startMs + durationMs;
            return {
                start: new Date(startMs).toISOString(),
                stop: new Date(stopMs).toISOString(),
                startTimestamp: Math.floor(startMs / 1000),
                stopTimestamp: Math.floor(stopMs / 1000),
                channel,
                title: `${channel} show`,
                desc: null,
                category: null,
            };
        }

        beforeEach(() => {
            nowSpy = jest.spyOn(Date, 'now').mockReturnValue(nowMs);
            channels.set([
                makeChannel('shift', {
                    tvgId: 'shift.tv',
                    catchup: { type: 'shift', days: '7' },
                }),
                makeChannel('source', {
                    tvgId: 'source.tv',
                    catchup: {
                        type: 'default',
                        days: '3',
                        source: 'https://archive.example.com/source.m3u8',
                    },
                }),
                makeChannel('none', {
                    tvgId: 'none.tv',
                    catchup: { type: 'none', days: '7' },
                }),
                makeChannel('plain', { tvgId: 'plain.tv' }),
            ]);
            activeChannel.set(channels()[0]);
        });

        afterEach(() => {
            nowSpy.mockRestore();
        });

        it('gates catch-up availability per channel type and archive window', () => {
            const [shiftRow, sourceRow, noneRow, plainRow] = service.channels();
            const past2h = timedProgram('shift.tv', -2 * 60 * 60_000);
            const past10d = timedProgram('shift.tv', -10 * 24 * 60 * 60_000);
            const airing = timedProgram('shift.tv', -30 * 60_000);
            const future = timedProgram('shift.tv', 60 * 60_000);

            expect(service.catchUp.canWatch(shiftRow, past2h)).toBe(true);
            expect(service.catchUp.canWatch(sourceRow, past2h)).toBe(true);
            expect(service.catchUp.canWatch(shiftRow, past10d)).toBe(false);
            expect(service.catchUp.canWatch(shiftRow, airing)).toBe(false);
            expect(service.catchUp.canWatch(shiftRow, future)).toBe(false);
            expect(service.catchUp.canWatch(noneRow, past2h)).toBe(false);
            expect(service.catchUp.canWatch(plainRow, past2h)).toBe(false);
        });

        it('respects EPG display offset when checking whether a programme has ended', () => {
            const [shiftRow] = service.channels();
            // Ends 30 minutes ago in raw UTC, so +60 min display offset puts its end 30 min in the future.
            const ended30mAgo = timedProgram(
                'shift.tv',
                -90 * 60_000,
                60 * 60_000
            );
            expect(service.catchUp.canWatch(shiftRow, ended30mAgo)).toBe(true);

            resolvedEpgOffsetMinutes.set(60);
            expect(service.catchUp.canWatch(shiftRow, ended30mAgo)).toBe(false);
        });

        it('dispatches only setActiveEpgProgram when watching catch-up on the active channel', () => {
            const [shiftRow] = service.channels();
            const past2h = timedProgram('shift.tv', -2 * 60 * 60_000);

            service.catchUp.watch(shiftRow, past2h, service.channels());

            expect(dispatch).toHaveBeenCalledTimes(1);
            expect(dispatch).toHaveBeenCalledWith(
                EpgActions.setActiveEpgProgram({ program: past2h })
            );
        });

        it('switches active channel without launching external live playback before starting catch-up', () => {
            const [, sourceRow] = service.channels();
            const past2h = timedProgram('source.tv', -2 * 60 * 60_000);

            service.catchUp.watch(sourceRow, past2h, service.channels());

            expect(dispatch).toHaveBeenNthCalledWith(
                1,
                ChannelActions.setActiveChannel({
                    channel: channels()[1],
                    skipExternalPlayback: true,
                })
            );
            expect(dispatch).toHaveBeenNthCalledWith(
                2,
                EpgActions.setActiveEpgProgram({ program: past2h })
            );
        });

        it('switches active channel for duplicate entries sharing id and live url with different catchup settings', () => {
            const firstCopy = makeChannel('dup', {
                tvgId: 'dup.tv',
                catchup: {
                    type: 'default',
                    days: '7',
                    source: 'https://archive-a.example.com/dup.m3u8',
                },
            });
            const secondCopy = makeChannel('dup', {
                tvgId: 'dup.tv',
                catchup: {
                    type: 'default',
                    days: '7',
                    source: 'https://archive-b.example.com/dup.m3u8',
                },
            });
            channels.set([firstCopy, secondCopy]);
            activeChannel.set(firstCopy);

            const [, secondRow] = service.channels();
            const past2h = timedProgram('dup.tv', -2 * 60 * 60_000);

            service.catchUp.watch(secondRow, past2h, service.channels());

            expect(dispatch).toHaveBeenNthCalledWith(
                1,
                ChannelActions.setActiveChannel({
                    channel: secondCopy,
                    skipExternalPlayback: true,
                })
            );
            expect(dispatch).toHaveBeenNthCalledWith(
                2,
                EpgActions.setActiveEpgProgram({ program: past2h })
            );
        });

        it('rejects an archive row after its group disappears and restores catch-up when it returns', () => {
            const catalog = channels().map((channel, index) => ({
                ...channel,
                group: { title: index === 0 ? 'News' : 'Sports' },
            }));
            channels.set(catalog);
            service.setScope('group:News');
            const oldRow = service.channels()[0];
            const past = timedProgram('shift.tv', -2 * 60 * 60_000);
            expect(service.catchUp.canWatch(oldRow, past)).toBe(true);

            // The host removes a hidden/locked group while its dialog is open.
            channels.set(catalog.slice(1));
            expect(service.scopeId()).toBe('all');
            expect(service.catchUp.canWatch(oldRow, past)).toBe(false);
            service.catchUp.watch(oldRow, past, service.channels());
            expect(dispatch).not.toHaveBeenCalled();

            channels.set(catalog);
            expect(service.scopeId()).toBe('group:News');
            const restored = service.channels()[0];
            expect(service.catchUp.canWatch(restored, past)).toBe(true);
            service.catchUp.watch(restored, past, service.channels());
            expect(dispatch).toHaveBeenLastCalledWith(
                EpgActions.setActiveEpgProgram({ program: past })
            );
        });

        it('rejects a stale duplicate row even when refresh reuses its row id', () => {
            const first = makeChannel('duplicate', {
                catchup: {
                    source: 'https://archive.example.test/first',
                    days: '7',
                },
            });
            const second = makeChannel('duplicate', {
                catchup: {
                    source: 'https://archive.example.test/second',
                    days: '7',
                },
            });
            channels.set([first, second]);
            const oldRow = service.channels()[0];
            const past = timedProgram('duplicate', -2 * 60 * 60_000);
            expect(service.catchUp.canWatch(oldRow, past)).toBe(true);

            channels.set([second, first]);
            expect(service.channels()[0].id).toBe(oldRow.id);
            expect(service.catchUp.canWatch(oldRow, past)).toBe(false);
            service.catchUp.watch(oldRow, past, service.channels());
            expect(dispatch).not.toHaveBeenCalled();
            expect(notifyError).toHaveBeenCalledWith(
                'EPG.TIMELINE.CATCHUP_FAILED'
            );
            service.catchUp.watch(
                service.channels()[0],
                past,
                service.channels()
            );
            expect(dispatch).toHaveBeenNthCalledWith(
                1,
                ChannelActions.setActiveChannel({
                    channel: second,
                    skipExternalPlayback: true,
                })
            );
        });

        it('reports an obsolete dialog row after refresh and accepts the current row on retry', () => {
            const [, oldRow] = service.channels();
            const past = timedProgram('source.tv', -2 * 60 * 60_000);
            expect(service.catchUp.canWatch(oldRow, past)).toBe(true);

            // Refresh inserts a channel before the open dialog's row.
            channels.set([makeChannel('inserted'), ...channels()]);
            service.catchUp.watch(oldRow, past, service.channels());

            expect(dispatch).not.toHaveBeenCalled();
            expect(notifyError).toHaveBeenCalledWith(
                'EPG.TIMELINE.CATCHUP_FAILED'
            );
            const currentRow = service.channels()[2];
            expect(service.catchUp.canWatch(currentRow, past)).toBe(true);
            service.catchUp.watch(currentRow, past, service.channels());
            expect(dispatch).toHaveBeenLastCalledWith(
                EpgActions.setActiveEpgProgram({ program: past })
            );
            expect(notifyError).toHaveBeenCalledTimes(1);
        });

        it('does not dispatch when catch-up is unsupported or outside the archive window', () => {
            const [shiftRow, , noneRow] = service.channels();
            const past2h = timedProgram('none.tv', -2 * 60 * 60_000);
            const past10d = timedProgram('shift.tv', -10 * 24 * 60 * 60_000);

            service.catchUp.watch(noneRow, past2h, service.channels());
            service.catchUp.watch(shiftRow, past10d, service.channels());

            expect(dispatch).not.toHaveBeenCalled();
        });
    });

    describe('dvr', () => {
        const nowMs = Date.UTC(2026, 11, 6, 12, 0, 0);
        let nowSpy: jest.SpyInstance<number, []>;

        function timedProgram(
            channel: string,
            startOffsetMs: number,
            durationMs = 60 * 60_000
        ): EpgProgram {
            const startMs = nowMs + startOffsetMs;
            const stopMs = startMs + durationMs;
            return {
                start: new Date(startMs).toISOString(),
                stop: new Date(stopMs).toISOString(),
                startTimestamp: Math.floor(startMs / 1000),
                stopTimestamp: Math.floor(stopMs / 1000),
                channel,
                title: `${channel} show`,
                desc: null,
                category: null,
            };
        }

        beforeEach(() => {
            nowSpy = jest.spyOn(Date, 'now').mockReturnValue(nowMs);
        });

        afterEach(() => {
            nowSpy.mockRestore();
        });

        it('gates canSchedule on DVR support, current row validity, non-radio/non-movie channel, and non-past window', () => {
            const [rowA] = service.channels();
            const future = timedProgram('a.tv', 30 * 60_000);
            const past = timedProgram('a.tv', -2 * 60 * 60_000);

            expect(service.dvr.canSchedule(rowA, future)).toBe(true);
            expect(service.dvr.canSchedule(rowA, past)).toBe(false);

            supportsDvr.set(false);
            expect(service.dvr.canSchedule(rowA, future)).toBe(false);
            supportsDvr.set(true);

            // Stale row after catalog refresh must be rejected even if id matches.
            channels.set([
                makeChannel('a', { radio: 'true', tvgId: 'a.tv' }),
            ]);
            expect(service.dvr.canSchedule(rowA, future)).toBe(false);
            expect(
                service.dvr.canSchedule(service.channels()[0], future)
            ).toBe(false);
        });

        it('schedules and cancels via RecordingsService using underlying Channel row and offset', async () => {
            const dup1 = makeChannel('dup', {
                tvgId: 'dup.tv',
                name: 'Copy 1',
            });
            const dup2 = {
                ...makeChannel('dup', { tvgId: 'dup.tv', name: 'Copy 2' }),
                url: 'https://example.com/dup-2.m3u8',
            };
            channels.set([dup1, dup2]);
            resolvedEpgOffsetMinutes.set(15);

            const [, secondRow] = service.channels();
            const future = timedProgram('dup.tv', 60 * 60_000);

            await service.dvr.schedule(secondRow, future);

            expect(scheduleDvrRecording).toHaveBeenCalledWith(
                expect.objectContaining({
                    scheduledStart: new Date(
                        nowMs + 75 * 60_000
                    ).toISOString(),
                    scheduledStop: new Date(
                        nowMs + 135 * 60_000
                    ).toISOString(),
                    directory: '/tmp/dvr',
                    source: {
                        sourceType: 'm3u',
                        playlistId: 'playlist-1',
                        channelId: 'dup',
                        streamUrl: 'https://example.com/dup-2.m3u8',
                    },
                    metadata: expect.objectContaining({
                        channelName: 'Copy 2',
                        playlistId: 'playlist-1',
                        sourceType: 'm3u',
                        epgChannelId: 'dup.tv',
                        sourceItemKey: 'dup',
                    }),
                })
            );
            expect(notifySuccess).toHaveBeenCalledWith(
                'EPG.PROGRAM_DIALOG.SCHEDULED_SUCCESS'
            );

            await service.dvr.cancel(88);
            expect(stopRecording).toHaveBeenCalledWith(88);
        });

        it('matches scheduled recording ids accurately for row channels', () => {
            const [rowA] = service.channels();
            const future = timedProgram('a.tv', 30 * 60_000);
            resolvedEpgOffsetMinutes.set(10);
            findScheduledRecordingId.mockReturnValue(44);

            expect(service.dvr.findRecordingId(rowA, future)).toBe(44);
            expect(findScheduledRecordingId).toHaveBeenCalledWith({
                playlistId: 'playlist-1',
                epgChannelId: 'a.tv',
                sourceItemKey: 'a',
                channelName: 'Channel a',
                scheduledStartMs: nowMs + 40 * 60_000,
                programStart: future.start,
            });
        });
    });
});
