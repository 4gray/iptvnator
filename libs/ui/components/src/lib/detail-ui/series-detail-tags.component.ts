import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import type { ContentCertification } from '@iptvnator/shared/interfaces';
import type { DiscoverFacetNavigation } from '@iptvnator/portal/shared/util';
import { AgeRatingChipComponent } from './age-rating-chip.component';
import { MetaChipComponent } from './meta-chip.component';
import type { createSeriesHeroState } from './series-hero.state';

type SeriesHeroState = ReturnType<typeof createSeriesHeroState>;

/**
 * The hero chip row of a series detail page, shared by Xtream and Stalker:
 * season, status, year, age rating, genres, run time, countries and
 * ratings. Year, genre and country chips open Discover when `discover`
 * can send them somewhere. The host is `display: contents`, so the chips
 * stay direct flex items of the hero's tag row.
 */
@Component({
    selector: 'app-series-detail-tags',
    imports: [AgeRatingChipComponent, MetaChipComponent, TranslatePipe],
    templateUrl: './series-detail-tags.component.html',
    styles: ':host { display: contents; }',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SeriesDetailTagsComponent {
    readonly hero =
        input.required<
            Pick<
                SeriesHeroState,
                | 'seasonChip'
                | 'statusLabel'
                | 'year'
                | 'genreChips'
                | 'countryChips'
            >
        >();
    readonly discover = input.required<DiscoverFacetNavigation>();
    readonly releaseDate = input<string | null | undefined>(null);
    readonly certifications = input<
        readonly ContentCertification[] | undefined
    >();
    readonly runTimeMinutes = input<string | number | null | undefined>(null);
    readonly rating = input<string | number | null | undefined>(null);
    readonly kinopoiskRating = input<string | number | null | undefined>(null);
}
