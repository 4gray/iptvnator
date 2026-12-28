import {
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    inject,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatDivider } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import {
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '@iptvnator/ui/components';
import {
    type CatalogLabelFacets,
    type CatalogQuality,
    createCatalogLanguageNames,
    LANGUAGE_NOT_STATED,
    PORTAL_CATALOG_FACADE,
} from '@iptvnator/portal/shared/util';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { moveChipFocus } from './catalog-chip-bar';

const NO_FACETS: CatalogLabelFacets = {
    languages: [],
    notStated: 0,
    qualities: [],
};

/**
 * Language and quality of a movie or series grid as two menu buttons, from
 * the lab "Language and quality labels". They stand in front of the genre
 * chips. "Not stated" is always offered, so a title nobody labelled is never
 * out of reach.
 */
@Component({
    selector: 'app-catalog-label-bar',
    templateUrl: './catalog-label-bar.component.html',
    styleUrl: './catalog-label-bar.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        MatDivider,
        MatIcon,
        MatMenuModule,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        TranslatePipe,
    ],
})
export class CatalogLabelBarComponent {
    private readonly labels = inject(PORTAL_CATALOG_FACADE).labels;
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly translate = inject(TranslateService);
    private readonly languageChange = toSignal(this.translate.onLangChange);

    protected readonly facets = computed(() =>
        this.labels?.enabled() ? this.labels.facets() : NO_FACETS
    );
    protected readonly language = computed(
        () => this.labels?.language() ?? null
    );
    protected readonly quality = computed(() => this.labels?.quality() ?? null);
    /** A "DE | Action" category is all German: nothing to choose there. */
    protected readonly hasLanguageChoice = computed(
        () => this.languages().length > 1
    );
    protected readonly hasQualityChoice = computed(
        () => this.facets().qualities.length > 0
    );
    protected readonly nameOf = computed(() => {
        this.languageChange();
        const names = createCatalogLanguageNames(
            this.translate.currentLang || 'en',
            (key) => this.translate.instant(key)
        );
        const notStated = this.translate.instant('PORTALS.LABELS.NOT_STATED');
        return (key: string): string =>
            key === LANGUAGE_NOT_STATED ? notStated : names(key);
    });
    /** The viewer's languages in their order. */
    private readonly own = computed(() => {
        const { languages } = this.facets();
        return (this.labels?.ownLanguages() ?? [])
            .map((code) => languages.find(({ key }) => key === code))
            .filter((facet) => facet !== undefined);
    });
    protected readonly ownCount = computed(() => this.own().length);
    /** The viewer's own first, "Not stated" last. */
    protected readonly languages = computed(() => {
        const own = this.own();
        const { languages, notStated } = this.facets();
        return [
            ...own,
            ...languages.filter((facet) => !own.includes(facet)),
            ...(notStated > 0
                ? [{ key: LANGUAGE_NOT_STATED, count: notStated }]
                : []),
        ];
    });

    protected setLanguage(language: string | null): void {
        this.labels?.setLanguage(language);
    }

    protected setQuality(quality: CatalogQuality | null): void {
        this.labels?.setQuality(quality);
    }

    protected onKeydown(event: KeyboardEvent): void {
        moveChipFocus(event, this.host.nativeElement, '.label-button');
    }
}
