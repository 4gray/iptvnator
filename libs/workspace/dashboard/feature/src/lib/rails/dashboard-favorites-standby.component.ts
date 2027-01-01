import { DOCUMENT } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    inject,
    signal,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

/** The heart of the placeholder cards, in a 24-unit box. */
const HEART_PATH =
    'M12 20.5s-7.6-4.5-9.6-9.1C1 8 3 4.5 6.6 4.5c2.3 0 4 1.3 5.4 3.2 1.4-1.9 3.1-3.2 5.4-3.2C21 4.5 23 8 21.6 11.4c-2 4.6-9.6 9.1-9.6 9.1z';

/** Placeholder cards; the strip clips the ones a narrow window has no room for. */
const CARD_COUNT = 8;

/**
 * The dashboard's Favorites rail before anything is saved, as a compact
 * Standby Screen (UI guidelines): the rail heading, one hint, and a row of
 * blank cards whose hearts light up in turn. No mascot: the rail sits among
 * other rails.
 */
@Component({
    selector: 'lib-dashboard-favorites-standby',
    template: `
        <section class="rail" data-test-id="dashboard-favorites-standby">
            <header class="rail__header">
                <h2 class="rail__title">
                    {{ 'PORTALS.FAVORITES' | translate }}
                </h2>
            </header>
            <div class="favorites-standby">
                <p class="favorites-standby__hint">
                    {{ 'WORKSPACE.DASHBOARD.FAVORITES_EMPTY_HINT' | translate }}
                </p>
                <ul class="favorites-standby__cards" aria-hidden="true">
                    @for (card of cards; track card) {
                        <li
                            class="favorites-standby__card"
                            [style.--favorites-standby-turn]="card"
                        >
                            <span class="favorites-standby__fill"></span>
                            <span class="favorites-standby__heart">
                                <svg viewBox="0 0 24 24" focusable="false">
                                    <path
                                        class="favorites-standby__heart-line"
                                        [attr.d]="heartPath"
                                    />
                                    <path
                                        class="favorites-standby__heart-fill"
                                        [attr.d]="heartPath"
                                    />
                                </svg>
                            </span>
                        </li>
                    }
                </ul>
            </div>
        </section>
    `,
    styleUrl: './dashboard-favorites-standby.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [TranslatePipe],
    host: {
        '[class.favorites-standby--paused]': 'paused()',
    },
})
export class DashboardFavoritesStandbyComponent {
    private readonly document = inject(DOCUMENT);
    /** Nobody sees a hidden document, so its hearts hold still. */
    protected readonly paused = signal(this.document.hidden);

    protected readonly cards = Array.from(
        { length: CARD_COUNT },
        (_, index) => index
    );
    protected readonly heartPath = HEART_PATH;

    constructor() {
        const visibility = (): void => this.paused.set(this.document.hidden);
        this.document.addEventListener('visibilitychange', visibility);
        inject(DestroyRef).onDestroy(() =>
            this.document.removeEventListener('visibilitychange', visibility)
        );
    }
}
