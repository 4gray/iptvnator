import { ChannelVisibilityService } from '@iptvnator/m3u-state';
import { EventEmitter, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { PORTAL_PLAYER } from '@iptvnator/portal/shared/util';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import {
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { RecordingsService } from '@iptvnator/services/recordings';
import { ElectronBridgeApi, EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { StalkerLiveStreamLayoutComponent } from './stalker-live-stream-layout.component';

/**
 * Focused spec for the remote-control status lifecycle (ITV + radio modes
 * and the destroy-time reset). Kept separate from the main layout spec,
 * which sits at the max-lines test budget; the template is overridden to
 * empty because these behaviors live entirely in constructor effects.
 */
/** Installs an intentionally partial Electron bridge double. */
function installElectronBridge(bridge: Partial<ElectronBridgeApi>): void {
    window.electron = bridge as ElectronBridgeApi;
}

describe('StalkerLiveStreamLayoutComponent remote status', () => {
    let fixture: ComponentFixture<StalkerLiveStreamLayoutComponent>;
    const originalElectron = window.electron;

    const channelVisibility = { hideChannel: jest.fn() };
    const itvChannels = signal([
        {
            id: '10001',
            cmd: 'ffrt4://itv/1',
            name: 'Alpha TV',
            o_name: 'Alpha TV',
            logo: 'a.png',
        },
        {
            id: '10002',
            cmd: 'ffrt4://itv/2',
            name: 'Beta TV',
            o_name: 'Beta TV',
            logo: 'b.png',
        },
    ]);
    const originalItvChannels = itvChannels();
    const radioChannels = signal([
        {
            id: 'radio-1',
            cmd: 'ifm https://s/jazz.mp3',
            name: 'Jazz FM',
            o_name: 'Jazz FM',
            logo: 'j.png',
        },
        {
            id: 'radio-2',
            cmd: 'ifm https://s/news.mp3',
            name: 'News Radio',
            o_name: 'News Radio',
            logo: 'n.png',
        },
    ]);
    const selectedItem = signal<{
        id: string;
        cmd: string;
        name: string;
        o_name: string;
        logo: string;
    } | null>(null);
    const selectedContentType = signal<'itv' | 'vod' | 'series' | 'radio'>(
        'itv'
    );
    const selectedItvId = signal<string | undefined>(undefined);

    const stalkerStore = {
        getSelectedCategoryLabel: signal({ name: 'News', labelKey: null }),
        itvChannels,
        visibleItvChannels: itvChannels,
        radioChannels,
        searchPhrase: signal(''),
        hasMoreChannels: signal(false),
        itvFullListActive: signal(false),
        itvFullListLoading: signal(false),
        itvFullListProgress: signal(null),
        itvFullChannelList: signal([]),
        itvSelectedCategoryFromCache: signal(false),
        isPaginatedContentLoading: signal(false),
        preloadItvChannels: jest.fn(),
        refreshItvChannels: jest.fn().mockResolvedValue(undefined),
        selectedItvId,
        currentPlaylist: signal({ _id: 'playlist-1', title: 'Demo Stalker' }),
        selectedItvEpgPrograms: signal<EpgProgram[]>([]),
        bulkItvEpgByChannel: signal<Record<string, EpgProgram[]>>({}),
        bulkItvEpgLoaded: signal(false),
        bulkItvEpgPlaylistId: signal<string | null>(null),
        bulkItvEpgPeriodHours: signal<number | null>(null),
        isLoadingBulkItvEpg: signal(false),
        selectedCategoryId: signal<string | null>('1001'),
        selectedItem,
        selectedContentType,
        page: signal(0),
        setItvChannels: jest.fn(),
        setRadioChannels: jest.fn(),
        setPage: jest.fn(),
        setSelectedItem: jest.fn(),
        resolveItvPlayback: jest.fn().mockResolvedValue({
            streamUrl: 'https://example.com/alpha.m3u8',
        }),
        resolveRadioPlayback: jest.fn().mockResolvedValue({
            streamUrl: 'https://s/jazz.mp3',
        }),
        fetchChannelEpg: jest.fn().mockResolvedValue([]),
        ensureBulkItvEpg: jest.fn().mockResolvedValue(undefined),
        applyMappedItvEpg: jest.fn().mockResolvedValue(undefined),
        hasItvEpgMappingOverride: jest.fn(() => false),
        clearBulkItvEpgCache: jest.fn(),
        addToFavorites: jest.fn(),
        removeFromFavorites: jest.fn(),
    };

    const updateRemoteControlStatus = jest.fn();

    it('keeps remote order and number when browsing excludes the playing channel', async () => {
        const original = itvChannels();
        stalkerStore.setSelectedItem.mockImplementation((item) =>
            selectedItem.set(item)
        );
        fixture.detectChanges();
        await fixture.componentInstance.playChannel(original[0]);
        fixture.detectChanges();
        stalkerStore.selectedCategoryId.set('sports');
        itvChannels.set([{ ...original[0], id: '90001', name: 'Sports TV' }]);
        fixture.detectChanges();
        expect(updateRemoteControlStatus).toHaveBeenLastCalledWith(
            expect.objectContaining({ channelNumber: 1 })
        );
        const host = fixture.componentInstance as unknown as {
            handleRemoteChannelChange(direction: 'down'): void;
        };
        host.handleRemoteChannelChange('down');
        await fixture.whenStable();
        expect(selectedItem()?.id).toBe(original[1].id);
        itvChannels.set(original);
        stalkerStore.selectedCategoryId.set('1001');
    });

    beforeEach(async () => {
        updateRemoteControlStatus.mockClear();
        itvChannels.set(originalItvChannels);
        stalkerStore.selectedCategoryId.set('1001');
        stalkerStore.setSelectedItem.mockReset();
        installElectronBridge({
            platform: 'darwin',
            setUserAgent: jest.fn().mockResolvedValue(true),
            updateRemoteControlStatus,
            onChannelChange: jest.fn(() => jest.fn()),
            onRemoteControlCommand: jest.fn(() => jest.fn()),
        });

        selectedContentType.set('itv');
        selectedItem.set(itvChannels()[0]);
        selectedItvId.set('10001');
        stalkerStore.selectedItvEpgPrograms.set([]);

        await TestBed.configureTestingModule({
            imports: [StalkerLiveStreamLayoutComponent, NoopAnimationsModule],
            providers: [
                {
                    provide: ChannelVisibilityService,
                    useValue: channelVisibility,
                },
                { provide: StalkerStore, useValue: stalkerStore },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        get supportsProviderEpg() {
                            return Boolean(window.electron);
                        },
                        get isElectron() {
                            return Boolean(window.electron);
                        },
                        get supportsEpgMapping() {
                            return Boolean(window.electron);
                        },
                        // Mirrors the real capability check: every
                        // remote-control bridge method must be present.
                        get supportsRemoteControl() {
                            const bridge:
                                Partial<ElectronBridgeApi> | undefined =
                                window.electron;
                            return (
                                [
                                    'updateRemoteControlStatus',
                                    'onChannelChange',
                                    'onRemoteControlCommand',
                                ] as const
                            ).every(
                                (method) =>
                                    typeof bridge?.[method] === 'function'
                            );
                        },
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: { getPortalFavorites: jest.fn(() => of([])) },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        openStreamOnDoubleClick: signal(false),
                        resolvedEpgViewMode: signal('timeline'),
                        resolvedEpgOffsetMinutes: signal(0),
                    },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: {
                        isEmbeddedPlayer: jest.fn(() => true),
                        openResolvedPlayback: jest.fn(),
                        openExternalPlayback: jest.fn(),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: jest.fn((value: string) => value),
                        get: jest.fn((value: string) => of(value)),
                        stream: jest.fn((value: string) => of(value)),
                        onTranslationChange: new EventEmitter(),
                        onLangChange: new EventEmitter(),
                        onDefaultLangChange: new EventEmitter(),
                    },
                },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                { provide: MatDialog, useValue: { open: jest.fn() } },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: {
                        supportsEpgMapping: false,
                        getEpgMapping: jest.fn().mockResolvedValue(null),
                        getEpgMappingsBatch: jest.fn().mockResolvedValue(null),
                    },
                },
            ],
        })
            .overrideComponent(StalkerLiveStreamLayoutComponent, {
                set: { template: '' },
            })
            .compileComponents();

        fixture = TestBed.createComponent(StalkerLiveStreamLayoutComponent);
    });

    afterEach(() => {
        fixture?.destroy();
        window.electron = originalElectron;
    });

    function pressKey(key: string, target: Element = document.body) {
        const event = new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
        });
        target.dispatchEvent(event);
        return event;
    }

    // Two channels: both directions wrap around to the other one.
    it.each(['PageDown', 'PageUp'])(
        'switches channels with %s',
        async (key) => {
            const play = jest.spyOn(fixture.componentInstance, 'playChannel');
            fixture.detectChanges();

            const event = pressKey(key);
            await fixture.whenStable();

            expect(event.defaultPrevented).toBe(true);
            expect(play).toHaveBeenCalledTimes(1);
            expect(play.mock.calls[0][0].id).toBe('10002');
        }
    );

    it('leaves PageDown to the browser while no channel is selected', () => {
        selectedItem.set(null);
        selectedItvId.set(undefined);
        const play = jest.spyOn(fixture.componentInstance, 'playChannel');
        fixture.detectChanges();

        const event = pressKey('PageDown');

        expect(event.defaultPrevented).toBe(false);
        expect(play).not.toHaveBeenCalled();
    });

    it('does not switch channels from a text field', () => {
        const play = jest.spyOn(fixture.componentInstance, 'playChannel');
        fixture.detectChanges();
        const input = document.createElement('input');
        document.body.appendChild(input);

        const event = pressKey('PageDown', input);

        expect(event.defaultPrevented).toBe(false);
        expect(play).not.toHaveBeenCalled();
        input.remove();
    });

    it('publishes live status with EPG for the selected ITV channel', () => {
        stalkerStore.selectedItvEpgPrograms.set([nowProgram('Evening News')]);

        fixture.detectChanges();

        expect(updateRemoteControlStatus).toHaveBeenLastCalledWith(
            expect.objectContaining({
                portal: 'stalker',
                isLiveView: true,
                channelName: 'Alpha TV',
                channelNumber: 1,
                epgTitle: 'Evening News',
                supportsVolume: false,
            })
        );
    });

    it('publishes radio live status without leaking ITV EPG from the bulk cache', () => {
        selectedContentType.set('radio');
        selectedItem.set(radioChannels()[1]);
        selectedItvId.set('radio-2');
        // The ITV-keyed bulk cache survives itv→radio navigation, and small
        // integer ids collide across the two lists — radio status must not
        // read it.
        stalkerStore.selectedItvEpgPrograms.set([nowProgram('TV Show')]);

        fixture.detectChanges();

        expect(updateRemoteControlStatus).toHaveBeenLastCalledWith(
            expect.objectContaining({
                portal: 'stalker',
                isLiveView: true,
                channelName: 'News Radio',
                channelNumber: 2,
                epgTitle: undefined,
                epgStart: undefined,
                epgEnd: undefined,
                supportsVolume: false,
            })
        );
    });

    it('publishes a non-live snapshot while VOD content is selected', () => {
        selectedContentType.set('vod');

        fixture.detectChanges();

        expect(updateRemoteControlStatus).toHaveBeenLastCalledWith({
            portal: 'stalker',
            isLiveView: false,
            supportsVolume: false,
        });
    });

    it('routes remote channel and number commands to navigation', () => {
        fixture.detectChanges();
        const bridge = window.electron as unknown as {
            onChannelChange: jest.Mock;
            onRemoteControlCommand: jest.Mock;
        };
        const host = fixture.componentInstance as unknown as {
            handleRemoteChannelChange: (direction: string) => void;
            navigation: { selectNumber: (value?: number) => void };
        };
        const channelChange = jest
            .spyOn(host, 'handleRemoteChannelChange')
            .mockImplementation(() => undefined);
        const selectNumber = jest
            .spyOn(host.navigation, 'selectNumber')
            .mockImplementation(() => undefined);

        bridge.onChannelChange.mock.calls[0][0]({ direction: 'up' });
        bridge.onRemoteControlCommand.mock.calls[0][0]({
            type: 'channel-select-number',
            number: 2,
        });

        expect(channelChange).toHaveBeenCalledWith('up');
        expect(selectNumber).toHaveBeenCalledWith(2);
    });

    it('toggles the sidebar on Ctrl+B and ignores other keys', () => {
        fixture.detectChanges();
        const component = fixture.componentInstance;
        const toggle = jest.spyOn(component.livePanels, 'toggleSidebar');
        const shortcut = new KeyboardEvent('keydown', {
            key: 'b',
            ctrlKey: true,
            cancelable: true,
        });

        component.handleSidebarShortcut(
            new KeyboardEvent('keydown', { key: 'b' })
        );
        component.handleSidebarShortcut(shortcut);

        expect(toggle).toHaveBeenCalledTimes(1);
        expect(shortcut.defaultPrevented).toBe(true);
    });

    it('enriches a stopped ITV recording with overlapping programs only', () => {
        const program = nowProgram('Evening News');
        stalkerStore.selectedItvEpgPrograms.set([program]);
        fixture.detectChanges();
        const updatePrograms = jest
            .spyOn(TestBed.inject(RecordingsService), 'updatePrograms')
            .mockResolvedValue(undefined as never);
        const component = fixture.componentInstance;
        const epgChannelId = component.recordingMetadata()?.epgChannelId;
        const event = {
            targetPath: '/rec/alpha.ts',
            startedAt: program.start,
            endedAt: program.stop,
            epgChannelId,
        };

        component.onRecordingStopped({ ...event, epgChannelId: 'other' });
        expect(updatePrograms).not.toHaveBeenCalled();

        component.onRecordingStopped(event);
        expect(updatePrograms).toHaveBeenCalledWith('/rec/alpha.ts', [
            expect.objectContaining({ title: 'Evening News' }),
        ]);

        updatePrograms.mockClear();
        selectedContentType.set('radio');
        component.onRecordingStopped(event);
        expect(updatePrograms).not.toHaveBeenCalled();
    });

    it('publishes a remote status reset when the live view is destroyed', () => {
        fixture.detectChanges();
        updateRemoteControlStatus.mockClear();

        fixture.destroy();

        expect(updateRemoteControlStatus).toHaveBeenCalledWith({
            portal: 'unknown',
            isLiveView: false,
            supportsVolume: false,
        });
    });
});

function nowProgram(title: string): EpgProgram {
    const now = Date.now();
    return {
        start: new Date(now - 10 * 60 * 1000).toISOString(),
        stop: new Date(now + 10 * 60 * 1000).toISOString(),
        channel: '10001',
        title,
        desc: null,
        category: null,
    };
}
