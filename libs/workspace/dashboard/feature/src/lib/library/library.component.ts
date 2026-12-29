import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    ElementRef,
    inject,
    Injector,
    untracked,
    viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { firstValueFrom, map } from 'rxjs';
import { SourceChoiceService } from '@iptvnator/portal/shared/data-access';
import {
    GridListComponent,
    InfiniteScrollDirective,
} from '@iptvnator/portal/shared/ui/catalog-grid';
import {
    buildStalkerDetailNavigationTarget,
    buildXtreamItemLink,
    STALKER_RETURN_BY_HISTORY_STATE_KEY,
    stalkerHandoffIdentityOf,
} from '@iptvnator/portal/shared/util';
import { resolveStalkerArtwork } from '@iptvnator/portal/stalker/client';
import {
    LIBRARY_LANGUAGE_NOT_STATED,
    LIBRARY_ORIGIN_PARAMS,
    libraryStalkerParams,
    type LibraryCard,
    type LibraryCopy,
    type LibraryKind,
    type LibraryQuality,
    type LibrarySort,
} from '@iptvnator/shared/interfaces';
import {
    dialogSize,
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '@iptvnator/ui/components';
import { StateViewComponent } from '@iptvnator/ui/state';
import {
    LibraryCatalogService,
    orderLibraryCopies,
    type LibraryYearSpan,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    LibraryCopiesDialogComponent,
    type LibraryCopiesDialogData,
} from './library-copies-dialog.component';
import { libraryLanguageCaption } from './library-card-labels';
import { libraryLanguageNames } from './library-language-names';
import { LibraryPageState } from './library-page.state';

/** Language chips shown before the rest folds into "More". */
const MAX_LANGUAGE_CHIPS = 5;
const SORTS: readonly LibrarySort[] = ['new', 'title', 'year', 'rating'];
const QUALITIES: readonly LibraryQuality[] = ['4K', 'FHD', 'HD', 'SD'];

type LibraryState = 'unavailable' | 'no-sources' | 'building' | 'ready';

/** The last two years, then every decade back to the 1980s, then the rest. */
function yearSpans(thisYear: number): LibraryYearSpan[] {
    const spans: LibraryYearSpan[] = [{ from: thisYear - 1, to: null }];
    const decade = thisYear - (thisYear % 10);
    for (let from = decade; from >= 1980; from -= 10) {
        spans.push({ from, to: from + 9 });
    }
    spans.push({ from: null, to: 1979 });
    return spans;
}

/**
 * `/workspace/library` (Settings → Labs → Library): the movies and series of
 * every saved Xtream source, and of Stalker sources with a finished local
 * copy, as one catalog, one card per title. A card opens
 * the copy that suits the viewer best, or lists the copies when there are
 * several (docs/architecture/labs.md, "The Library lab").
 */
@Component({
    selector: 'lib-library',
    imports: [
        GridListComponent,
        InfiniteScrollDirective,
        MatButtonModule,
        MatButtonToggleModule,
        MatIcon,
        MatMenuModule,
        MatProgressBarModule,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        StateViewComponent,
        TranslatePipe,
    ],
    providers: [LibraryPageState],
    templateUrl: './library.component.html',
    styleUrl: './library.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LibraryComponent {
    private readonly catalog = inject(LibraryCatalogService);
    private readonly choice = inject(SourceChoiceService);
    private readonly dialog = inject(MatDialog);
    private readonly router = inject(Router);
    private readonly translate = inject(TranslateService);
    private readonly injector = inject(Injector);
    readonly page = inject(LibraryPageState);
    private readonly grid = viewChild(GridListComponent);
    private readonly gridElement = viewChild(GridListComponent, {
        read: ElementRef<HTMLElement>,
    });

    readonly sorts = SORTS;
    readonly qualities = QUALITIES;
    readonly notStated = LIBRARY_LANGUAGE_NOT_STATED;
    readonly yearSpans = yearSpans(new Date().getFullYear());
    readonly syncing = this.catalog.syncing;
    readonly status = this.catalog.status;
    readonly preferences = this.page.preferences;

    private readonly uiLanguage = toSignal(
        this.translate.onLangChange.pipe(map((event) => event.lang)),
        { initialValue: this.translate.currentLang }
    );
    private readonly languageNames = computed(() =>
        libraryLanguageNames(this.uiLanguage() || 'en')
    );

    readonly state = computed<LibraryState>(() => {
        if (!this.catalog.isAvailable) return 'unavailable';
        if (!this.page.sources().length) {
            // Which Stalker sources take part is known after the first step.
            return this.syncing() && !this.status() ? 'building' : 'no-sources';
        }
        return this.status()?.ready === false ? 'building' : 'ready';
    });

    /** Share of the sources already read, for the first build. */
    readonly buildProgress = computed(() => {
        const status = this.status();
        return status?.sources
            ? Math.round((100 * status.checkedSources) / status.sources)
            : 0;
    });

    readonly sourcesOn = computed(
        () => this.page.sources().filter((source) => source.on).length
    );

    readonly allSourcesOn = computed(
        () => this.sourcesOn() === this.page.sources().length
    );

    /** The viewer's languages first, then the most common ones. */
    readonly languageChips = computed(() => {
        const chosen = this.preferences().languages.filter(
            (code) => code !== LIBRARY_LANGUAGE_NOT_STATED
        );
        const counts = new Map(
            (this.page.facets()?.languages ?? []).map((facet) => [
                facet.key,
                facet.count,
            ])
        );
        const codes = [
            ...chosen,
            ...[...counts.keys()].filter((code) => !chosen.includes(code)),
        ];
        const shown = Math.max(MAX_LANGUAGE_CHIPS, chosen.length);
        const chip = (code: string) => ({
            code,
            name: this.languageName(code),
            count: counts.get(code) ?? 0,
            on: chosen.includes(code),
        });
        return {
            chips: codes.slice(0, shown).map(chip),
            more: codes.slice(shown).map(chip),
        };
    });

    readonly genres = computed(() => this.page.facets()?.genres ?? []);

    readonly items = computed(() =>
        this.page.cards().map((card) => {
            const languages = card.languages.map((code) =>
                this.languageName(code)
            );
            const offers = this.offers(card);
            return {
                id: card.key,
                title: card.title,
                poster_url: this.posterUrl(card),
                rating: card.rating ?? undefined,
                year: card.year ?? undefined,
                // Without a language the line would stay empty.
                caption: languages.length
                    ? libraryLanguageCaption(languages)
                    : offers.join(' · '),
                captionHint: languages.join(', '),
                versionFormats: languages.length ? offers : [],
                card,
            };
        })
    );

    constructor() {
        void this.catalog.sync();
        effect(() => {
            const top = this.page.returnTo();
            if (!top || !this.grid()) return;
            untracked(() => {
                this.page.returnTo.set(null);
                this.scrollTo(top);
            });
        });
    }

    /** The grid needs a frame to measure its cards and one to grow. */
    private scrollTo(top: number): void {
        afterNextRender(
            () =>
                requestAnimationFrame(() =>
                    requestAnimationFrame(() =>
                        this.grid()?.restoreScrollPosition(top)
                    )
                ),
            { injector: this.injector }
        );
    }

    languageName(code: string): string {
        return this.languageNames()(code);
    }

    setKind(kind: LibraryKind): void {
        this.page.genre.set(null);
        this.page.update({ kind });
    }

    yearLabel(span: LibraryYearSpan | null): string {
        if (!span) return this.translate.instant('LIBRARY.ANY_YEAR');
        if (span.from && span.to) return `${span.from}–${span.to}`;
        return this.translate.instant(
            span.from ? 'LIBRARY.YEAR_FROM' : 'LIBRARY.YEAR_UNTIL',
            { year: span.from ?? span.to }
        );
    }

    refresh(): void {
        void this.catalog.sync();
    }

    async open(item: unknown): Promise<void> {
        const card = (item as { card?: LibraryCard }).card;
        if (!card) return;
        const copies = orderLibraryCopies(
            await this.catalog.copies(card.key, this.page.filter()),
            this.choice.rankOf({ allowUnreachable: true }),
            this.preferences().languages
        );
        if (copies.length < 2) {
            this.openCopy(card, copies[0]);
            return;
        }
        const data: LibraryCopiesDialogData = {
            title: card.title,
            kind: card.kind,
            copies,
            languageName: (code) => this.languageName(code),
        };
        const chosen = await firstValueFrom(
            this.dialog
                .open<
                    LibraryCopiesDialogComponent,
                    LibraryCopiesDialogData,
                    LibraryCopy
                >(LibraryCopiesDialogComponent, {
                    ...dialogSize('md'),
                    data,
                    autoFocus: 'dialog',
                })
                .afterClosed()
        );
        if (chosen) this.openCopy(card, chosen);
    }

    private posterUrl(card: LibraryCard): string | undefined {
        if (!card.posterPlaylistId) return card.posterUrl ?? undefined;
        return resolveStalkerArtwork(
            this.page.portalUrls().get(card.posterPlaylistId) ?? '',
            card.posterUrl
        );
    }

    private async openStalkerCopy(
        playlistId: string,
        { section, providerId, categoryId }: NonNullable<LibraryCopy['stalker']>
    ): Promise<void> {
        const item = await this.catalog.stalkerItem(
            playlistId,
            section,
            providerId
        );
        if (!item) return;
        const target = buildStalkerDetailNavigationTarget({
            playlistId,
            type: section === 'vod' ? 'movie' : 'series',
            categoryId,
            item,
            returnTo: this.router.url,
        });
        await this.router.navigate(target.link, {
            queryParams: libraryStalkerParams(item),
            state: {
                ...target.state,
                [STALKER_RETURN_BY_HISTORY_STATE_KEY]:
                    stalkerHandoffIdentityOf(item),
            },
        });
    }

    private openCopy(card: LibraryCard, copy: LibraryCopy | undefined): void {
        this.page.keepVisit(this.gridElement()?.nativeElement.scrollTop ?? 0);
        if (copy?.stalker) {
            void this.openStalkerCopy(copy.playlistId, copy.stalker);
            return;
        }
        // A Stalker card whose copies are gone meanwhile leads nowhere.
        if (!copy && !card.xtreamId) return;
        void this.router.navigate(
            buildXtreamItemLink({
                playlistId: copy?.playlistId ?? card.playlistId,
                type: card.kind,
                categoryId: copy?.categoryId,
                itemId: copy?.xtreamId ?? card.xtreamId,
            }),
            { queryParams: LIBRARY_ORIGIN_PARAMS }
        );
    }

    /** "4K" and "3 sources", beside the year and the rating. */
    private offers(card: LibraryCard): string[] {
        const sources =
            card.sources > 1
                ? [
                      this.translate.instant('LIBRARY.CARD_SOURCES', {
                          count: card.sources,
                      }) as string,
                  ]
                : [];
        return [...(card.quality ? [card.quality] : []), ...sources];
    }
}
