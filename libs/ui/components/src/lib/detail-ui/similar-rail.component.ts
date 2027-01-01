import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
    computed,
    signal,
} from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { DetailRailComponent } from './detail-rail.component';

/** One poster of the "Similar" row. */
export interface SimilarRailItem {
    readonly key: string;
    readonly title: string;
    readonly posterUrl: string | null;
    readonly year: number | null;
    /** The other source the card opens in; absent for the current one. */
    readonly source?: string | null;
}

/**
 * "Similar" row: 140px posters with the title and year. Hosts map their
 * TMDB and cross-portal matches to `SimilarRailItem` and react to clicks.
 * Once a card opens in another source, every card says where it opens.
 */
@Component({
    selector: 'app-similar-rail',
    imports: [DetailRailComponent, TranslateModule],
    templateUrl: './similar-rail.component.html',
    styleUrl: './similar-rail.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SimilarRailComponent {
    readonly title = input.required<string>();
    readonly items = input.required<readonly SimilarRailItem[]>();

    readonly selected = output<SimilarRailItem>();

    readonly showsSources = computed(() =>
        this.items().some((item) => item.source)
    );

    readonly failedPosters = signal<Record<string, true>>({});

    posterFor(item: SimilarRailItem): string | null {
        const url = item.posterUrl;
        return url && !this.failedPosters()[url] ? url : null;
    }

    markFailed(url: string): void {
        this.failedPosters.update((failed) => ({ ...failed, [url]: true }));
    }
}
