import {
    ChangeDetectionStrategy,
    Component,
    computed,
    input,
    output,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import type { TitleInSource } from '@iptvnator/portal/shared/data-access';
import type {
    CatalogTitleMatch,
    SourceStatus,
} from '@iptvnator/shared/interfaces';

/** The words the Sources page uses for one source's check result. */
function statusKey({ reachability, reason, pending }: SourceStatus): string {
    if (reachability === 'ok') {
        return 'SOURCE_HEALTH.REASON.available';
    }
    if (reachability === 'checking' || pending) {
        return 'SOURCE_HEALTH.REASON.checking';
    }
    return `SOURCE_HEALTH.REASON.${reachability === 'unknown' ? 'unknown' : (reason ?? 'network')}`;
}

/**
 * The other sources that hold a title whose own source failed, each a
 * button that opens the title there. Renders nothing without one.
 */
@Component({
    selector: 'app-title-other-sources',
    imports: [TranslatePipe],
    templateUrl: './title-other-sources.component.html',
    styleUrl: './title-other-sources.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TitleOtherSourcesComponent {
    readonly title = input.required<string>();
    readonly sources = input.required<readonly TitleInSource[]>();
    readonly selected = output<CatalogTitleMatch>();

    protected readonly rows = computed(() =>
        this.sources().map(({ match, status }) => ({
            match,
            reachability: status.reachability,
            statusKey: statusKey(status),
        }))
    );
}
