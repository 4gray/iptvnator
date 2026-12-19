import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import {
    isExploreAiringLive,
    type ExploreAirings,
    type ExploreNode,
    type ExploreStartItem,
} from '@iptvnator/services';

/**
 * Explore's start screen: the user's own recently watched titles first,
 * then this week's trending ones. Any card becomes the map's centre.
 */
@Component({
    selector: 'app-explore-start',
    imports: [TranslatePipe],
    templateUrl: './explore-start.component.html',
    styleUrl: './explore-start.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExploreStartComponent {
    readonly history = input<readonly ExploreStartItem[]>([]);
    readonly seeds = input<readonly ExploreNode[]>([]);
    readonly airings = input<ExploreAirings>(new Map());
    readonly nowMs = input(0);

    readonly nodeSelected = output<ExploreNode>();
    readonly historySelected = output<ExploreStartItem>();

    /** Seed card badge: on now, soon, or nothing. */
    onAir(node: ExploreNode): string | null {
        const next = this.airings().get(node.key)?.[0];
        if (!next) return null;
        return isExploreAiringLive(next, this.nowMs())
            ? 'EXPLORE.ON_AIR.BADGE_LIVE'
            : 'EXPLORE.ON_AIR.BADGE_SOON';
    }
}
