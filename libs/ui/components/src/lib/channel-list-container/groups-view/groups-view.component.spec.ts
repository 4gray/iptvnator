import type { Mock } from 'vitest';
import {
    CdkFixedSizeVirtualScroll,
    CdkVirtualScrollViewport,
} from '@angular/cdk/scrolling';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import { ParentalLockService } from '@iptvnator/services';
import { Channel } from '@iptvnator/shared/interfaces';
import { ChannelStreamUrlCopier } from '../channel-stream-url-copier';
import { ChannelDetailsDialogComponent } from '../channel-details-dialog/channel-details-dialog.component';
import { GroupManagementDialogComponent } from './group-management-dialog/group-management-dialog.component';
import { GroupsViewComponent } from './groups-view.component';

const GROUP_SORT_STORAGE_KEY = 'm3u-groups-sort-mode';
const GROUP_CHANNEL_SORT_STORAGE_KEY = 'm3u-groups-channel-sort-mode';

function createChannel(
    id: string,
    name: string,
    url: string,
    groupTitle: string
): Channel {
    return {
        epgParams: '',
        group: {
            title: groupTitle,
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
            rec: '',
            url: '',
        },
        url,
    } as Channel;
}

describe('GroupsViewComponent', () => {
    let fixture: ComponentFixture<GroupsViewComponent>;
    let component: GroupsViewComponent;
    let dialog: { open: Mock };
    let parentalLock: {
        requestUnlock: Mock;
        ensureLocksReadable: Mock;
        lockedGroupTitles: Mock;
        active: Mock;
    };

    const sportsCenter = createChannel(
        'sports-1',
        'Sports Center',
        'http://example.com/sports-center.m3u8',
        'Sports'
    );
    const matchNight = createChannel(
        'sports-2',
        'Match Night',
        'http://example.com/match-night.m3u8',
        'Sports'
    );
    const worldUpdate = createChannel(
        'news-1',
        'World Update',
        'http://example.com/world-update.m3u8',
        'News'
    );
    const dailyBulletin = createChannel(
        'news-2',
        'Daily Bulletin',
        'http://example.com/daily-bulletin.m3u8',
        'News'
    );
    const movieClassic = createChannel(
        'movies-1',
        'Movie Classic',
        'http://example.com/movie-classic.m3u8',
        'Movies'
    );
    const scienceNow = createChannel(
        'science-1',
        'Science Now',
        'http://example.com/science-now.m3u8',
        'Series'
    );

    const groupedChannels: Record<string, Channel[]> = {
        Movies: [movieClassic],
        News: [worldUpdate, dailyBulletin],
        Series: [scienceNow],
        Sports: [sportsCenter, matchNight],
    };

    beforeAll(() => {
        Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
            configurable: true,
            value: vi.fn(),
            writable: true,
        });
    });

    beforeEach(async () => {
        localStorage.removeItem(GROUP_SORT_STORAGE_KEY);
        localStorage.removeItem(GROUP_CHANNEL_SORT_STORAGE_KEY);

        parentalLock = {
            requestUnlock: vi.fn().mockResolvedValue(true),
            ensureLocksReadable: vi.fn().mockResolvedValue(true),
            lockedGroupTitles: vi.fn(() => ['News']),
            active: vi.fn(() => false),
        };

        dialog = {
            open: vi.fn(),
        };

        await TestBed.configureTestingModule({
            imports: [
                GroupsViewComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: MatDialog,
                    useValue: dialog,
                },
                {
                    provide: ParentalLockService,
                    useValue: parentalLock,
                },
            ],
        }).compileComponents();

        createComponent();
    });

    afterEach(() => {
        fixture.destroy();
        localStorage.removeItem(GROUP_SORT_STORAGE_KEY);
        localStorage.removeItem(GROUP_CHANNEL_SORT_STORAGE_KEY);
    });

    function createComponent(
        overrides: Partial<{
            activeChannelUrl: string | undefined;
            favoriteIds: Set<string>;
            groupedChannels:
                ReadonlyMap<string, Channel[]> | Record<string, Channel[]>;
            hiddenGroupTitles: string[];
            progressTick: number;
            searchTerm: string;
            sidebarWidth: number | null;
            shouldShowEpg: boolean;
        }> = {}
    ): void {
        fixture = TestBed.createComponent(GroupsViewComponent);
        component = fixture.componentInstance;
        setInputs(overrides);
    }

    function setInputs(
        overrides: Partial<{
            activeChannelUrl: string | undefined;
            favoriteIds: Set<string>;
            groupedChannels:
                ReadonlyMap<string, Channel[]> | Record<string, Channel[]>;
            hiddenGroupTitles: string[];
            progressTick: number;
            searchTerm: string;
            sidebarWidth: number | null;
            shouldShowEpg: boolean;
        }> = {}
    ): void {
        fixture.componentRef.setInput(
            'groupedChannels',
            overrides.groupedChannels ?? groupedChannels
        );
        fixture.componentRef.setInput('searchTerm', overrides.searchTerm ?? '');
        fixture.componentRef.setInput('channelEpgMap', new Map<string, null>());
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map<string, string>()
        );
        fixture.componentRef.setInput(
            'progressTick',
            overrides.progressTick ?? 0
        );
        fixture.componentRef.setInput(
            'shouldShowEpg',
            overrides.shouldShowEpg ?? true
        );
        fixture.componentRef.setInput(
            'activeChannelUrl',
            overrides.activeChannelUrl
        );
        fixture.componentRef.setInput(
            'favoriteIds',
            overrides.favoriteIds ?? new Set<string>()
        );
        fixture.componentRef.setInput(
            'hiddenGroupTitles',
            overrides.hiddenGroupTitles ?? []
        );
        fixture.componentRef.setInput(
            'sidebarWidth',
            overrides.sidebarWidth ?? 460
        );
        fixture.detectChanges();
    }

    it('titles the page, or yields to the content that does', () => {
        fixture.detectChanges();
        const title = () =>
            fixture.nativeElement.querySelector(
                '.groups-content-header .category-title'
            ) as HTMLElement;
        expect(title().tagName).toBe('H1');

        fixture.componentRef.setInput('pageHeading', false);
        fixture.detectChanges();
        expect(title().tagName).toBe('H2');
    });

    it('titles a blank group as ungrouped', () => {
        setInputs({
            groupedChannels: {
                '   ': [
                    createChannel(
                        'blank-1',
                        'Blank',
                        'http://example.test/1',
                        '   '
                    ),
                ],
            },
        });
        fixture.detectChanges();

        expect(
            fixture.nativeElement
                .querySelector('.groups-content-header .category-title')
                ?.textContent?.trim()
        ).toBe('CHANNELS.UNGROUPED');
    });

    it('preserves playlist group order by default and sorts A-Z/Z-A with trimmed whitespace', () => {
        setInputs({
            groupedChannels: {
                'Group 10': [sportsCenter],
                '  Beta': [worldUpdate],
                'Group 2': [movieClassic],
                Alpha: [scienceNow],
            },
        });

        expect(component.groupSortMode()).toBe('server');
        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Group 10',
            '  Beta',
            'Group 2',
            'Alpha',
        ]);

        component.setGroupSortMode('name-asc');
        fixture.detectChanges();
        expect(localStorage.getItem(GROUP_SORT_STORAGE_KEY)).toBe('name-asc');
        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Alpha',
            '  Beta',
            'Group 2',
            'Group 10',
        ]);
        const sortBtn = fixture.nativeElement.querySelector(
            '[data-test-id="category-rail-sort"]'
        ) as HTMLElement | null;
        expect(sortBtn?.classList.contains('rail-header__action--active')).toBe(
            true
        );

        component.setGroupSortMode('name-desc');
        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Group 10',
            'Group 2',
            '  Beta',
            'Alpha',
        ]);
    });

    it('preserves playlist order for integer-only group names when grouped in a Map', () => {
        setInputs({
            groupedChannels: new Map<string, Channel[]>([
                ['Sports', [sportsCenter]],
                ['10', [worldUpdate]],
                ['2', [movieClassic]],
            ]),
        });

        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Sports',
            '10',
            '2',
        ]);

        component.setGroupSortMode('name-asc');
        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            '2',
            '10',
            'Sports',
        ]);

        component.setGroupSortMode('name-desc');
        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Sports',
            '10',
            '2',
        ]);
    });

    it('restores a saved group sort mode, ignores invalid values, and respects it in compact mode', () => {
        fixture.destroy();
        localStorage.setItem(GROUP_SORT_STORAGE_KEY, 'name-desc');
        createComponent({
            groupedChannels: {
                'Group 2': [movieClassic],
                'Group 10': [sportsCenter],
                Alpha: [scienceNow],
            },
        });

        expect(component.groupSortMode()).toBe('name-desc');
        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Group 10',
            'Group 2',
            'Alpha',
        ]);

        fixture.componentRef.setInput('compact', true);
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="category-rail-sort"]'
            )
        ).toBeNull();
        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Group 10',
            'Group 2',
            'Alpha',
        ]);

        fixture.destroy();
        localStorage.setItem(GROUP_SORT_STORAGE_KEY, 'invalid');
        createComponent();
        expect(component.groupSortMode()).toBe('server');
    });

    it('defaults to playlist order when no saved sort mode exists', () => {
        expect(component.groupChannelSortMode()).toBe('server');
        expect(component.groupChannelSortLabelKey()).toBe(
            'CHANNELS.SORT_PLAYLIST_ORDER'
        );
    });

    it('keeps the virtual-scroll item size aligned with row EPG density', () => {
        setInputs({ shouldShowEpg: false });

        expect(component.itemSize()).toBe(52);
        expect(
            fixture.debugElement
                .query(By.css('cdk-virtual-scroll-viewport'))
                .injector.get(CdkFixedSizeVirtualScroll).itemSize
        ).toBe(52);

        setInputs({ shouldShowEpg: true });

        expect(component.itemSize()).toBe(68);
        expect(
            fixture.debugElement
                .query(By.css('cdk-virtual-scroll-viewport'))
                .injector.get(CdkFixedSizeVirtualScroll).itemSize
        ).toBe(68);
    });

    it('restores a saved valid sort mode and ignores invalid stored values', () => {
        fixture.destroy();
        localStorage.setItem(GROUP_CHANNEL_SORT_STORAGE_KEY, 'name-asc');
        createComponent();

        expect(component.groupChannelSortMode()).toBe('name-asc');
        expect(component.groupChannelSortLabelKey()).toBe(
            'WORKSPACE.SORT_NAME_ASC'
        );

        fixture.destroy();
        localStorage.setItem(GROUP_CHANNEL_SORT_STORAGE_KEY, 'invalid');
        createComponent();

        expect(component.groupChannelSortMode()).toBe('server');
    });

    it('falls back to an EPG icon for grouped channels without a playlist logo', () => {
        const channelWithoutLogo = {
            ...sportsCenter,
            tvg: {
                ...sportsCenter.tvg,
                logo: '',
            },
        };

        setInputs({
            groupedChannels: {
                Sports: [channelWithoutLogo],
            },
        });
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map([
                [channelWithoutLogo.tvg.id, 'https://example.com/sports.png'],
            ])
        );
        fixture.detectChanges();

        expect(
            component.getLogoForChannel(component.selectedGroupChannels()[0])
        ).toBe('https://example.com/sports.png');
    });

    it('persists sort mode changes', () => {
        component.setGroupChannelSortMode('name-desc');

        expect(component.groupChannelSortMode()).toBe('name-desc');
        expect(localStorage.getItem(GROUP_CHANNEL_SORT_STORAGE_KEY)).toBe(
            'name-desc'
        );
    });

    it('sorts selected group channels by playlist order, name ascending, and name descending', () => {
        const alphaSignal = createChannel(
            'sort-1',
            'Alpha Signal',
            'http://example.com/alpha-signal.m3u8',
            'Sorted'
        );
        const zuluVision = createChannel(
            'sort-2',
            'Zulu Vision',
            'http://example.com/zulu-vision.m3u8',
            'Sorted'
        );
        const middleNews = createChannel(
            'sort-3',
            'Middle News',
            'http://example.com/middle-news.m3u8',
            'Sorted'
        );

        setInputs({
            groupedChannels: {
                Sorted: [zuluVision, alphaSignal, middleNews],
            },
        });

        expect(
            component.selectedGroupChannels().map((channel) => channel.name)
        ).toEqual(['Zulu Vision', 'Alpha Signal', 'Middle News']);

        component.setGroupChannelSortMode('name-asc');
        fixture.detectChanges();
        expect(
            component.selectedGroupChannels().map((channel) => channel.name)
        ).toEqual(['Alpha Signal', 'Middle News', 'Zulu Vision']);

        component.setGroupChannelSortMode('name-desc');
        fixture.detectChanges();
        expect(
            component.selectedGroupChannels().map((channel) => channel.name)
        ).toEqual(['Zulu Vision', 'Middle News', 'Alpha Signal']);
    });

    it('prefers the active channel group for initial selection', () => {
        setInputs({ activeChannelUrl: worldUpdate.url });

        expect(component.selectedGroupKey()).toBe('News');
        expect(component.selectedGroup()?.key).toBe('News');
    });

    it('keeps the first grouped-channel match for duplicate active channel URLs', () => {
        const movieMirror = createChannel(
            'mirror-1',
            'Movie Mirror',
            'http://example.com/shared-stream.m3u8',
            'Movies'
        );
        const sportsMirror = createChannel(
            'mirror-2',
            'Sports Mirror',
            'http://example.com/shared-stream.m3u8',
            'Sports'
        );

        setInputs({
            activeChannelUrl: 'http://example.com/shared-stream.m3u8',
            groupedChannels: {
                Movies: [movieMirror],
                Sports: [sportsMirror],
            },
        });

        expect(component.activeChannelGroupKey()).toBe('Movies');
        expect(component.selectedGroupKey()).toBe('Movies');
    });

    it('reports the shown group for auto-selection and manual clicks', () => {
        const selected: Array<string | null> = [];
        component.selectedGroupChange.subscribe((key) => selected.push(key));

        setInputs({ activeChannelUrl: worldUpdate.url });
        expect(selected).toEqual(['News']);

        component.selectGroup('Movies');
        fixture.detectChanges();
        expect(selected).toEqual(['News', 'Movies']);

        // Re-selecting the shown group is not a change.
        component.selectGroup('Movies');
        fixture.detectChanges();
        expect(selected).toEqual(['News', 'Movies']);
    });

    it('retains a visible manual selection and falls back to the first visible group', () => {
        component.selectGroup('Movies');
        fixture.detectChanges();

        setInputs({
            activeChannelUrl: sportsCenter.url,
            searchTerm: 'movie',
        });
        expect(component.selectedGroupKey()).toBe('Movies');

        setInputs({
            activeChannelUrl: sportsCenter.url,
            searchTerm: 'science',
        });
        expect(component.selectedGroupKey()).toBe('Series');
    });

    it('switches selection to the active channel group when playback changes', () => {
        component.selectGroup('Movies');
        fixture.detectChanges();

        setInputs({ activeChannelUrl: sportsCenter.url });
        expect(component.selectedGroupKey()).toBe('Sports');

        setInputs({ activeChannelUrl: scienceNow.url });
        expect(component.selectedGroupKey()).toBe('Series');
    });

    it('pins the groups rail and leaves the sidebar width alone in compact mode', () => {
        // Inside the 400px fullscreen panel a rail the user once dragged to
        // 320px would leave the channel pane unusable, so the panel instance
        // neither reads nor writes the sidebar's persisted width.
        localStorage.setItem('m3u-groups-nav-width', '320');
        // The rail is sized once, when the resize directive initialises, so
        // the panel instance is created compact from the start — exactly as
        // the container binds it.
        fixture.destroy();
        fixture = TestBed.createComponent(GroupsViewComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('compact', true);
        setInputs();
        const sidebarWidthRequested = vi.fn();
        component.sidebarWidthRequested.subscribe(sidebarWidthRequested);

        const rail = fixture.nativeElement.querySelector(
            'aside.groups-nav-panel'
        ) as HTMLElement;
        expect(rail.classList.contains('groups-nav-panel--compact')).toBe(true);
        expect(rail.style.width).toBe('148px');
        expect(localStorage.getItem('m3u-groups-nav-width')).toBe('320');

        component.onGroupsNavWidthChange(300);
        component.onGroupsNavResizeEnd(300);
        expect(sidebarWidthRequested).not.toHaveBeenCalled();

        localStorage.removeItem('m3u-groups-nav-width');
        localStorage.removeItem('m3u-groups-nav-width-fullscreen');
    });

    it('keeps group selection behavior unchanged when channel sort mode changes', () => {
        component.setGroupChannelSortMode('name-asc');
        component.selectGroup('Movies');
        fixture.detectChanges();

        setInputs({ activeChannelUrl: sportsCenter.url });

        expect(component.selectedGroupKey()).toBe('Sports');
        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Movies',
            'News',
            'Series',
            'Sports',
        ]);
    });

    it('matches group titles as full-group results and channel names as filtered results', () => {
        setInputs({ searchTerm: 'news' });

        expect(component.filteredGroups()).toEqual([
            expect.objectContaining({
                count: 2,
                key: 'News',
                titleMatches: true,
            }),
        ]);
        expect(
            component.selectedGroupChannels().map((channel) => channel.name)
        ).toEqual(['World Update', 'Daily Bulletin']);

        setInputs({ searchTerm: 'update' });

        expect(component.filteredGroups()).toEqual([
            expect.objectContaining({
                count: 1,
                key: 'News',
                titleMatches: false,
            }),
        ]);
        expect(
            component.selectedGroupChannels().map((channel) => channel.name)
        ).toEqual(['World Update']);
    });

    it('filters hidden groups from the rail and selected pane', () => {
        setInputs({
            activeChannelUrl: worldUpdate.url,
            hiddenGroupTitles: ['News', 'Sports'],
        });

        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Movies',
            'Series',
        ]);
        expect(component.selectedGroupKey()).toBe('Movies');
        expect(
            component.selectedGroupChannels().map((channel) => channel.name)
        ).toEqual(['Movie Classic']);
    });

    it('opens the manage-groups dialog with all groups and emits updated hidden titles on save', async () => {
        const hiddenGroupTitlesChanged = vi.fn();
        component.hiddenGroupTitlesChanged.subscribe(hiddenGroupTitlesChanged);
        dialog.open.mockReturnValue({
            afterClosed: () => of({ hiddenGroupTitles: ['News', 'Sports'] }),
        });

        await component.openGroupManagement();

        expect(dialog.open).toHaveBeenCalledWith(
            GroupManagementDialogComponent,
            expect.objectContaining({
                data: expect.objectContaining({
                    hiddenGroupTitles: [],
                    groups: expect.arrayContaining([
                        { key: 'Movies', count: 1 },
                        { key: 'News', count: 2 },
                        { key: 'Series', count: 1 },
                        { key: 'Sports', count: 2 },
                    ]),
                }),
                maxHeight: 'calc(100vh - 32px)',
                maxWidth: 'calc(100vw - 32px)',
                width: '560px',
            })
        );
        expect(hiddenGroupTitlesChanged).toHaveBeenCalledWith([
            'News',
            'Sports',
        ]);
    });

    it('passes groups to manage-groups dialog in the active group sort mode', async () => {
        fixture.componentRef.setInput('managementGroups', [
            { key: 'Group 10', count: 1 },
            { key: 'Group 2', count: 2 },
            { key: 'Alpha', count: 3 },
        ]);
        fixture.detectChanges();
        dialog.open.mockReturnValue({ afterClosed: () => of(undefined) });

        await component.openGroupManagement();
        expect(
            dialog.open.mock.calls[0][1].data.groups.map(
                (g: { key: string }) => g.key
            )
        ).toEqual(['Group 10', 'Group 2', 'Alpha']);

        component.setGroupSortMode('name-asc');
        await component.openGroupManagement();
        expect(
            dialog.open.mock.calls[1][1].data.groups.map(
                (g: { key: string }) => g.key
            )
        ).toEqual(['Alpha', 'Group 2', 'Group 10']);
    });

    it('opens the manage-groups dialog without lock toggles while the lock store is unreadable', async () => {
        fixture.componentRef.setInput('playlistId', 'playlist-a');
        fixture.componentRef.setInput('lockedGroupTitles', []);
        fixture.detectChanges();
        parentalLock.ensureLocksReadable.mockResolvedValue(false);
        dialog.open.mockReturnValue({ afterClosed: () => of(undefined) });

        await component.openGroupManagement();

        const data = dialog.open.mock.calls[0][1].data;
        expect(data.lockedGroupTitles).toBeUndefined();
    });

    it('opens no manage-groups dialog when the session relocked while the store was read', async () => {
        fixture.componentRef.setInput('playlistId', 'playlist-a');
        fixture.componentRef.setInput('lockedGroupTitles', []);
        fixture.detectChanges();
        parentalLock.ensureLocksReadable.mockImplementation(async () => {
            parentalLock.active.mockReturnValue(true);
            return true;
        });

        await component.openGroupManagement();

        expect(dialog.open).not.toHaveBeenCalled();
    });

    it('drops the manage-groups result once another playlist is open', async () => {
        const hiddenGroupTitlesChanged = vi.fn();
        const lockedGroupTitlesChanged = vi.fn();
        component.hiddenGroupTitlesChanged.subscribe(hiddenGroupTitlesChanged);
        component.lockedGroupTitlesChanged.subscribe(lockedGroupTitlesChanged);
        fixture.componentRef.setInput('playlistId', 'playlist-a');
        fixture.componentRef.setInput('lockedGroupTitles', ['News']);
        fixture.detectChanges();
        const closed = new Subject<unknown>();
        dialog.open.mockReturnValue({ afterClosed: () => closed });

        await component.openGroupManagement();
        fixture.componentRef.setInput('playlistId', 'playlist-b');
        closed.next({ hiddenGroupTitles: [], lockedGroupTitles: [] });

        expect(hiddenGroupTitlesChanged).not.toHaveBeenCalled();
        expect(lockedGroupTitlesChanged).not.toHaveBeenCalled();
    });

    it('emits a single-group toggle from the right-click menu (the host asks for the PIN)', () => {
        const groupLockToggled = vi.fn();
        component.groupLockToggled.subscribe(groupLockToggled);
        fixture.componentRef.setInput('lockedGroupTitles', ['News']);
        fixture.detectChanges();
        const event = new MouseEvent('contextmenu', { cancelable: true });

        component.onGroupContextMenu('Sports', event);
        expect(event.defaultPrevented).toBe(true);
        component.onGroupLockToggle(true);
        expect(groupLockToggled).toHaveBeenLastCalledWith({
            groupKey: 'Sports',
            locked: true,
        });

        component.onGroupContextMenu('News', event);
        component.onGroupLockToggle(false);
        expect(groupLockToggled).toHaveBeenLastCalledWith({
            groupKey: 'News',
            locked: false,
        });
        expect(parentalLock.requestUnlock).not.toHaveBeenCalled();
    });

    it('shows the locked-groups row while groups are withheld and unlocks from it', async () => {
        const row = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="groups-locked-row"]'
            ) as HTMLButtonElement | null;
        expect(row()).toBeNull();

        fixture.componentRef.setInput('withheldGroupCount', 2);
        fixture.detectChanges();
        expect(row()).not.toBeNull();

        row()?.click();
        expect(parentalLock.requestUnlock).toHaveBeenCalled();
    });

    it('keeps the rail and its unlock row when every group is withheld', () => {
        fixture.componentRef.setInput('groupedChannels', {});
        fixture.componentRef.setInput('withheldGroupCount', 3);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.groups-view-empty-state')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="groups-locked-row"]'
            )
        ).not.toBeNull();
    });

    it('offers no group lock menu while the feature is off', () => {
        const event = new MouseEvent('contextmenu', { cancelable: true });
        component.onGroupContextMenu('Sports', event);
        expect(event.defaultPrevented).toBe(false);
    });

    it('keeps the manage-groups dialog closed when the parental PIN is refused', async () => {
        // The dialog names every locked group and can rewrite the locks.
        parentalLock.requestUnlock.mockResolvedValueOnce(false);

        await component.openGroupManagement();

        expect(dialog.open).not.toHaveBeenCalled();
    });

    it('drops the selected-group header in compact mode but keeps the groups rail header', () => {
        fixture.componentRef.setInput('showHeader', false);
        fixture.detectChanges();

        expect(component.selectedGroupKey()).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('.groups-content-header')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('app-category-rail-header')
        ).not.toBeNull();
        expect(
            fixture.nativeElement.querySelector('.groups-channels-viewport')
        ).not.toBeNull();
    });

    it('toggles the inline group search from the header action and filters the visible groups', () => {
        const searchButton = fixture.nativeElement.querySelector(
            '[data-test-id="category-rail-search"]'
        ) as HTMLButtonElement;

        searchButton.click();
        fixture.detectChanges();

        const searchInput = fixture.nativeElement.querySelector(
            '.rail-search input'
        ) as HTMLInputElement | null;

        expect(searchInput).not.toBeNull();

        searchInput!.value = 'spo';
        searchInput!.dispatchEvent(new Event('input'));
        fixture.detectChanges();

        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Sports',
        ]);
        expect(component.selectedGroupKey()).toBe('Sports');

        searchButton.click();
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.rail-search input')
        ).toBeNull();
        expect(component.filteredGroups().map((group) => group.key)).toEqual([
            'Movies',
            'News',
            'Series',
            'Sports',
        ]);
    });

    it('emits channel and favorite events from the selected group pane', () => {
        const channelSelected = vi.fn();
        const favoriteToggled = vi.fn();
        const clickEvent = new MouseEvent('click');

        component.channelSelected.subscribe(channelSelected);
        component.favoriteToggled.subscribe(favoriteToggled);

        component.onChannelClick(movieClassic);
        component.onFavoriteToggle(movieClassic, clickEvent);

        expect(channelSelected).toHaveBeenCalledWith(movieClassic);
        expect(favoriteToggled).toHaveBeenCalledWith({
            channel: movieClassic,
            event: clickEvent,
        });
    });

    it('positions the context menu at the viewport click and opens channel details from the selected group pane', async () => {
        const openMenuSpy = vi
            .spyOn(component.channelContextMenu(), 'open')
            .mockImplementation(() => undefined);

        component.onChannelContextMenu(movieClassic, {
            clientX: 212,
            clientY: 264,
        } as MouseEvent);
        await Promise.resolve();

        expect(component.contextMenuChannel()).toBe(movieClassic);
        expect(openMenuSpy).toHaveBeenCalledWith(
            expect.objectContaining({ clientX: 212, clientY: 264 })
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
                data: movieClassic,
                maxWidth: 'calc(100vw - 32px)',
                width: '560px',
            })
        );
    });

    it('emits total sidebar width requests while resizing the groups rail', () => {
        const requested = vi.fn();
        const committed = vi.fn();
        let contentWidth = 252;

        component.sidebarWidthRequested.subscribe(requested);
        component.sidebarWidthRequestEnded.subscribe(committed);

        const contentPanel = fixture.nativeElement.querySelector(
            '.groups-content-panel'
        ) as HTMLElement;

        vi.spyOn(contentPanel, 'getBoundingClientRect').mockImplementation(
            () =>
                ({
                    bottom: 0,
                    height: 0,
                    left: 0,
                    right: 0,
                    top: 0,
                    width: contentWidth,
                    x: 0,
                    y: 0,
                    toJSON: () => ({}),
                }) as DOMRect
        );

        component.onGroupsNavResizeStart();
        contentWidth = 120;

        component.onGroupsNavWidthChange(260);
        component.onGroupsNavResizeEnd(260);

        expect(requested).toHaveBeenCalledWith(512);
        expect(committed).toHaveBeenCalledWith(512);
    });

    it("keeps the enclosing sidebar's padding and border in the widths it requests (UI-67)", () => {
        const requested = vi.fn();
        const committed = vi.fn();
        component.sidebarWidthRequested.subscribe(requested);
        component.sidebarWidthRequestEnded.subscribe(committed);

        const host = fixture.nativeElement as HTMLElement;
        const sidebar = document.createElement('div');
        sidebar.className = 'resizable-element';
        sidebar.style.width = '409px';
        host.parentElement?.appendChild(sidebar);
        sidebar.appendChild(host);
        const rect = (width: number) => () =>
            ({
                width,
                height: 0,
                top: 0,
                left: 0,
                right: width,
                bottom: 0,
                x: 0,
                y: 0,
                toJSON: () => ({}),
            }) as DOMRect;
        vi.spyOn(host, 'getBoundingClientRect').mockImplementation(rect(400));
        const contentPanel = host.querySelector(
            '.groups-content-panel'
        ) as HTMLElement;
        vi.spyOn(contentPanel, 'getBoundingClientRect').mockImplementation(
            rect(160)
        );

        component.onGroupsNavResizeStart();
        component.onGroupsNavWidthChange(250);
        component.onGroupsNavResizeEnd(250);

        // 250px rail + 160px pane + the sidebar's 9px of padding and border.
        expect(requested).toHaveBeenCalledWith(419);
        expect(committed).toHaveBeenCalledWith(419);
        sidebar.remove();
    });

    it('restores the live sidebar width and commits nothing when the rail edge did not move (UI-67)', () => {
        const requested = vi.fn();
        const committed = vi.fn();
        component.sidebarWidthRequested.subscribe(requested);
        component.sidebarWidthRequestEnded.subscribe(committed);
        fixture.componentRef.setInput('sidebarWidth', 600);
        fixture.detectChanges();

        component.onGroupsNavResizeStart();
        component.onGroupsNavWidthChange(340);
        requested.mockClear();
        component.onGroupsNavResizeCancel();

        expect(requested).toHaveBeenCalledWith(600);
        expect(committed).not.toHaveBeenCalled();
    });

    it('keeps the layout visible for searches without matches', () => {
        setInputs({ searchTerm: 'zzz' });

        const layout = fixture.nativeElement.querySelector(
            '.groups-view-layout'
        ) as HTMLElement | null;
        const emptyState = fixture.nativeElement.querySelector(
            '.groups-content-empty-state'
        ) as HTMLElement | null;
        const manageButton = fixture.nativeElement.querySelector(
            '[data-test-id="m3u-manage-groups"]'
        ) as HTMLButtonElement | null;

        expect(layout).not.toBeNull();
        expect(emptyState).not.toBeNull();
        expect(emptyState?.textContent).toContain('CHANNELS.NO_SEARCH_RESULTS');
        expect(manageButton).not.toBeNull();
    });

    it('renders the empty-category state when no grouped channels exist', () => {
        setInputs({ groupedChannels: {} });

        const emptyState = fixture.nativeElement.querySelector(
            '.groups-view-empty-state'
        ) as HTMLElement | null;

        expect(emptyState).not.toBeNull();
        expect(emptyState?.textContent).toContain(
            'PORTALS.ERROR_VIEW.EMPTY_CATEGORY.TITLE'
        );
    });

    describe('groups rail scrolling', () => {
        const scrollToMock = (): Mock =>
            HTMLElement.prototype.scrollTo as unknown as Mock;

        function mockRailGeometry(rowTops: number[]): {
            container: HTMLElement;
            rows: HTMLElement[];
        } {
            const container = fixture.nativeElement.querySelector(
                '.groups-nav-list'
            ) as HTMLElement;
            Object.defineProperties(container, {
                clientHeight: { value: 400 },
                scrollHeight: { value: 3000 },
            });
            container.scrollTop = 500;
            container.getBoundingClientRect = () =>
                new DOMRect(0, 100, 200, 400);
            const rows = Array.from(
                container.querySelectorAll<HTMLElement>('[data-group-key]')
            );
            rows.forEach((row, index) => {
                row.getBoundingClientRect = () =>
                    new DOMRect(0, rowTops[index] ?? 150, 200, 40);
            });
            return { container, rows };
        }

        it('only stops any in-flight scroll when the clicked group is already fully visible', async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            const { rows } = mockRailGeometry([150, 250, 350, 450]);
            scrollToMock().mockClear();

            component.selectGroup(rows[1].dataset['groupKey'] as string);
            fixture.detectChanges();
            await fixture.whenStable();

            expect(scrollToMock()).toHaveBeenCalledWith({
                behavior: 'instant',
                top: 500,
            });
            expect(scrollToMock()).not.toHaveBeenCalledWith(
                expect.objectContaining({ behavior: 'smooth' })
            );
        });

        it('reveals the group again after the selection clears and returns (search with no matches, then cleared)', async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            const { container, rows } = mockRailGeometry([150, 250, 350, 2200]);
            const key = rows[3].dataset['groupKey'] as string;
            scrollToMock().mockClear();

            component.selectGroup(key);
            fixture.detectChanges();
            await fixture.whenStable();
            expect(scrollToMock()).toHaveBeenCalledWith({
                behavior: 'smooth',
                top: 2420,
            });

            // A search with no matches clears the selection and the rows;
            // the rail's scroll position collapses with them.
            scrollToMock().mockClear();
            component.selectedGroupKey.set(null);
            fixture.detectChanges();
            await fixture.whenStable();
            container.scrollTop = 0;

            component.selectGroup(key);
            fixture.detectChanges();
            await fixture.whenStable();

            expect(scrollToMock()).toHaveBeenCalledWith({
                behavior: 'smooth',
                top: 1920,
            });
        });

        it('centres the selected group when it is off-screen', async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            const { rows } = mockRailGeometry([150, 250, 350, 2200]);
            scrollToMock().mockClear();

            component.selectGroup(rows[3].dataset['groupKey'] as string);
            fixture.detectChanges();
            await fixture.whenStable();

            expect(scrollToMock()).toHaveBeenCalledWith({
                behavior: 'smooth',
                top: 2420,
            });
        });
    });

    it('keeps the manage action visible when all groups are hidden', () => {
        setInputs({
            hiddenGroupTitles: ['Movies', 'News', 'Series', 'Sports'],
        });

        const layout = fixture.nativeElement.querySelector(
            '.groups-view-layout'
        ) as HTMLElement | null;
        const emptyState = fixture.nativeElement.querySelector(
            '.groups-content-empty-state'
        ) as HTMLElement | null;
        const manageButton = fixture.nativeElement.querySelector(
            '[data-test-id="m3u-manage-groups"]'
        ) as HTMLButtonElement | null;

        expect(layout).not.toBeNull();
        expect(emptyState?.textContent).toContain('CHANNELS.NO_VISIBLE_GROUPS');
        expect(manageButton).not.toBeNull();
    });

    describe('reveal playing channel', () => {
        it('shows the button only when the playing channel belongs to a visible group', () => {
            expect(
                fixture.nativeElement.querySelector(
                    '.groups-reveal-playing-button'
                )
            ).toBeNull();

            setInputs({ activeChannelUrl: worldUpdate.url });
            expect(
                fixture.nativeElement.querySelector(
                    '.groups-reveal-playing-button'
                )
            ).not.toBeNull();

            setInputs({
                activeChannelUrl: worldUpdate.url,
                hiddenGroupTitles: ['News'],
            });
            expect(
                fixture.nativeElement.querySelector(
                    '.groups-reveal-playing-button'
                )
            ).toBeNull();
        });

        it('switches back to the playing group, clears search filters, and scrolls to the channel', async () => {
            setInputs({ activeChannelUrl: dailyBulletin.url });
            component.selectGroup('Sports');
            fixture.detectChanges();
            expect(component.selectedGroupKey()).toBe('Sports');

            setInputs({
                activeChannelUrl: dailyBulletin.url,
                searchTerm: 'Sports',
            });
            component.isGroupSearchOpen.set(true);
            component.localGroupSearchTerm.set('Sports');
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
                    '.groups-reveal-playing-button'
                ) as HTMLButtonElement;
                button.click();

                expect(clearSearch).toHaveBeenCalledTimes(1);
                expect(component.isGroupSearchOpen()).toBe(false);
                expect(component.localGroupSearchTerm()).toBe('');

                // Simulate intermediate render while router.navigate clears ?q= asynchronously
                fixture.detectChanges();
                await fixture.whenStable();

                setInputs({
                    activeChannelUrl: dailyBulletin.url,
                    searchTerm: '',
                });
                await fixture.whenStable();
                await new Promise((resolve) => setTimeout(resolve, 30));

                expect(component.selectedGroupKey()).toBe('News');
                expect(
                    scrollToOffsetSpy.mock.calls.length +
                        scrollToIndexSpy.mock.calls.length
                ).toBeGreaterThan(0);
            } finally {
                scrollToOffsetSpy.mockRestore();
                scrollToIndexSpy.mockRestore();
            }
        });

        it.each(['', '   '])(
            'closes an empty local group search when revealing (%j)',
            (localSearch) => {
                setInputs({ activeChannelUrl: dailyBulletin.url });
                component.isGroupSearchOpen.set(true);
                component.localGroupSearchTerm.set(localSearch);
                fixture.detectChanges();
                expect(component.isGroupSearchOpen()).toBe(true);

                component.revealPlayingChannel();

                expect(component.isGroupSearchOpen()).toBe(false);
                expect(component.localGroupSearchTerm()).toBe('');
            }
        );

        it('keeps the search term when the target group already matches the playing channel', () => {
            // Both 'Daily Bulletin' (News) and 'Match Night' (Sports) match 'i'.
            setInputs({
                activeChannelUrl: dailyBulletin.url,
                searchTerm: 'i',
            });
            component.selectGroup('Sports');
            fixture.detectChanges();

            const clearSearch = vi.fn();
            component.clearSearchRequested.subscribe(clearSearch);

            const button = fixture.nativeElement.querySelector(
                '.groups-reveal-playing-button'
            ) as HTMLButtonElement;
            button.click();

            expect(clearSearch).not.toHaveBeenCalled();
            expect(component.selectedGroupKey()).toBe('News');
        });
    });
});
