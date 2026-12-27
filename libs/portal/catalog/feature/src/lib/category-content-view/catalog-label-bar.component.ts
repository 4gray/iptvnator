import {
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    inject,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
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
import { moveChipFocus, scrollChipBar } from './catalog-chip-bar';

const NO_FACETS: CatalogLabelFacets = {
    languages: [],
    notStated: 0,
    qualities: [],
};

/**
 * Language and quality chips above a movie or series grid, from the lab
 * "Language and quality labels". The viewer's own languages stand in the
 * bar, every other one in its menu, and "Not stated" is always offered, so
 * a title nobody labelled is never out of reach.
 */
@Component({
    selector: 'app-catalog-label-bar',
    templateUrl: './catalog-label-bar.component.html',
    styleUrl: './catalog-label-bar.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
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

    protected readonly notStated = LANGUAGE_NOT_STATED;
    protected readonly onWheel = scrollChipBar;
    protected readonly facets = computed(() =>
        this.labels?.enabled() ? this.labels.facets() : NO_FACETS
    );
    protected readonly language = computed(
        () => this.labels?.language() ?? null
    );
    protected readonly quality = computed(() => this.labels?.quality() ?? null);
    /** One answer for every title is no choice. */
    protected readonly visible = computed(() => {
        const { languages, notStated, qualities } = this.facets();
        return (
            languages.length > 0 &&
            languages.length + Number(notStated > 0) + qualities.length > 1
        );
    });
    protected readonly names = computed(() => {
        this.languageChange();
        return createCatalogLanguageNames(
            this.translate.currentLang || 'en',
            (key) => this.translate.instant(key)
        );
    });
    /** The viewer's languages in their order, and the chosen other one. */
    protected readonly chips = computed(() => {
        const { languages } = this.facets();
        const own = this.labels?.ownLanguages() ?? [];
        const chosen = this.language();
        return (own.includes(chosen ?? '') ? own : own.concat(chosen ?? ''))
            .map((code) => languages.find(({ key }) => key === code))
            .filter((facet) => facet !== undefined);
    });
    protected readonly others = computed(() => {
        const shown = this.chips();
        return this.facets().languages.filter(
            (facet) => !shown.includes(facet)
        );
    });

    protected setLanguage(language: string | null): void {
        // Choosing the selected language again shows every item
        this.labels?.setLanguage(
            language === this.language() ? null : language
        );
    }

    protected setQuality(quality: CatalogQuality): void {
        this.labels?.setQuality(quality === this.quality() ? null : quality);
    }

    protected onKeydown(event: KeyboardEvent): void {
        moveChipFocus(event, this.host.nativeElement, '.label-chip');
    }
}
