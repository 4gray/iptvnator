import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslateModule } from '@ngx-translate/core';
import type { LiveChannelCopy } from '@iptvnator/shared/interfaces';
import { liveCopyKey, XtreamLiveBackup } from './xtream-live-backup';

/**
 * Backup stream lab: the button in the guide panel's toolbar that names
 * where the live channel plays from and lists its copies in the other
 * sources. Renders nothing while the channel has no copy.
 */
@Component({
    selector: 'app-xtream-live-sources',
    imports: [MatIconModule, MatMenuModule, MatTooltipModule, TranslateModule],
    templateUrl: './xtream-live-sources.component.html',
    styleUrl: './xtream-live-sources.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class XtreamLiveSourcesComponent {
    protected readonly backup = inject(XtreamLiveBackup);
    protected readonly key = liveCopyKey;

    /** What sets a copy apart, as translation keys. */
    protected notes(copy: LiveChannelCopy): string[] {
        return [
            ...(copy.match === 'similar'
                ? ['PORTALS.LIVE_BACKUP.SIMILAR']
                : []),
            ...(copy.sameServer ? ['PORTALS.LIVE_BACKUP.SAME_PROVIDER'] : []),
        ];
    }
}
