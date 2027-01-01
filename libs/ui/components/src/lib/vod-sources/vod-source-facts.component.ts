import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { languageNames } from '@iptvnator/portal/shared/util';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import type { VodSourceDescriptor } from '@iptvnator/shared/interfaces';
import { hasVodSourceValues, vodSourceFacts } from './vod-source-facts.util';

/** Stands in for the value while the sentence around it is translated. */
const VALUE = '\u0000';

interface FactsView {
    key: 'stated' | 'guessed';
    before: string;
    quality: string;
    /** Everything after the quality, its comma included. */
    rest: string;
    after: string;
}

/**
 * A copy in one line of text: "4K, HEVC, MKV · Russian, from the title".
 *
 * What the provider states and what the title suggests never share a phrase,
 * so a guess cannot be read as a fact. Nothing known says exactly that.
 */
@Component({
    selector: 'app-vod-source-facts',
    imports: [TranslatePipe],
    template: `
        @for (part of parts(); track part.key) {
            @if (!$first) {
                <span class="facts__separator" aria-hidden="true">·</span>
            }
            <span [class.facts__guess]="part.key === 'guessed'">
                <span>{{ part.before }}</span>
                <strong>{{ part.quality }}</strong>
                <span>{{ part.rest }}</span>
                <span>{{ part.after }}</span>
            </span>
        } @empty {
            <span class="facts__guess">{{
                'PORTALS.MULTI_SOURCE.NOTHING_KNOWN' | translate
            }}</span>
        }
    `,
    styleUrl: './vod-source-facts.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VodSourceFactsComponent {
    readonly source = input.required<VodSourceDescriptor>();

    private readonly translate = inject(TranslateService);
    private readonly translationTick = injectTranslationTick();

    private readonly languageName = computed(() => {
        this.translationTick();
        return languageNames(this.translate.currentLang || 'en');
    });

    readonly parts = computed<FactsView[]>(() => {
        this.translationTick();
        const facts = vodSourceFacts(this.source());
        const name = this.languageName();
        const [before = '', after = ''] = String(
            this.translate.instant('PORTALS.MULTI_SOURCE.FROM_TITLE', {
                value: VALUE,
            })
        ).split(VALUE);

        return (['stated', 'guessed'] as const)
            .filter((key) => hasVodSourceValues(facts[key]))
            .map((key) => {
                const { quality, values, languages } = facts[key];
                const rest = [...values, ...languages.map(name)].join(', ');
                return {
                    key,
                    before: key === 'guessed' ? before : '',
                    quality: quality ?? '',
                    rest: quality && rest ? `, ${rest}` : rest,
                    after: key === 'guessed' ? after : '',
                };
            });
    });
}
