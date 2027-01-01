import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import {
    isExploreAiringLive,
    type ExploreAirings,
    type ExploreNode,
    type ExploreStartPoint,
} from '@iptvnator/shared/tmdb-runtime';

/**
 * Explore's start screen: titles the user watched ("because you watched")
 * first, then this week's trending. Every card opens a map.
 */
@Component({
    selector: 'app-explore-start',
    imports: [MatButtonModule, MatIconModule, TranslatePipe],
    templateUrl: './explore-start.component.html',
    styleUrl: './explore-start.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExploreStartComponent {
    readonly seeds = input<readonly ExploreNode[]>([]);
    readonly startPoints = input<readonly ExploreStartPoint[]>([]);
    readonly airings = input<ExploreAirings>(new Map());
    readonly nowMs = input(0);
    /** Requirements still to set up; 0 hides the notice. */
    readonly setupMissing = input(0);

    readonly nodeSelected = output<ExploreNode>();
    readonly startPointSelected = output<ExploreStartPoint>();
    readonly setupRequested = output<void>();

    /** Seed card badge: on now, soon, or nothing. */
    onAir(node: ExploreNode): string | null {
        const next = this.airings().get(node.key)?.[0];
        if (!next) return null;
        return isExploreAiringLive(next, this.nowMs())
            ? 'EXPLORE.ON_AIR.BADGE_LIVE'
            : 'EXPLORE.ON_AIR.BADGE_SOON';
    }
}
