import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ImeInputDirective } from '@iptvnator/ui/components';
import {
    FieldComponent,
    FieldControlDirective,
} from '@iptvnator/ui/components/form-field';
import {
    FOR_YOU_MAX_LIST_TITLES,
    ForYouListsService,
    ForYouPick,
    forYouPickKey,
} from '@iptvnator/workspace/dashboard/data-access';

const SEARCH_DELAY_MS = 300;

/**
 * The top of the For you page's "Based on" panel: the switch between the
 * viewer's own history and their lists, and, for a list, its name and the
 * TMDB search that adds titles to it.
 */
@Component({
    selector: 'lib-for-you-lists',
    imports: [
        FieldComponent,
        FieldControlDirective,
        FormsModule,
        ImeInputDirective,
        MatButtonModule,
        MatIcon,
        TranslatePipe,
    ],
    templateUrl: './for-you-lists.component.html',
    styleUrl: './for-you-lists.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ForYouListsComponent {
    private readonly translate = inject(TranslateService);
    readonly lists = inject(ForYouListsService);

    readonly maxTitles = FOR_YOU_MAX_LIST_TITLES;
    readonly query = signal('');
    readonly searching = signal(false);
    readonly searched = signal(false);
    private readonly found = signal<readonly ForYouPick[]>([]);

    readonly active = this.lists.activeList;
    readonly full = computed(
        () => (this.active()?.titles.length ?? 0) >= FOR_YOU_MAX_LIST_TITLES
    );
    /** Search results the list does not hold yet. */
    readonly results = computed(() => {
        const taken = new Set(
            (this.active()?.titles ?? []).map((pick) => forYouPickKey(pick))
        );
        return this.found().filter((pick) => !taken.has(forYouPickKey(pick)));
    });

    /** Posters that did not load: their rows show the type icon instead. */
    readonly failedPosters = signal<Readonly<Record<string, true>>>({});

    private timer: ReturnType<typeof setTimeout> | null = null;
    private request = 0;

    select(id: string | null): void {
        this.lists.select(id);
        this.setQuery('');
    }

    create(): void {
        this.lists.create(
            this.translate.instant('FOR_YOU.LIST_DEFAULT_NAME', {
                number: this.lists.lists().length + 1,
            })
        );
        this.setQuery('');
    }

    setQuery(value: string): void {
        this.query.set(value);
        if (this.timer) {
            clearTimeout(this.timer);
        }
        const request = ++this.request;
        if (value.trim().length < 2) {
            this.found.set([]);
            this.searching.set(false);
            this.searched.set(false);
            return;
        }
        this.searching.set(true);
        this.timer = setTimeout(
            () => void this.search(value, request),
            SEARCH_DELAY_MS
        );
    }

    add(pick: ForYouPick): void {
        const list = this.active();
        if (list) {
            this.lists.addTitle(list.id, pick);
        }
    }

    private async search(value: string, request: number): Promise<void> {
        const picks = await this.lists
            .search(value)
            .catch((): ForYouPick[] => []);
        if (request === this.request) {
            this.found.set(picks);
            this.searching.set(false);
            this.searched.set(true);
        }
    }

    markPosterFailed(url: string): void {
        this.failedPosters.update((failed) => ({ ...failed, [url]: true }));
    }
}
