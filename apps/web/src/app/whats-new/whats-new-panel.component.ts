import {
    ChangeDetectionStrategy,
    Component,
    input,
    signal,
} from '@angular/core';
import {
    appVersionChannel,
    compareAppVersions,
    parseAppVersion,
} from '@iptvnator/shared/interfaces';
import { AppConfig as environment } from '../../environments/environment';
import { WhatsNewHostComponent } from './whats-new-host.component';

/** The last minor release (`0.27`) whose card was closed or not needed. */
const WHATS_NEW_SEEN_VERSION_KEY = 'whatsNewSeenVersion';

/**
 * The minor release this start may present: a stable build, newer than the
 * last one dealt with. Nightly builds have no card and leave the mark alone,
 * so the next stable release still presents itself.
 */
export function pendingWhatsNewVersion(
    version: string,
    seen: string | null
): string | null {
    const core = parseAppVersion(version)?.core;
    if (!core || appVersionChannel(version) === 'nightly') return null;
    const minor = `${core[0]}.${core[1]}`;
    const known = seen !== null && parseAppVersion(`${seen}.0`) !== null;
    return known && compareAppVersions(`${minor}.0`, `${seen}.0`) <= 0
        ? null
        : minor;
}

function readSeenVersion(): string | null {
    try {
        return localStorage.getItem(WHATS_NEW_SEEN_VERSION_KEY);
    } catch {
        return null;
    }
}

/**
 * Mounted with the app, so it only compares two version numbers. What decides
 * whether and when the card shows, and the card itself, load on the first
 * start after an update. A chunk that fails to load is not worth a notice:
 * the next start tries again.
 */
@Component({
    selector: 'app-whats-new-panel',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [WhatsNewHostComponent],
    template: `
        @defer (when ready() && pending()) {
            @if (pending()) {
                <app-whats-new-host
                    [version]="version"
                    [blocked]="blocked()"
                    (finished)="finish()"
                />
            }
        }
    `,
})
export class WhatsNewPanelComponent {
    /** The first page is on screen. */
    readonly ready = input.required<boolean>();
    /** Something else holds the corner. */
    readonly blocked = input(false);

    protected readonly version = environment.version;
    protected readonly pending = signal(
        pendingWhatsNewVersion(environment.version, readSeenVersion())
    );

    protected finish(): void {
        const minor = this.pending();
        this.pending.set(null);
        if (!minor) return;
        try {
            localStorage.setItem(WHATS_NEW_SEEN_VERSION_KEY, minor);
        } catch {
            // Storage unavailable: the card stays closed for this session only.
        }
    }
}
