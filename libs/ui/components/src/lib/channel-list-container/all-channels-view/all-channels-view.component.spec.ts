import type { Mock } from 'vitest';
import { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { Channel } from '@iptvnator/shared/interfaces';
import { ChannelStreamUrlCopier } from '../channel-stream-url-copier';
import { ChannelDetailsDialogComponent } from '../channel-details-dialog/channel-details-dialog.component';
import { AllChannelsViewComponent } from './all-channels-view.component';

const ALL_CHANNELS_SORT_STORAGE_KEY = 'm3u-all-channels-sort-mode';

function createChannel(id: string, name: string, url: string): Channel {
    return {
        epgParams: '',
        group: {
            title: 'News',
        },
        http: {
            origin: '',
            referrer: '',
            'user-agent': '',
        },
        id,
        name,
        radio: 'false',
        tvg: {
            id: `${id}-tvg`,
            logo: '',
            name,
            rec: '7',
            url: '',
        },
        url,
        catchup: {
            days: '7',
            type: 'shift',
        },
    } as Channel;
}

describe('AllChannelsViewComponent', () => {
    let fixture: ComponentFixture<AllChannelsViewComponent>;
    let component: AllChannelsViewComponent;
    let dialog: { open: Mock };

    const primaryChannel = createChannel(
        'channel-1',
        'News One',
        'https://example.com/news-one.m3u8'
    );

    beforeEach(async () => {
        localStorage.removeItem(ALL_CHANNELS_SORT_STORAGE_KEY);

        dialog = {
            open: vi.fn(),
        };

        await TestBed.configureTestingModule({
            imports: [
                AllChannelsViewComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: MatDialog,
                    useValue: dialog,
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(AllChannelsViewComponent);
        component = fixture.componentInstance;

        fixture.componentRef.setInput('channels', [primaryChannel]);
        fixture.componentRef.setInput('searchTerm', '');
        fixture.componentRef.setInput('channelEpgMap', new Map<string, null>());
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map<string, string>()
        );
        fixture.componentRef.setInput('progressTick', 0);
        fixture.componentRef.setInput('shouldShowEpg', false);
        fixture.componentRef.setInput('itemSize', 52);
        fixture.componentRef.setInput('favoriteIds', new Set<string>());
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        localStorage.removeItem(ALL_CHANNELS_SORT_STORAGE_KEY);
    });

    it('titles the page, or yields to the content that does', () => {
        const title = () =>
            fixture.nativeElement.querySelector(
                '.all-channels-title'
            ) as HTMLElement;
        expect(title().tagName).toBe('H1');

        fixture.componentRef.setInput('pageHeading', false);
        fixture.detectChanges();
        expect(title().tagName).toBe('H2');
    });

    it('keeps an empty search below the list title', () => {
        const emptyTitle = () =>
            (
                fixture.nativeElement.querySelector(
                    '.app-state-view__title'
                ) as HTMLElement
            ).tagName;
        fixture.componentRef.setInput('searchTerm', 'no such channel');
        fixture.detectChanges();
        expect(emptyTitle()).toBe('H2');

        fixture.componentRef.setInput('pageHeading', false);
        fixture.detectChanges();
        expect(emptyTitle()).toBe('H3');
    });

    it('keeps channels playable while incoming favorite membership is unknown', () => {
        fixture.componentRef.setInput('canFavorite', false);
        fixture.detectChanges();
        const favorite = fixture.nativeElement.querySelector(
            'button.favorite-button'
        ) as HTMLButtonElement;
        expect(favorite.disabled).toBe(true);
        expect(
            fixture.nativeElement.querySelector('button.channel-content')
                .disabled
        ).toBe(false);
        const toggled = vi.fn();
        component.favoriteToggled.subscribe(toggled);
        favorite.click();
        expect(toggled).not.toHaveBeenCalled();
        fixture.componentRef.setInput('canFavorite', true);
        fixture.detectChanges();
        favorite.click();
        expect(toggled).toHaveBeenCalledTimes(1);
    });

    it('filters the Turkish dotted capital İ case-insensitively (issue #609)', () => {
        const turkishChannel = createChannel(
            'channel-2',
            'İnşaat Kanalı',
            'https://example.com/insaat.m3u8'
        );
        fixture.componentRef.setInput('channels', [
            primaryChannel,
            turkishChannel,
        ]);

        fixture.componentRef.setInput('searchTerm', 'inş');
        fixture.detectChanges();
        expect(component.filteredChannels()).toEqual([turkishChannel]);

        fixture.componentRef.setInput('searchTerm', 'İNŞ');
        fixture.detectChanges();
        expect(component.filteredChannels()).toEqual([turkishChannel]);

        fixture.componentRef.setInput('searchTerm', 'news');
        fixture.detectChanges();
        expect(component.filteredChannels()).toEqual([primaryChannel]);
    });

    it('defaults to playlist order when no saved sort mode exists', () => {
        expect(component.allChannelsSortMode()).toBe('server');
        expect(component.allChannelsSortLabelKey()).toBe(
            'CHANNELS.SORT_PLAYLIST_ORDER'
        );
    });

    it('restores a saved valid sort mode and ignores invalid stored values', () => {
        fixture.destroy();
        localStorage.setItem(ALL_CHANNELS_SORT_STORAGE_KEY, 'name-asc');

        fixture = TestBed.createComponent(AllChannelsViewComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('channels', [primaryChannel]);
        fixture.componentRef.setInput('searchTerm', '');
        fixture.componentRef.setInput('channelEpgMap', new Map<string, null>());
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map<string, string>()
        );
        fixture.componentRef.setInput('progressTick', 0);
        fixture.componentRef.setInput('shouldShowEpg', false);
        fixture.componentRef.setInput('itemSize', 52);
        fixture.componentRef.setInput('favoriteIds', new Set<string>());
        fixture.detectChanges();

        expect(component.allChannelsSortMode()).toBe('name-asc');
        expect(component.allChannelsSortLabelKey()).toBe(
            'WORKSPACE.SORT_NAME_ASC'
        );

        fixture.destroy();
        localStorage.setItem(ALL_CHANNELS_SORT_STORAGE_KEY, 'invalid');

        fixture = TestBed.createComponent(AllChannelsViewComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('channels', [primaryChannel]);
        fixture.componentRef.setInput('searchTerm', '');
        fixture.componentRef.setInput('channelEpgMap', new Map<string, null>());
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map<string, string>()
        );
        fixture.componentRef.setInput('progressTick', 0);
        fixture.componentRef.setInput('shouldShowEpg', false);
        fixture.componentRef.setInput('itemSize', 52);
        fixture.componentRef.setInput('favoriteIds', new Set<string>());
        fixture.detectChanges();

        expect(component.allChannelsSortMode()).toBe('server');
    });

    it('persists sort mode changes', () => {
        component.setAllChannelsSortMode('name-desc');

        expect(component.allChannelsSortMode()).toBe('name-desc');
        expect(localStorage.getItem(ALL_CHANNELS_SORT_STORAGE_KEY)).toBe(
            'name-desc'
        );
    });

    it('sorts all channels by playlist order, name ascending, and name descending', () => {
        const alphaSignal = createChannel(
            'sort-1',
            'Alpha Signal',
            'https://example.com/alpha-signal.m3u8'
        );
        const zuluVision = createChannel(
            'sort-2',
            'Zulu Vision',
            'https://example.com/zulu-vision.m3u8'
        );
        const middleNews = createChannel(
            'sort-3',
            'Middle News',
            'https://example.com/middle-news.m3u8'
        );

        fixture.componentRef.setInput('channels', [
            zuluVision,
            alphaSignal,
            middleNews,
        ]);
        fixture.detectChanges();

        expect(
            component.filteredChannels().map((channel) => channel.name)
        ).toEqual(['Zulu Vision', 'Alpha Signal', 'Middle News']);

        component.setAllChannelsSortMode('name-asc');
        fixture.detectChanges();

        expect(
            component.filteredChannels().map((channel) => channel.name)
        ).toEqual(['Alpha Signal', 'Middle News', 'Zulu Vision']);

        component.setAllChannelsSortMode('name-desc');
        fixture.detectChanges();

        expect(
            component.filteredChannels().map((channel) => channel.name)
        ).toEqual(['Zulu Vision', 'Middle News', 'Alpha Signal']);
    });

    it('drops the title/sort/collapse header but keeps the persisted sort without it', () => {
        fixture.destroy();
        localStorage.setItem(ALL_CHANNELS_SORT_STORAGE_KEY, 'name-desc');

        fixture = TestBed.createComponent(AllChannelsViewComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('channels', [
            createChannel('a', 'Alpha', 'https://example.com/a'),
            createChannel('z', 'Zulu', 'https://example.com/z'),
        ]);
        fixture.componentRef.setInput('searchTerm', '');
        fixture.componentRef.setInput('channelEpgMap', new Map<string, null>());
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map<string, string>()
        );
        fixture.componentRef.setInput('progressTick', 0);
        fixture.componentRef.setInput('shouldShowEpg', false);
        fixture.componentRef.setInput('itemSize', 52);
        fixture.componentRef.setInput('showHeader', false);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.all-channels-header')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('.all-channels-divider')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('#all-channels')
        ).not.toBeNull();
        expect(
            component.filteredChannels().map((channel) => channel.name)
        ).toEqual(['Zulu', 'Alpha']);
    });

    it('emits sidebar toggle requests from the inline header action', () => {
        const sidebarToggleRequested = vi.fn();
        component.sidebarToggleRequested.subscribe(sidebarToggleRequested);

        const toggleButton = fixture.nativeElement.querySelector(
            '.all-channels-sidebar-toggle'
        ) as HTMLButtonElement;

        toggleButton.click();

        expect(sidebarToggleRequested).toHaveBeenCalledTimes(1);
    });

    it('stores viewport coordinates for the context menu and opens the dialog for that channel', async () => {
        const openMenuSpy = vi
            .spyOn(component.channelContextMenu(), 'open')
            .mockImplementation(() => undefined);

        component.onChannelContextMenu(primaryChannel, {
            clientX: 144,
            clientY: 188,
        } as MouseEvent);
        await Promise.resolve();

        expect(component.contextMenuChannel()).toBe(primaryChannel);
        expect(openMenuSpy).toHaveBeenCalledWith(
            expect.objectContaining({ clientX: 144, clientY: 188 })
        );

        const copyStreamUrl = vi
            .spyOn(TestBed.inject(ChannelStreamUrlCopier), 'copy')
            .mockResolvedValue(undefined);
        component.copyStreamUrl();
        expect(component.contextMenuChannel()?.url).toBeTruthy();
        expect(copyStreamUrl).toHaveBeenCalledWith(
            component.contextMenuChannel()?.url
        );

        component.openChannelDetails();

        expect(dialog.open).toHaveBeenCalledWith(
            ChannelDetailsDialogComponent,
            expect.objectContaining({
                data: primaryChannel,
                maxWidth: 'calc(100vw - 32px)',
                width: '560px',
            })
        );
    });

    it('keeps the playlist logo when an EPG icon is also available', () => {
        const playlistLogo = 'https://example.com/playlist-logo.png';
        const channel = {
            ...primaryChannel,
            tvg: {
                ...primaryChannel.tvg,
                logo: playlistLogo,
            },
        };

        fixture.componentRef.setInput('channels', [channel]);
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map([[channel.tvg.id, 'https://example.com/epg-logo.png']])
        );
        fixture.detectChanges();

        expect(
            component.getLogoForChannel(component.filteredChannels()[0])
        ).toBe(playlistLogo);
    });

    it('falls back to the EPG icon using tvg-name when tvg-id and playlist logo are missing', () => {
        const channel = {
            ...primaryChannel,
            tvg: {
                ...primaryChannel.tvg,
                id: '',
                logo: '',
                name: 'Guide News',
            },
        };

        fixture.componentRef.setInput('channels', [channel]);
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map([['Guide News', 'https://example.com/guide-news.png']])
        );
        fixture.detectChanges();

        expect(
            component.getLogoForChannel(component.filteredChannels()[0])
        ).toBe('https://example.com/guide-news.png');
    });

    describe('reveal playing channel', () => {
        it('hides the button unless activeChannelUrl matches a channel in the list', () => {
            expect(
                fixture.nativeElement.querySelector(
                    '.all-channels-reveal-button'
                )
            ).toBeNull();

            fixture.componentRef.setInput(
                'activeChannelUrl',
                'https://example.com/missing.m3u8'
            );
            fixture.detectChanges();
            expect(
                fixture.nativeElement.querySelector(
                    '.all-channels-reveal-button'
                )
            ).toBeNull();

            fixture.componentRef.setInput(
                'activeChannelUrl',
                primaryChannel.url
            );
            fixture.detectChanges();
            expect(
                fixture.nativeElement.querySelector(
                    '.all-channels-reveal-button'
                )
            ).not.toBeNull();
        });

        it('preserves a matching search and ignores reveal without an eligible playing channel', () => {
            const clearSearch = vi.fn();
            component.clearSearchRequested.subscribe(clearSearch);
            component.revealPlayingChannel();
            expect(clearSearch).not.toHaveBeenCalled();

            fixture.componentRef.setInput(
                'activeChannelUrl',
                primaryChannel.url
            );
            fixture.componentRef.setInput('searchTerm', 'News');
            fixture.detectChanges();
            component.revealPlayingChannel();
            expect(clearSearch).not.toHaveBeenCalled();
        });

        it('clears search if needed and scrolls the viewport to the playing channel', async () => {
            const secondChannel = createChannel(
                'channel-2',
                'Sports One',
                'https://example.com/sports-one.m3u8'
            );
            const thirdChannel = createChannel(
                'channel-3',
                'Movie One',
                'https://example.com/movie-one.m3u8'
            );
            fixture.componentRef.setInput('channels', [
                primaryChannel,
                secondChannel,
                thirdChannel,
            ]);
            fixture.componentRef.setInput('activeChannelUrl', thirdChannel.url);
            fixture.componentRef.setInput('searchTerm', 'Sports');
            fixture.detectChanges();

            const clearSearch = vi.fn();
            component.clearSearchRequested.subscribe(clearSearch);

            const scrollToIndexSpy = vi
                .spyOn(CdkVirtualScrollViewport.prototype, 'scrollToIndex')
                .mockImplementation(() => undefined);
            const scrollToOffsetSpy = vi
                .spyOn(CdkVirtualScrollViewport.prototype, 'scrollToOffset')
                .mockImplementation(() => undefined);

            try {
                const button = fixture.nativeElement.querySelector(
                    '.all-channels-reveal-button'
                ) as HTMLButtonElement;
                button.click();
                expect(clearSearch).toHaveBeenCalledTimes(1);

                // Clearing the search re-renders the viewport with thirdChannel at index 2
                fixture.componentRef.setInput('searchTerm', '');
                fixture.detectChanges();
                await fixture.whenStable();
                await new Promise((resolve) => setTimeout(resolve, 30));

                expect(
                    scrollToOffsetSpy.mock.calls.length +
                        scrollToIndexSpy.mock.calls.length
                ).toBeGreaterThan(0);
            } finally {
                scrollToOffsetSpy.mockRestore();
                scrollToIndexSpy.mockRestore();
            }
        });
    });

    it('renders the no-visible-groups state when channels are empty without a search term', () => {
        fixture.componentRef.setInput('channels', []);
        fixture.componentRef.setInput('searchTerm', '');
        fixture.detectChanges();

        const stateView = fixture.nativeElement.querySelector(
            '#all-channels app-state-view'
        ) as HTMLElement | null;

        expect(stateView).not.toBeNull();
        expect(stateView?.textContent).toContain('CHANNELS.NO_VISIBLE_GROUPS');
    });
});
