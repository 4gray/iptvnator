import { DatePipe } from '@angular/common';
import {
    Component,
    computed,
    effect,
    inject,
    input,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    EpgProgressService,
    EpgRuntimeBridgeService,
} from '@iptvnator/epg/data-access';
import { normalizeDateLocale } from '@iptvnator/pipes';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';

type BadgeStatus =
    'loading' | 'queued' | 'fresh' | 'stale' | 'error' | 'unknown';

@Component({
    selector: 'app-epg-source-status',
    standalone: true,
    imports: [
        DatePipe,
        MatIconModule,
        MatProgressSpinnerModule,
        MatTooltipModule,
        TranslatePipe,
    ],
    templateUrl: './epg-source-status.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './epg-source-status.component.scss',
})
export class EpgSourceStatusComponent {
    readonly url = input.required<string>();

    private readonly epgProgress = inject(EpgProgressService);
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();

    readonly currentLocale = computed(() => {
        this.languageTick();
        return normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang
        );
    });

    private readonly freshnessLoaded = signal(false);
    private readonly isFresh = signal(false);
    readonly oldestProgrammeStart = signal<string | null>(null);

    private observedUrl: string | null = null;
    private observedClearRevision: number | null = null;
    private completedImportKey: string | null = null;
    private loadVersion = 0;

    readonly status = computed<BadgeStatus>(() => {
        const progress = this.epgProgress
            .imports()
            .find((item) => item.url === this.url());

        if (progress) {
            if (progress.status === 'loading') return 'loading';
            if (progress.status === 'queued') return 'queued';
            if (progress.status === 'error') return 'error';
            if (progress.status === 'complete') return 'fresh';
        }

        if (!this.freshnessLoaded()) return 'unknown';
        return this.isFresh() ? 'fresh' : 'stale';
    });

    readonly errorMessage = computed(
        () =>
            this.epgProgress.imports().find((item) => item.url === this.url())
                ?.error
    );

    constructor() {
        effect(() => {
            const url = this.url();
            const clearRevision = this.epgBridge.clearRevision();
            const progress = this.epgProgress
                .imports()
                .find((item) => item.url === url);
            const completionKey =
                progress?.status === 'complete'
                    ? `${url}:${progress.generation ?? 0}:${progress.importId ?? 0}`
                    : null;
            let reload = false;

            if (this.observedClearRevision === null) {
                this.observedClearRevision = clearRevision;
            }
            if (url !== this.observedUrl) {
                this.observedUrl = url;
                this.completedImportKey = null;
                this.resetSourceStatus();
                reload = true;
            }
            if (clearRevision !== this.observedClearRevision) {
                this.observedClearRevision = clearRevision;
                this.completedImportKey = null;
                this.resetSourceStatus();
                reload = true;
            }

            if (!completionKey) {
                this.completedImportKey = null;
            } else if (completionKey !== this.completedImportKey) {
                // A completed import can prune or add archive rows, but progress
                // updates for other imports must not repeat this source's scan.
                this.completedImportKey = completionKey;
                reload = true;
            }
            if (reload) void this.loadSourceStatus();
        });
    }

    private resetSourceStatus(): void {
        this.loadVersion += 1;
        this.freshnessLoaded.set(false);
        this.isFresh.set(false);
        this.oldestProgrammeStart.set(null);
    }

    private async loadSourceStatus(): Promise<void> {
        if (!this.epgBridge.supportsSourceFreshness) {
            return;
        }
        const url = this.url();
        if (!url) return;
        const version = ++this.loadVersion;

        const result = await this.epgBridge.checkFreshness([url], 12, true);
        if (version !== this.loadVersion || url !== this.url()) return;
        this.isFresh.set(result?.freshUrls.includes(url) ?? false);
        this.oldestProgrammeStart.set(
            result?.oldestProgrammeStartByUrl?.[url] ?? null
        );
        this.freshnessLoaded.set(true);
    }
}
