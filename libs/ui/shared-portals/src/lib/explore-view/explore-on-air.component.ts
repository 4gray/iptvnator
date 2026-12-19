import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { normalizeDateLocale } from '@iptvnator/pipes/date-format';
import {
    exploreAiringLabel,
    isExploreAiringLive,
    type ExploreAiring,
    type ExploreAiringLabel,
    type ExploreAirings,
    type ExploreLink,
    type ExploreNode,
} from '@iptvnator/shared/tmdb-runtime';

interface RelatedAiring {
    node: ExploreNode;
    airing: ExploreAiring;
}

/** Linked titles listed under "Soon on TV from this map". */
const RELATED_LIMIT = 6;

/**
 * Explore's "On air" panel block: when the centre airs in the next 48 h,
 * and which linked titles air soon. Watch plays the channel when a source
 * carries it.
 */
@Component({
    selector: 'app-explore-on-air',
    imports: [MatButtonModule, MatIconModule, TranslatePipe],
    templateUrl: './explore-on-air.component.html',
    styleUrl: './explore-on-air.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExploreOnAirComponent {
    private readonly translate = inject(TranslateService);

    readonly centre = input.required<ExploreNode>();
    readonly links = input<readonly ExploreLink[]>([]);
    readonly airings = input<ExploreAirings>(new Map());
    readonly nowMs = input(0);

    readonly watch = output<ExploreAiring>();
    readonly nodeSelected = output<ExploreNode>();

    readonly centreAirings = computed(
        () => this.airings().get(this.centre().key) ?? []
    );

    readonly related = computed<RelatedAiring[]>(() => {
        const rows: RelatedAiring[] = [];
        for (const link of this.links()) {
            const airing = this.airings().get(link.node.key)?.[0];
            if (airing && !rows.some((row) => row.node.key === link.node.key))
                rows.push({ node: link.node, airing });
        }
        return rows
            .sort((a, b) => a.airing.startMs - b.airing.startMs)
            .slice(0, RELATED_LIMIT);
    });

    label(airing: ExploreAiring): ExploreAiringLabel {
        return exploreAiringLabel(
            airing,
            this.nowMs(),
            // App codes such as "zhtw" or "by" are not BCP 47 tags.
            normalizeDateLocale(this.translate.currentLang)
        );
    }

    isLive(airing: ExploreAiring): boolean {
        return isExploreAiringLive(airing, this.nowMs());
    }
}
