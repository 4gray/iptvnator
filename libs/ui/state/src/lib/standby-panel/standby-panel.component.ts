import { DOCUMENT } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    inject,
    input,
    signal,
} from '@angular/core';
import {
    STANDBY_ART_UNITS,
    STANDBY_PEEK_ART,
    standbyRings,
} from '../standby-view/standby-art';

/**
 * The compact Standby Screen (UI guidelines) for a pane that waits for the
 * user's pick, such as the player beside a channel list: a heading and a
 * hint in the top corner, and the mascot peeking over the bottom edge with
 * slow waves from its antenna. A pane too small for the mascot keeps the
 * text only.
 */
@Component({
    selector: 'app-standby-panel',
    template: `
        <div class="standby-panel__mascot" aria-hidden="true">
            <svg
                class="standby-panel__waves"
                [attr.viewBox]="viewBox"
                focusable="false"
            >
                @for (ring of rings; track $index) {
                    <circle
                        class="standby-panel__ring"
                        [attr.cx]="ring.cx"
                        [attr.cy]="ring.cy"
                        [attr.r]="ring.r"
                        [style.animation-duration.s]="ring.period"
                        [style.animation-delay.s]="ring.delay"
                        [style.--standby-ring-rest]="ring.rest"
                    />
                }
            </svg>
            <img
                class="standby-panel__image"
                [src]="art.src"
                alt=""
                width="960"
                height="960"
                decoding="async"
            />
        </div>
        <div class="standby-panel__copy">
            <h2 class="standby-panel__title">{{ heading() }}</h2>
            @if (description(); as description) {
                <p class="standby-panel__description">{{ description }}</p>
            }
        </div>
    `,
    styleUrl: './standby-panel.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        '[class.app-standby-panel--paused]': 'paused()',
        '[style.--standby-panel-edge]': 'edge',
    },
})
export class StandbyPanelComponent {
    private readonly document = inject(DOCUMENT);

    readonly heading = input.required<string>();
    readonly description = input<string | null>(null);

    protected readonly art = STANDBY_PEEK_ART;
    protected readonly viewBox = `0 0 ${STANDBY_ART_UNITS} ${STANDBY_ART_UNITS}`;
    protected readonly rings = standbyRings(STANDBY_PEEK_ART);
    /** The share of the drawing below its hands, hidden under the edge. */
    protected readonly edge =
        (STANDBY_ART_UNITS - STANDBY_PEEK_ART.edge) / STANDBY_ART_UNITS;
    /** Nobody sees a hidden document, so its waves hold still. */
    protected readonly paused = signal(this.document.hidden);

    constructor() {
        const visibility = (): void => this.paused.set(this.document.hidden);
        this.document.addEventListener('visibilitychange', visibility);
        inject(DestroyRef).onDestroy(() =>
            this.document.removeEventListener('visibilitychange', visibility)
        );
    }
}
