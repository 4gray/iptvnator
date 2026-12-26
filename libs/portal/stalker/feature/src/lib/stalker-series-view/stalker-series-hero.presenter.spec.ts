import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import { SettingsStore } from '@iptvnator/services';
import type { CrossPortalSimilarItem } from '@iptvnator/services/cross-portal-similar';
import {
    DETAIL_SIMILAR_SOURCE,
    TrailerDialogService,
} from '@iptvnator/ui/components';
import { StalkerSeriesHeroPresenter } from './stalker-series-hero.presenter';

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
const localCard = { key: 'local', title: 'Night Ferry', posterUrl: null };

describe('StalkerSeriesHeroPresenter similar rail', () => {
    const navigate = jest.fn();
    const host = {
        items: () => [localCard],
        open: jest.fn(),
        openInOtherSource: jest.fn(),
    };

    function create(withHost: boolean): StalkerSeriesHeroPresenter {
        jest.clearAllMocks();
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                StalkerSeriesHeroPresenter,
                {
                    provide: StalkerStore,
                    useValue: { currentPlaylist: signal(null) },
                },
                { provide: SettingsStore, useValue: {} },
                { provide: TrailerDialogService, useValue: {} },
                { provide: Router, useValue: { url: '/from', navigate } },
                ...(withHost
                    ? [{ provide: DETAIL_SIMILAR_SOURCE, useValue: host }]
                    : []),
            ],
        });
        const presenter = TestBed.inject(StalkerSeriesHeroPresenter);
        presenter.bind({
            displayItem: signal(null),
            quickStart: signal(null),
            yearLabel: () => null,
            similarInPortals: signal([other]),
        });
        return presenter;
    }

    it('leaves both kinds of cards to the page that hosts it', () => {
        const presenter = create(true);
        const [local, elsewhere] = presenter.similarRailItems();
        expect(elsewhere.source).toBe('Nova TV');

        presenter.openSimilarRailItem(local);
        expect(host.open).toHaveBeenCalledWith(local);
        presenter.openSimilarRailItem(elsewhere);
        expect(host.openInOtherSource).toHaveBeenCalledWith(match);
        expect(navigate).not.toHaveBeenCalled();
    });

    it('opens the other source itself where no page hosts it', () => {
        const presenter = create(false);
        presenter.openSimilarRailItem(presenter.similarRailItems()[0]);
        expect(navigate).toHaveBeenCalledWith(
            ['/workspace/xtreams', 'nova', 'series', '7', '42'],
            expect.anything()
        );
    });
});
