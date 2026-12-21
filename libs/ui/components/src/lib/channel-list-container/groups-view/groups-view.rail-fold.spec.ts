import { TestBed, ComponentFixture } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { LiveLayoutSidebarStateService } from '@iptvnator/portal/shared/util';
import { ParentalLockService } from '@iptvnator/services';
import { Channel } from '@iptvnator/shared/interfaces';
import { GroupsViewComponent } from './groups-view.component';

/**
 * The groups rail folds like the Xtream/Stalker categories rail: the channel
 * header's title becomes a dropdown of the same list, and the rail's width
 * goes to the player.
 */
const M3U_SIDEBAR_STATE_STORAGE_KEY = 'live-sidebar-state:m3u';
const GROUPS_NAV_WIDTH_STORAGE_KEY = 'm3u-groups-nav-width';

function channel(id: string, groupTitle: string): Channel {
    return {
        id,
        name: id,
        url: `http://example.com/${id}.m3u8`,
        group: { title: groupTitle },
        http: { origin: '', referrer: '', 'user-agent': '' },
        radio: 'false',
        tvg: { id: '', logo: '', name: id, rec: '', url: '' },
        epgParams: '',
    } as Channel;
}

const groupedChannels: Record<string, Channel[]> = {
    Movies: [channel('movie-1', 'Movies')],
    News: [channel('news-1', 'News'), channel('news-2', 'News')],
    Series: [channel('series-1', 'Series')],
    Sports: [channel('sports-1', 'Sports')],
};

describe('GroupsViewComponent folding the groups rail', () => {
    let fixture: ComponentFixture<GroupsViewComponent>;
    let component: GroupsViewComponent;

    beforeEach(async () => {
        localStorage.removeItem(M3U_SIDEBAR_STATE_STORAGE_KEY);
        localStorage.removeItem(GROUPS_NAV_WIDTH_STORAGE_KEY);
        await TestBed.configureTestingModule({
            imports: [
                GroupsViewComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: MatDialog, useValue: { open: jest.fn() } },
                {
                    provide: ParentalLockService,
                    useValue: {
                        requestUnlock: jest.fn().mockResolvedValue(true),
                        ensureLocksReadable: jest.fn().mockResolvedValue(true),
                        lockedGroupTitles: jest.fn(() => []),
                        active: jest.fn(() => false),
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(GroupsViewComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('groupedChannels', groupedChannels);
        fixture.componentRef.setInput('channelEpgMap', new Map());
        fixture.componentRef.setInput('channelIconMap', new Map());
        fixture.componentRef.setInput('progressTick', 0);
        fixture.componentRef.setInput('shouldShowEpg', false);
        fixture.componentRef.setInput('sidebarWidth', 460);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        localStorage.removeItem(M3U_SIDEBAR_STATE_STORAGE_KEY);
        localStorage.removeItem(GROUPS_NAV_WIDTH_STORAGE_KEY);
        localStorage.removeItem('m3u-groups-sidebar-unfold-delta');
    });

    const query = (selector: string) =>
        fixture.nativeElement.querySelector(selector) as HTMLElement | null;

    function stubRailWidth(width: number): void {
        const rail = query('.groups-nav-panel') as HTMLElement;
        jest.spyOn(rail, 'getBoundingClientRect').mockReturnValue({
            width,
        } as DOMRect);
    }

    it('shows the group title and its bare count on one line', () => {
        const heading = query('.groups-content-header .category-heading');
        expect(
            heading?.querySelector('.category-title')?.textContent
        ).toContain('Movies');
        expect(
            heading?.querySelector('.category-count')?.textContent?.trim()
        ).toBe('1');
    });

    it('folds the rail into a dropdown and gives its width to the player', () => {
        const committed = jest.fn();
        component.sidebarWidthRequestEnded.subscribe(committed);
        stubRailWidth(232);

        query('[data-test-id="m3u-hide-groups"]')?.click();
        fixture.detectChanges();

        expect(query('.groups-nav-panel')).toBeNull();
        expect(query('[data-test-id="m3u-show-groups"]')).not.toBeNull();
        const dropdown = query('[data-test-id="m3u-group-dropdown"]');
        expect(dropdown?.textContent).toContain('Movies');
        expect(dropdown?.getAttribute('aria-expanded')).toBe('false');
        expect(committed).toHaveBeenCalledWith(460 - 232);
        expect(localStorage.getItem(M3U_SIDEBAR_STATE_STORAGE_KEY)).toBe(
            'categories-hidden'
        );
    });

    it('switches groups from the dropdown and closes it', () => {
        stubRailWidth(232);
        query('[data-test-id="m3u-hide-groups"]')?.click();
        fixture.detectChanges();

        query('[data-test-id="m3u-group-dropdown"]')?.click();
        fixture.detectChanges();
        expect(component.isGroupsPopoverOpen()).toBe(true);
        const rows = Array.from(
            document.querySelectorAll<HTMLElement>(
                '.groups-popover .group-nav-item'
            )
        );
        expect(rows.map((row) => row.dataset['groupKey'])).toEqual([
            'Movies',
            'News',
            'Series',
            'Sports',
        ]);

        rows[3].click();
        fixture.detectChanges();

        expect(component.isGroupsPopoverOpen()).toBe(false);
        expect(component.selectedGroupKey()).toBe('Sports');
        expect(document.querySelector('.groups-popover')).toBeNull();
    });

    function stubSidebarWidth(width: number): void {
        const sidebar = document.createElement('div');
        sidebar.className = 'sidebar';
        const host = fixture.nativeElement as HTMLElement;
        host.parentElement?.insertBefore(sidebar, host);
        sidebar.appendChild(host);
        jest.spyOn(sidebar, 'getBoundingClientRect').mockReturnValue({
            width,
        } as DOMRect);
    }

    function unfoldFromPopover(): void {
        query('[data-test-id="m3u-group-dropdown"]')?.click();
        fixture.detectChanges();
        (
            document.querySelector(
                '[data-test-id="m3u-groups-popover-show-panel"]'
            ) as HTMLElement
        ).click();
        fixture.detectChanges();
    }

    it('gives back exactly the width the fold took, from the popover footer', () => {
        const committed = jest.fn();
        stubRailWidth(232);
        query('[data-test-id="m3u-hide-groups"]')?.click();
        fixture.componentRef.setInput('sidebarWidth', 228);
        fixture.detectChanges();
        localStorage.setItem(GROUPS_NAV_WIDTH_STORAGE_KEY, '250');
        component.sidebarWidthRequestEnded.subscribe(committed);

        unfoldFromPopover();

        expect(query('.groups-nav-panel')).not.toBeNull();
        expect(query('[data-test-id="m3u-group-dropdown"]')).toBeNull();
        expect(component.isGroupsPopoverOpen()).toBe(false);
        // The rail rendered at 232px under its CSS cap although 250px is
        // saved: the sidebar gets back what it gave up, not the saved width.
        expect(committed).toHaveBeenCalledWith(460);
        expect(localStorage.getItem(M3U_SIDEBAR_STATE_STORAGE_KEY)).toBe(
            'expanded'
        );
    });

    it('folds from the rendered sidebar width when the viewport caps it', () => {
        const committed = jest.fn();
        component.sidebarWidthRequestEnded.subscribe(committed);
        fixture.componentRef.setInput('sidebarWidth', 600);
        fixture.detectChanges();
        stubSidebarWidth(500);
        stubRailWidth(232);

        query('[data-test-id="m3u-hide-groups"]')?.click();
        fixture.componentRef.setInput('sidebarWidth', 268);
        fixture.detectChanges();
        expect(committed).toHaveBeenLastCalledWith(500 - 232);

        unfoldFromPopover();
        expect(committed).toHaveBeenLastCalledWith(600);
    });

    it('keeps a resize made while folded when unfolding', () => {
        const committed = jest.fn();
        component.sidebarWidthRequestEnded.subscribe(committed);
        stubRailWidth(232);

        query('[data-test-id="m3u-hide-groups"]')?.click();
        fixture.componentRef.setInput('sidebarWidth', 300);
        fixture.detectChanges();

        unfoldFromPopover();
        expect(committed).toHaveBeenLastCalledWith(300 + 232);
    });

    it('keeps the pinned rail in compact mode', () => {
        TestBed.inject(LiveLayoutSidebarStateService).hideCategories('m3u');
        fixture.componentRef.setInput('compact', true);
        fixture.componentRef.setInput('showHeader', false);
        fixture.detectChanges();

        expect(query('.groups-nav-panel')).not.toBeNull();
        expect(query('[data-test-id="m3u-hide-groups"]')).toBeNull();
    });

    it('closes on Escape from any control in the popover, the search first', () => {
        query('[data-test-id="m3u-hide-groups"]')?.click();
        fixture.detectChanges();
        query('[data-test-id="m3u-group-dropdown"]')?.click();
        fixture.detectChanges();

        const escape = (target: Element) =>
            target.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Escape',
                    bubbles: true,
                    cancelable: true,
                })
            );

        (
            document.querySelector(
                '.groups-popover [data-test-id="category-rail-search"]'
            ) as HTMLElement
        ).click();
        fixture.detectChanges();
        escape(
            document.querySelector(
                '.groups-popover .rail-search input'
            ) as Element
        );
        fixture.detectChanges();
        expect(component.isGroupSearchOpen()).toBe(false);
        expect(component.isGroupsPopoverOpen()).toBe(true);

        escape(
            document.querySelector(
                '.groups-popover [data-test-id="m3u-manage-groups"]'
            ) as Element
        );
        fixture.detectChanges();
        expect(component.isGroupsPopoverOpen()).toBe(false);
    });

    it('keeps the way back to the groups when no group matches', () => {
        query('[data-test-id="m3u-hide-groups"]')?.click();
        fixture.detectChanges();
        query('[data-test-id="m3u-group-dropdown"]')?.click();
        fixture.detectChanges();

        component.isGroupSearchOpen.set(true);
        component.localGroupSearchTerm.set('no such group');
        fixture.detectChanges();

        expect(component.selectedGroupKey()).toBeNull();
        expect(query('[data-test-id="m3u-show-groups"]')).not.toBeNull();
        expect(
            query('[data-test-id="m3u-group-dropdown"]')?.textContent
        ).toContain('CHANNELS.GROUPS');
        const input = document.querySelector(
            '.groups-popover .rail-search input'
        ) as HTMLInputElement | null;
        expect(input?.value).toBe('no such group');

        component.closeGroupSearch();
        fixture.detectChanges();
        expect(component.selectedGroupKey()).toBe('Movies');
    });

    describe('without a stored fold', () => {
        function foldWithoutWidth(): void {
            TestBed.inject(LiveLayoutSidebarStateService).hideCategories('m3u');
            fixture.detectChanges();
        }

        it.each([
            ['the saved rail width, clamped', '900', 460 + 320],
            ['the default rail width', null, 460 + 232],
        ])(
            'unfolds by %s',
            (_name, savedNavWidth: string | null, expected: number) => {
                foldWithoutWidth();
                if (savedNavWidth) {
                    localStorage.setItem(
                        GROUPS_NAV_WIDTH_STORAGE_KEY,
                        savedNavWidth
                    );
                }
                const committed = jest.fn();
                component.sidebarWidthRequestEnded.subscribe(committed);

                component.showGroupsRail();

                expect(committed).toHaveBeenCalledWith(expected);
            }
        );

        it('leaves the width alone when the sidebar has none', () => {
            foldWithoutWidth();
            fixture.componentRef.setInput('sidebarWidth', null);
            fixture.detectChanges();
            const committed = jest.fn();
            component.sidebarWidthRequestEnded.subscribe(committed);

            component.showGroupsRail();

            fixture.detectChanges();
            expect(committed).not.toHaveBeenCalled();
            expect(query('.groups-nav-panel')).not.toBeNull();
        });
    });

    it('moves focus to the control that undoes the fold', async () => {
        const nextFrame = () =>
            new Promise((resolve) => requestAnimationFrame(resolve));
        stubRailWidth(232);
        query('[data-test-id="m3u-hide-groups"]')?.click();
        fixture.detectChanges();
        await nextFrame();
        expect(document.activeElement).toBe(
            query('[data-test-id="m3u-show-groups"]')
        );

        query('[data-test-id="m3u-show-groups"]')?.click();
        fixture.detectChanges();
        await nextFrame();
        expect(document.activeElement).toBe(
            query('[data-test-id="m3u-hide-groups"]')
        );
    });

    it('toggles the popover from the dropdown and closes its search on Escape', () => {
        query('[data-test-id="m3u-hide-groups"]')?.click();
        fixture.detectChanges();
        const dropdown = query('[data-test-id="m3u-group-dropdown"]');
        dropdown?.click();
        fixture.detectChanges();
        expect(component.isGroupsPopoverOpen()).toBe(true);

        component.isGroupSearchOpen.set(true);
        fixture.detectChanges();
        // Escape from a row (not the field) closes the search first.
        document
            .querySelector('.groups-popover .group-nav-item')
            ?.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Escape',
                    bubbles: true,
                    cancelable: true,
                })
            );
        expect(component.isGroupSearchOpen()).toBe(false);
        expect(component.isGroupsPopoverOpen()).toBe(true);

        dropdown?.click();
        fixture.detectChanges();
        expect(component.isGroupsPopoverOpen()).toBe(false);
        expect(document.activeElement).toBe(dropdown);
    });
});
