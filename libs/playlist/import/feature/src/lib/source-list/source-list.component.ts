import { Clipboard } from '@angular/cdk/clipboard';
import { NgTemplateOutlet } from '@angular/common';
import {
    afterRenderEffect,
    ChangeDetectionStrategy,
    Component,
    computed,
    ElementRef,
    inject,
    input,
    signal,
    viewChild,
    ViewEncapsulation,
} from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatProgressBar } from '@angular/material/progress-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { normalizeDateLocale } from '@iptvnator/pipes';
import { formatSourceDate } from '@iptvnator/playlist/shared/util';
import { maskUrlPasswords } from '../auto-import/mask-url-passwords';
import type { SourceCheck } from './source-check';
import type { SourceListAdd } from './source-list-add';
import type { SourceListRow } from './source-list-rows';

type ListedKind = 'xtream' | 'stalker' | 'm3u-url';

/** Product names, the same in every language. */
const TYPE_LABELS: Record<ListedKind, string> = {
    xtream: 'Xtream',
    stalker: 'Stalker',
    'm3u-url': 'M3U',
};

/**
 * Several sources from one paste: a checklist whose rows carry the result of
 * their check, and after adding, what was stored and what was not. The state
 * lives in `createSourceListAdd`; the buttons are in the dialog footer.
 */
@Component({
    selector: 'app-source-list',
    templateUrl: './source-list.component.html',
    styleUrl: './source-list.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    // Styles Material's checkbox label, which holds the row.
    encapsulation: ViewEncapsulation.None,
    imports: [
        MatButton,
        MatCheckboxModule,
        MatProgressBar,
        NgTemplateOutlet,
        TranslatePipe,
    ],
})
export class SourceListComponent {
    readonly model = input.required<SourceListAdd>();

    private readonly translate = inject(TranslateService);
    private readonly clipboard = inject(Clipboard);
    private readonly resultHeading =
        viewChild<ElementRef<HTMLElement>>('resultHeading');
    readonly copied = signal(false);

    /** "3 Xtream · 3 Stalker · 2 M3U" */
    readonly kinds = computed(() => {
        const count = new Map<string, number>();
        for (const row of this.model().rows()) {
            const label = this.typeLabel(row);
            count.set(label, (count.get(label) ?? 0) + 1);
        }
        return [...count]
            .map(([label, sources]) => `${sources} ${label}`)
            .join(' · ');
    });
    readonly working = computed(() => {
        const checked = this.model()
            .rows()
            .filter((row) => row.check !== null);
        return {
            working: checked.filter((row) => row.check?.verdict === 'ok')
                .length,
            count: checked.length,
        };
    });
    readonly canCheckAgain = computed(() =>
        this.model()
            .rows()
            .some((row) => !row.known && row.check?.verdict !== 'ok')
    );
    /** A playlist is complete once added; an account's catalogue is not. */
    readonly hasCatalogues = computed(() =>
        this.model()
            .added()
            .some((row) => row.candidate.kind !== 'm3u-url')
    );
    readonly percent = computed(() => {
        const { done, total } = this.model().progress();
        return total ? (done / total) * 100 : 0;
    });

    constructor() {
        // The list and the button that was pressed are gone: the result is
        // the next thing to read.
        afterRenderEffect(() =>
            this.resultHeading()?.nativeElement.focus({ preventScroll: false })
        );
    }

    typeLabel(row: SourceListRow): string {
        return TYPE_LABELS[row.candidate.kind as ListedKind];
    }

    /**
     * The account, or the server when the name already carries the account.
     * Never the password.
     */
    detail({ candidate }: SourceListRow): string {
        const account = candidate.macAddress ?? candidate.username;
        const address =
            candidate.url ?? candidate.serverUrl ?? candidate.portalUrl ?? '';
        return account && !candidate.suggestedTitle?.includes(account)
            ? account
            : maskUrlPasswords(address);
    }

    paramsOf(check: SourceCheck): Record<string, unknown> {
        const locale = normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang
        );
        return {
            ...check.params,
            ...(check.dateSeconds
                ? {
                      date: formatSourceDate(
                          check.dateSeconds * 1000,
                          locale,
                          Date.now()
                      ),
                  }
                : {}),
            ...(check.count !== undefined
                ? { count: check.count.toLocaleString(locale) }
                : {}),
        };
    }

    copyNotAdded(): void {
        const lines = this.model()
            .notAdded()
            .map((row) => row.source);
        this.copied.set(this.clipboard.copy(lines.join('\n')));
    }
}
