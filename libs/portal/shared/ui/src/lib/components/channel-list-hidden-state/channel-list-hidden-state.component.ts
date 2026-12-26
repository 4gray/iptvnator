import { ChangeDetectionStrategy, Component, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { StandbyViewComponent } from '@iptvnator/ui/state';

/**
 * Content-area placeholder for a live layout whose channel rail is collapsed
 * and nothing is playing. It replaces the "select a channel" empty state,
 * which would otherwise ask the user to pick from a list they cannot see,
 * and gives the collapsed state a full-size way back next to the 32px
 * restore chevron. Every live host (M3U player, Xtream/Stalker live layouts,
 * unified live tab) renders this same component so the copy stays identical.
 */
@Component({
    selector: 'app-channel-list-hidden-state',
    imports: [StandbyViewComponent, TranslatePipe],
    template: `
        <app-standby-view
            role="status"
            mascot="channels-hidden"
            [plate]="'PORTALS.SIDEBAR.LIVE_TV' | translate"
            [heading]="'LAYOUT.CHANNELS_LIST_HIDDEN' | translate"
            [description]="'LAYOUT.CHANNELS_LIST_HIDDEN_HINT' | translate"
            [actionLabel]="'LAYOUT.SHOW_CHANNELS_LIST' | translate"
            actionIcon="chevron_right"
            (action)="restore.emit()"
        />
    `,
    styles: `
        :host {
            display: flex;
            flex: 1;
            min-height: 0;
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelListHiddenStateComponent {
    readonly restore = output<void>();
}
