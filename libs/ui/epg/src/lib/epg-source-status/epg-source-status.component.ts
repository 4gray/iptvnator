import { DatePipe } from '@angular/common';
import {
    Component,
    OnInit,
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
import { TranslatePipe } from '@ngx-translate/core';
import {
    EpgProgressService,
    EpgRuntimeBridgeService,
} from '@iptvnator/epg/data-access';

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
export class EpgSourceStatusComponent implements OnInit {
    readonly url = input.required<string>();

    private readonly epgProgress = inject(EpgProgressService);
    private readonly epgBridge = inject(EpgRuntimeBridgeService);

    private readonly freshnessLoaded = signal(false);
    private readonly isFresh = signal(false);
    readonly oldestProgrammeStart = signal<string | null>(null);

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
        // A completed import can prune or add archive rows, so reread both
        // freshness and the oldest retained programme instead of assuming either.
        effect(() => {
            const progress = this.epgProgress
                .imports()
                .find((item) => item.url === this.url());
            if (progress?.status === 'complete') {
                void this.loadSourceStatus();
            }
        });
    }

    ngOnInit(): void {
        void this.loadSourceStatus();
    }

    private async loadSourceStatus(): Promise<void> {
        if (!this.epgBridge.supportsSourceFreshness) {
            return;
        }
        const url = this.url();
        if (!url) return;

        const result = await this.epgBridge.checkFreshness([url], 12, true);
        this.isFresh.set(result?.freshUrls.includes(url) ?? false);
        this.oldestProgrammeStart.set(
            result?.oldestProgrammeStartByUrl?.[url] ?? null
        );
        this.freshnessLoaded.set(true);
    }
}
