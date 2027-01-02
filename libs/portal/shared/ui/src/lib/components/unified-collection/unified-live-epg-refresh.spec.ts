import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateModule } from '@ngx-translate/core';
import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    StreamResolverService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import {
    PORTAL_PLAYER,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import { UnifiedLiveTabComponent } from './unified-live-tab.component';
import { buildLiveItem, buildProgram } from './unified-live-tab.spec-data';

const START_MS = Date.parse('2026-03-26T11:00:00.000Z');

describe('Unified live tab "now playing" loads', () => {
    let fixture: ComponentFixture<UnifiedLiveTabComponent>;
    let component: UnifiedLiveTabComponent;
    let offsetMinutes: ReturnType<typeof signal<number>>;
    let loadEpgForItems: jest.Mock;
    let nowMs: number;
    const items = [1, 2, 3].map((id): UnifiedCollectionItem => ({
        ...buildLiveItem('stalker'),
        uid: `stalker::pl-3::${id}`,
        name: `Channel ${id}`,
        stalkerId: String(id),
    }));

    beforeEach(async () => {
        nowMs = START_MS;
        jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
        offsetMinutes = signal(0);
        // Like the real resolver: the display offset is read synchronously.
        loadEpgForItems = jest.fn(() => {
            offsetMinutes();
            return Promise.resolve(new Map());
        });
        await TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot(), UnifiedLiveTabComponent],
            providers: [
                {
                    provide: StreamResolverService,
                    useValue: {
                        loadEpgForItems,
                        loadEpgItems: jest.fn().mockResolvedValue([]),
                        resolveLiveDetail: jest.fn(
                            async (item: UnifiedCollectionItem) => ({
                                epgMode: 'portal',
                                epgItems: [],
                                playback: {
                                    streamUrl: `https://example.com/${item.stalkerId}.m3u8`,
                                    title: item.name,
                                },
                            })
                        ),
                    },
                },
                {
                    provide: UnifiedRecentDataService,
                    useValue: { recordLivePlayback: jest.fn() },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsEpg: true, supportsProviderEpg: true },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        openStreamOnDoubleClick: signal(false),
                        player: signal(VideoPlayer.VideoJs),
                        stripCountryPrefix: signal(false),
                        resolvedEpgViewMode: signal('timeline'),
                        resolvedEpgOffsetMinutes: offsetMinutes,
                    },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: {
                        isEmbeddedPlayer: jest.fn().mockReturnValue(true),
                        openResolvedPlayback: jest.fn(),
                        openExternalPlayback: jest.fn(),
                    },
                },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
            ],
        })
            .overrideComponent(UnifiedLiveTabComponent, {
                set: { template: '' },
            })
            .compileComponents();

        fixture = TestBed.createComponent(UnifiedLiveTabComponent);
        component = fixture.componentInstance;
        await setItems(items);
        expect(loadEpgForItems).toHaveBeenCalledTimes(1);
        loadEpgForItems.mockClear();
    });

    afterEach(() => {
        fixture.destroy();
        localStorage.removeItem('iptvnator.collectionEpgFreshness');
        jest.restoreAllMocks();
    });

    async function flush(): Promise<void> {
        fixture.detectChanges();
        await fixture.whenStable();
    }

    async function setItems(next: UnifiedCollectionItem[]): Promise<void> {
        fixture.componentRef.setInput('items', next);
        await flush();
    }

    async function click(index: number): Promise<void> {
        const selected = component.onChannelSelected(
            component.channelsForList()[index]
        );
        // The highlight reaches the effects before the stream is resolved.
        fixture.detectChanges();
        await selected;
        await flush();
        expect(component.activeItem()?.uid).toBe(
            component.channelsForList()[index].uid
        );
    }

    it.each([0, -60, 60])(
        'advances M3U favorites at a programme boundary with offset %i',
        async (offset) => {
            const first = buildLiveItem('m3u');
            const second = { ...first, uid: 'second', tvgId: 'second' };
            const before = {
                ...buildProgram('Evening'),
                start: '2026-03-26T23:00:00Z',
                stop: '2026-03-27T00:00:00Z',
            };
            const after = {
                ...buildProgram('Night'),
                start: before.stop,
                stop: '2026-03-27T01:00:00Z',
            };
            offsetMinutes.set(offset);
            await flush();
            nowMs = Date.parse(before.stop) + offset * 60_000 - 45_000;
            loadEpgForItems.mockResolvedValueOnce(
                new Map([
                    ['m3u-channel', before],
                    ['second', before],
                ])
            );
            await setItems([first, second, items[0]]);
            loadEpgForItems.mockClear();
            nowMs += 30_000;
            component.progressTick.set(1);
            await flush();
            expect(loadEpgForItems).not.toHaveBeenCalled();

            loadEpgForItems.mockResolvedValueOnce(
                new Map([
                    ['m3u-channel', after],
                    ['second', null],
                ])
            );
            nowMs += 30_000;
            component.progressTick.set(2);
            await flush();
            expect(loadEpgForItems).toHaveBeenCalledWith([first, second]);
            expect(component.epgMap().get('m3u-channel')).toEqual(after);
            expect(component.epgMap().get('second')).toBeNull();

            loadEpgForItems.mockResolvedValueOnce(new Map([['second', after]]));
            nowMs += 30_000;
            component.progressTick.set(3);
            await flush();
            expect(loadEpgForItems).toHaveBeenLastCalledWith([second]);
            expect(component.epgMap().get('second')).toEqual(after);
            expect(component.epgMap().get('m3u-channel')).toEqual(after);
        }
    );

    it('adds no load for clicks within a minute', async () => {
        await click(0);
        await click(1);
        nowMs += 60_000;
        await click(2);

        expect(loadEpgForItems).not.toHaveBeenCalled();
    });

    it('reloads once on a selection after more than a minute', async () => {
        nowMs += 60_001;
        await flush();
        expect(loadEpgForItems).not.toHaveBeenCalled();

        await click(0);
        await click(1);

        expect(loadEpgForItems).toHaveBeenCalledTimes(1);
        expect(loadEpgForItems).toHaveBeenCalledWith(items);
    });

    it('reloads on every selection with the kill switch on', async () => {
        localStorage.setItem('iptvnator.collectionEpgFreshness', 'off');
        await click(0);
        await click(1);

        expect(loadEpgForItems).toHaveBeenCalledTimes(2);
    });

    it('does not reload when an old selection is closed', async () => {
        await click(0);
        nowMs += 60_001;
        component.onClose();
        await flush();

        expect(loadEpgForItems).not.toHaveBeenCalled();
    });

    it('loads once for changed items', async () => {
        const next = [...items, { ...items[0], uid: 'stalker::pl-3::4' }];
        await setItems(next);

        expect(loadEpgForItems).toHaveBeenCalledTimes(1);
        expect(loadEpgForItems).toHaveBeenCalledWith(next);
    });

    it('loads again when a row keeps its uid but asks for another guide', async () => {
        await setItems([{ ...items[0], tvgId: 'other' }, items[1], items[2]]);

        expect(loadEpgForItems).toHaveBeenCalledTimes(1);
    });

    it('does not reload when a played row only moves to the top', async () => {
        const played = { ...items[2], viewedAt: '2026-03-26T11:00:30.000Z' };
        await setItems([played, items[0], items[1]]);
        expect(loadEpgForItems).not.toHaveBeenCalled();

        nowMs += 60_001;
        await setItems([...items]);
        expect(loadEpgForItems).toHaveBeenCalledTimes(1);
    });

    it('loads once for a changed display offset', async () => {
        offsetMinutes.set(60);
        await flush();

        expect(loadEpgForItems).toHaveBeenCalledTimes(1);
    });

    it('loads once after the guide was turned off and on', async () => {
        const preferences = TestBed.inject(EpgPreferencesService);
        await preferences.apply(false);
        await flush();
        expect(loadEpgForItems).not.toHaveBeenCalled();

        await preferences.apply(true);
        await flush();
        expect(loadEpgForItems).toHaveBeenCalledTimes(1);
    });

    it('still reloads at once for a changed channel mapping', () => {
        component.onEpgMappingChanged();

        expect(loadEpgForItems).toHaveBeenCalledTimes(1);
    });

    it('still closes the player when its row is removed', async () => {
        await click(0);
        await setItems(items.slice(1));

        expect(component.activeUid()).toBeNull();
        expect(component.activeItem()).toBeNull();
        expect(component.activeDetail()).toBeNull();
    });
});
