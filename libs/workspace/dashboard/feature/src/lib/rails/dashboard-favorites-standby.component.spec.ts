import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { DEFAULT_DASHBOARD_RAILS_SETTINGS } from '@iptvnator/shared/interfaces';
import { DashboardFavoritesStandbyComponent } from './dashboard-favorites-standby.component';
import { shouldShowFavoritesStandby } from './dashboard-rail.utils';

describe('DashboardFavoritesStandbyComponent', () => {
    let fixture: ComponentFixture<DashboardFavoritesStandbyComponent>;
    let host: HTMLElement;

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [
                DashboardFavoritesStandbyComponent,
                TranslateModule.forRoot(),
            ],
        });
        fixture = TestBed.createComponent(DashboardFavoritesStandbyComponent);
        host = fixture.nativeElement;
        fixture.detectChanges();
    });

    it('names the rail and says how to fill it', () => {
        expect(host.querySelector('h2')?.textContent?.trim()).toBe(
            'PORTALS.FAVORITES'
        );
        expect(
            host.querySelector('.favorites-standby__hint')?.textContent
        ).toContain('WORKSPACE.DASHBOARD.FAVORITES_EMPTY_HINT');
    });

    it('lights the placeholder hearts in turn, hidden from assistive tech', () => {
        const cards = host.querySelectorAll<HTMLElement>(
            '.favorites-standby__card'
        );
        expect(
            host
                .querySelector('.favorites-standby__cards')
                ?.getAttribute('aria-hidden')
        ).toBe('true');
        expect(cards.length).toBeGreaterThan(3);
        expect(
            Array.from(cards, (card) =>
                card.style.getPropertyValue('--favorites-standby-turn')
            )
        ).toEqual(Array.from(cards, (_, index) => String(index)));
    });

    it('holds the hearts still while the document is hidden', () => {
        const hidden = jest
            .spyOn(document, 'hidden', 'get')
            .mockReturnValue(true);
        document.dispatchEvent(new Event('visibilitychange'));
        fixture.detectChanges();
        expect(host.classList).toContain('favorites-standby--paused');

        hidden.mockReturnValue(false);
        document.dispatchEvent(new Event('visibilitychange'));
        fixture.detectChanges();
        expect(host.classList).not.toContain('favorites-standby--paused');
        hidden.mockRestore();
    });
});

describe('shouldShowFavoritesStandby', () => {
    const rails = DEFAULT_DASHBOARD_RAILS_SETTINGS;

    it('shows once the first load found nothing saved', () => {
        expect(
            shouldShowFavoritesStandby(rails, {
                globalFavoritesLoaded: true,
                favoriteCount: 0,
            })
        ).toBe(true);
    });

    it('waits for the first load and hides with any favorite', () => {
        expect(
            shouldShowFavoritesStandby(rails, {
                globalFavoritesLoaded: false,
                favoriteCount: 0,
            })
        ).toBe(false);
        expect(
            shouldShowFavoritesStandby(rails, {
                globalFavoritesLoaded: true,
                favoriteCount: 1,
            })
        ).toBe(false);
    });

    it('follows either favorites rail and stays away when both are off', () => {
        const loadedEmpty = { globalFavoritesLoaded: true, favoriteCount: 0 };
        expect(
            shouldShowFavoritesStandby(
                { liveFavorites: false, favoriteMoviesAndSeries: true },
                loadedEmpty
            )
        ).toBe(true);
        expect(
            shouldShowFavoritesStandby(
                { liveFavorites: false, favoriteMoviesAndSeries: false },
                loadedEmpty
            )
        ).toBe(false);
    });
});
