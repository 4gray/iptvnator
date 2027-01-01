import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import { PlaylistsService } from '@iptvnator/services';
import { of, Subject } from 'rxjs';
import { FavoritesButtonComponent } from './stalker-favorites-button.component';

describe('FavoritesButtonComponent', () => {
    let fixture: ComponentFixture<FavoritesButtonComponent>;
    let selectedContentType: ReturnType<typeof signal<'vod' | 'series'>>;
    let addToFavorites: jest.Mock;
    let removeFromFavorites: jest.Mock;
    let getPortalFavorites: jest.Mock;

    beforeEach(async () => {
        selectedContentType = signal<'vod' | 'series'>('series');
        removeFromFavorites = jest.fn();
        getPortalFavorites = jest.fn(() => of([]));
        addToFavorites = jest.fn((_item: unknown, onDone?: () => void) => {
            onDone?.();
        });

        await TestBed.configureTestingModule({
            imports: [
                FavoritesButtonComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: StalkerStore,
                    useValue: {
                        currentPlaylist: signal({ _id: 'stalker-1' }),
                        selectedContentType,
                        addToFavorites,
                        removeFromFavorites,
                    },
                },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPortalFavorites,
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(FavoritesButtonComponent);
    });

    afterEach(() => {
        fixture?.destroy();
    });

    it('preserves VOD-series favorite payload shape from the VOD series view', () => {
        selectedContentType.set('vod');
        fixture.componentRef.setInput('itemId', '1507');
        fixture.componentRef.setInput('item', {
            id: '1507',
            cmd: '/media/file_1507.mpg',
            category_id: '2001',
            is_series: '1',
            info: {
                name: 'VOD Flagged Series',
                movie_image: 'poster.jpg',
            },
        });
        fixture.detectChanges();

        fixture.componentInstance.addToFavorites();

        expect(addToFavorites).toHaveBeenCalledWith(
            expect.objectContaining({
                id: '1507',
                category_id: '2001',
                is_series: true,
                title: 'VOD Flagged Series',
                cover: 'poster.jpg',
            }),
            expect.any(Function)
        );
        expect(addToFavorites.mock.calls[0][0]).not.toHaveProperty('series_id');
    });

    it('preserves embedded VOD series arrays in favorite payloads', () => {
        selectedContentType.set('vod');
        fixture.componentRef.setInput('itemId', '20001');
        fixture.componentRef.setInput('item', {
            id: '20001',
            cmd: '/media/file_20001.mpg',
            category_id: '2001',
            series: [1, 2],
            info: {
                name: 'Embedded Series',
                movie_image: 'embedded.jpg',
            },
        });
        fixture.detectChanges();

        fixture.componentInstance.addToFavorites();

        expect(addToFavorites).toHaveBeenCalledWith(
            expect.objectContaining({
                id: '20001',
                category_id: '2001',
                series: [1, 2],
                title: 'Embedded Series',
                cover: 'embedded.jpg',
            }),
            expect.any(Function)
        );
        expect(addToFavorites.mock.calls[0][0]).not.toHaveProperty('series_id');
    });

    it('writes regular Stalker series favorites with series_id', () => {
        selectedContentType.set('series');
        fixture.componentRef.setInput('itemId', '30001');
        fixture.componentRef.setInput('item', {
            id: '30001',
            cmd: '/media/file_30001.mpg',
            info: {
                name: 'Regular Series',
                movie_image: 'series.jpg',
            },
        });
        fixture.detectChanges();

        fixture.componentInstance.addToFavorites();

        expect(addToFavorites).toHaveBeenCalledWith(
            expect.objectContaining({
                series_id: '30001',
                category_id: 'series',
                title: 'Regular Series',
                cover: 'series.jpg',
            }),
            expect.any(Function)
        );
    });
    it.each([false, true])(
        'retires old membership and refuses clicks while the incoming profile loads (old=%s)',
        (oldMember) => {
            const row = {
                id: '30001',
                favoriteContentType: 'series',
                category_id: 'series',
            };
            const outgoing = new Subject<unknown[]>();
            const incoming = new Subject<unknown[]>();
            getPortalFavorites
                .mockReturnValueOnce(outgoing)
                .mockReturnValueOnce(incoming);
            fixture.componentRef.setInput('itemId', '30001');
            fixture.componentRef.setInput('item', {
                id: '30001',
                name: 'Synthetic series',
            });
            fixture.componentRef.setInput('appearance', 'icon');
            fixture.detectChanges();
            outgoing.next(oldMember ? [row] : []);
            fixture.detectChanges();
            const button = () =>
                fixture.nativeElement.querySelector(
                    '[data-testid="series-favorite-toggle"]'
                ) as HTMLButtonElement;
            expect(button().disabled).toBe(false);
            window.dispatchEvent(new Event('iptvnator-profile-switched'));
            fixture.detectChanges();
            expect(button().disabled).toBe(true);
            fixture.componentInstance.addToFavorites();
            fixture.componentInstance.removeFromFavorites();
            expect(addToFavorites).not.toHaveBeenCalled();
            expect(removeFromFavorites).not.toHaveBeenCalled();
            // A late outgoing read cannot re-enable the heart.
            outgoing.next(oldMember ? [row] : []);
            fixture.detectChanges();
            expect(button().disabled).toBe(true);
            incoming.next(oldMember ? [] : [row]);
            fixture.detectChanges();
            expect(button().disabled).toBe(false);
            button().click();
            expect(
                oldMember ? addToFavorites : removeFromFavorites
            ).toHaveBeenCalledTimes(1);
            expect(
                oldMember ? removeFromFavorites : addToFavorites
            ).not.toHaveBeenCalled();
        }
    );

    it('keeps refused incoming membership unavailable until a successful refresh', () => {
        const incoming = new Subject<unknown[]>();
        getPortalFavorites
            .mockReturnValueOnce(of([]))
            .mockReturnValueOnce(incoming);
        fixture.componentRef.setInput('itemId', '30001');
        fixture.componentRef.setInput('item', {
            id: '30001',
            name: 'Synthetic series',
        });
        fixture.componentRef.setInput('appearance', 'icon');
        fixture.detectChanges();
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        incoming.error(new Error('Synthetic refused projection'));
        fixture.detectChanges();
        const button = () =>
            fixture.nativeElement.querySelector(
                '[data-testid="series-favorite-toggle"]'
            ) as HTMLButtonElement;
        expect(button().disabled).toBe(true);
        window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        fixture.detectChanges();
        expect(button().disabled).toBe(false);
    });
});
