import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatTooltip } from '@angular/material/tooltip';
import {
    type CatalogCardLanguage,
    catalogLanguageShortName,
    createCatalogLanguageNames,
} from '@iptvnator/portal/shared/util';
import { TranslateService } from '@ngx-translate/core';

/** More codes than this do not fit under a poster. */
const SHOWN = 2;

/**
 * "DE · EN +2" under a poster: the languages a film's copies are in, the
 * viewer's own first and brighter. The full names are in the tooltip and in
 * the text for screen readers.
 */
@Component({
    selector: 'app-catalog-card-languages',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatTooltip],
    template: `
        <span class="languages" aria-hidden="true" [matTooltip]="description()">
            @for (language of shown(); track language.code) {
                <span [class.own]="language.preferred">{{
                    language.text
                }}</span>
            }
            @if (hidden() > 0) {
                <span class="rest">+{{ hidden() }}</span>
            }
            @if (languages().length > 1) {
                <span class="rest rest--narrow"
                    >+{{ languages().length - 1 }}</span
                >
            }
        </span>
        <span class="visually-hidden">{{ description() }}</span>
    `,
    styles: `
        :host {
            flex-shrink: 0;
        }

        .languages {
            display: flex;
            gap: var(--app-space-1);
            white-space: nowrap;
        }

        .own {
            color: var(--app-on-surface);
            font-weight: 500;
        }

        .rest--narrow {
            display: none;
        }

        /* Beside a year, a rating and a format there is room for one code. */
        @container card-meta (max-width: 170px) {
            .languages > :not(:first-child, .rest--narrow) {
                display: none;
            }

            .rest--narrow {
                display: inline;
            }
        }
    `,
})
export class CatalogCardLanguagesComponent {
    private readonly translate = inject(TranslateService);
    private readonly languageChange = toSignal(this.translate.onLangChange);

    readonly languages = input.required<readonly CatalogCardLanguage[]>();

    protected readonly shown = computed(() => {
        this.languageChange();
        const subtitles = this.translate.instant('PORTALS.LABELS.SUBTITLED');
        return this.languages()
            .slice(0, SHOWN)
            .map((language) => ({
                ...language,
                text: language.subtitles
                    ? `${catalogLanguageShortName(language.code)} (${subtitles})`
                    : catalogLanguageShortName(language.code),
            }));
    });
    protected readonly hidden = computed(
        () => this.languages().length - this.shown().length
    );
    protected readonly description = computed(() => {
        this.languageChange();
        const nameOf = createCatalogLanguageNames(
            this.translate.currentLang || 'en',
            (key) => this.translate.instant(key)
        );
        return this.languages()
            .map(({ code, subtitles }) =>
                subtitles
                    ? this.translate.instant('PORTALS.LABELS.SUBTITLES_IN', {
                          language: nameOf(code),
                      })
                    : nameOf(code)
            )
            .join(', ');
    });
}
