import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { SettingsStore } from '@iptvnator/services';
import type { CrossPortalSimilarItem } from '@iptvnator/services/cross-portal-similar';
import { TrailerDialogService } from '@iptvnator/ui/components';
import { SerialDetailsHeroPresenter } from './serial-details-hero.presenter';

describe('SerialDetailsHeroPresenter similar rail', () => {
    it('opens a card of another source as that source, not as a local title', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                SerialDetailsHeroPresenter,
                {
                    provide: XtreamStore,
                    useValue: { currentPlaylist: signal(null) },
                },
                { provide: SettingsStore, useValue: {} },
                { provide: TrailerDialogService, useValue: {} },
            ],
        });
        const match = {
            queryTitle: 'Glass Coast',
            playlistId: 'nova',
            playlistName: 'Nova TV',
            categoryId: 7,
            xtreamId: 42,
            type: 'series' as const,
            trailingYear: null,
        };
        const other: CrossPortalSimilarItem = {
            title: 'Glass Coast',
            posterUrl: null,
            year: null,
            match,
            candidates: [match],
        };
        const openSimilar = jest.fn();
        const openSimilarInPortals = jest.fn();
        const presenter = TestBed.inject(SerialDetailsHeroPresenter);
        presenter.bind({
            selectedItem: signal(null),
            quickStart: signal(null),
            yearLabel: () => null,
            similarItems: signal([]),
            similarInPortals: signal([other]),
            openSimilar,
            openSimilarInPortals,
        });

        const [card] = presenter.similarRailItems();
        expect(card.source).toBe('Nova TV');
        presenter.openSimilarRailItem(card);
        expect(openSimilarInPortals).toHaveBeenCalledWith(other);
        expect(openSimilar).not.toHaveBeenCalled();
    });
});
