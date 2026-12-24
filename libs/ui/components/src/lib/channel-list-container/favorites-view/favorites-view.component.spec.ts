import type { Mock } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { Channel } from '@iptvnator/shared/interfaces';
import { ChannelStreamUrlCopier } from '../channel-stream-url-copier';
import { ChannelDetailsDialogComponent } from '../channel-details-dialog/channel-details-dialog.component';
import {
    FAVORITES_VIRTUAL_SCROLL_THRESHOLD,
    FavoritesViewComponent,
} from './favorites-view.component';
import { CdkDragDrop } from '@angular/cdk/drag-drop';
import { CdkVirtualScrollViewport } from '@angular/cdk/scrolling';
import { By } from '@angular/platform-browser';

function createChannel(id: string, name: string, url: string): Channel {
    return {
        id,
        name,
        url,
        group: { title: 'Live' },
        tvg: {
            id,
            name,
            url: '',
            logo: '',
            rec: '',
        },
        http: {
            referrer: '',
            'user-agent': '',
            origin: '',
        },
        radio: 'false',
        epgParams: '',
    };
}

describe('FavoritesViewComponent', () => {
    let fixture: ComponentFixture<FavoritesViewComponent>;
    let component: FavoritesViewComponent;
    let dialog: { open: Mock };

    const primaryChannel = createChannel(
        'channel-1',
        'Favorite One',
        'https://example.com/favorite-one.m3u8'
    );

    beforeEach(async () => {
        dialog = {
            open: vi.fn(),
        };

        await TestBed.configureTestingModule({
            imports: [
                FavoritesViewComponent,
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

        fixture = TestBed.createComponent(FavoritesViewComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('favorites', [primaryChannel]);
        fixture.componentRef.setInput('searchTerm', '');
        fixture.componentRef.setInput('channelEpgMap', new Map<string, null>());
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map<string, string>()
        );
        fixture.componentRef.setInput('progressTick', 0);
        fixture.componentRef.setInput('shouldShowEpg', false);
        fixture.detectChanges();
    });

    it('stores context-menu coordinates and opens channel details for the selected favorite', async () => {
        const openMenuSpy = vi
            .spyOn(component.channelContextMenu(), 'open')
            .mockImplementation(() => undefined);

        component.onChannelContextMenu(primaryChannel, {
            clientX: 88,
            clientY: 132,
        } as MouseEvent);
        await Promise.resolve();

        expect(component.contextMenuChannel()).toBe(primaryChannel);
        expect(openMenuSpy).toHaveBeenCalledWith(
            expect.objectContaining({ clientX: 88, clientY: 132 })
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

    describe('virtual scroll', () => {
        const many = (count: number): Channel[] =>
            Array.from({ length: count }, (_, index) =>
                createChannel(
                    `channel-${index}`,
                    `Synthetic ${index}`,
                    `https://example.com/synthetic-${index}.m3u8`
                )
            );
        const rows = (): number =>
            fixture.nativeElement.querySelectorAll('app-channel-list-item')
                .length;
        const viewport = (): Element | null =>
            fixture.nativeElement.querySelector('cdk-virtual-scroll-viewport');
        const drop = (previousIndex: number, currentIndex: number) =>
            ({ previousIndex, currentIndex }) as CdkDragDrop<Channel[]>;

        afterEach(() =>
            localStorage.removeItem('m3u-channel-list:epg-fast-path')
        );

        it('keeps every row of a short list in the DOM', () => {
            fixture.componentRef.setInput(
                'favorites',
                many(FAVORITES_VIRTUAL_SCROLL_THRESHOLD)
            );
            fixture.detectChanges();

            expect(viewport()).toBeNull();
            expect(rows()).toBe(FAVORITES_VIRTUAL_SCROLL_THRESHOLD);
        });

        it('renders a long list through the virtual viewport', () => {
            fixture.componentRef.setInput('favorites', many(500));
            fixture.detectChanges();

            expect(viewport()).not.toBeNull();
            expect(rows()).toBeLessThan(500);
        });

        it('maps drop indices from the rendered window to the full list', () => {
            const favorites = many(500);
            fixture.componentRef.setInput('favorites', favorites);
            fixture.detectChanges();
            const range = vi
                .spyOn(CdkVirtualScrollViewportRef(), 'getRenderedRange')
                .mockReturnValue({ start: 120, end: 140 });
            const reordered = vi.fn();
            component.favoritesReordered.subscribe(reordered);

            component.onDragStarted();
            component.onDrop(drop(2, 5));

            const order: string[] = reordered.mock.calls[0][0];
            expect(order[125]).toBe(favorites[122].url);
            expect(order[122]).toBe(favorites[123].url);
            range.mockRestore();
        });

        it('locks viewport scrolling for the length of a drag', () => {
            fixture.componentRef.setInput('favorites', many(500));
            fixture.detectChanges();

            component.onDragStarted();
            fixture.detectChanges();
            expect(viewport()?.classList).toContain('scroll-viewport--locked');

            component.onDragEnded();
            fixture.detectChanges();
            expect(viewport()?.classList).not.toContain(
                'scroll-viewport--locked'
            );
        });

        it('ignores a drop when the rendered window moved during the drag', () => {
            fixture.componentRef.setInput('favorites', many(500));
            fixture.detectChanges();
            const range = vi
                .spyOn(CdkVirtualScrollViewportRef(), 'getRenderedRange')
                .mockReturnValueOnce({ start: 120, end: 140 })
                .mockReturnValueOnce({ start: 118, end: 138 });
            const reordered = vi.fn();
            component.favoritesReordered.subscribe(reordered);

            component.onDragStarted();
            component.onDrop(drop(2, 4));

            expect(reordered).not.toHaveBeenCalled();
            range.mockRestore();
        });

        it('keeps the plain list behind the fast-path kill switch', () => {
            localStorage.setItem('m3u-channel-list:epg-fast-path', 'off');
            fixture = TestBed.createComponent(FavoritesViewComponent);
            fixture.componentRef.setInput('favorites', many(200));
            fixture.componentRef.setInput('channelEpgMap', new Map());
            fixture.componentRef.setInput('channelIconMap', new Map());
            fixture.componentRef.setInput('progressTick', 0);
            fixture.componentRef.setInput('shouldShowEpg', false);
            fixture.detectChanges();

            expect(viewport()).toBeNull();
            expect(rows()).toBe(200);
        });

        function CdkVirtualScrollViewportRef(): CdkVirtualScrollViewport {
            return fixture.debugElement
                .query(By.directive(CdkVirtualScrollViewport))
                .injector.get(CdkVirtualScrollViewport);
        }
    });

    it('marks hidden channels and offers to show them again', () => {
        const toggle = vi.fn();
        Object.assign(component.hiding, { isHidden: () => true, toggle });
        fixture.componentRef.setInput('playlistId', 'source-1');
        component.contextMenuChannel.set(primaryChannel);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('[data-test-id="hidden-badge"]')
        ).not.toBeNull();
        const menu = component.channelContextMenu();
        expect([menu.showHide(), menu.showUnhide()]).toEqual([false, true]);

        menu.unhide.emit();
        expect(toggle).toHaveBeenCalledWith('source-1', primaryChannel);
    });
});
