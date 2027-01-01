import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { registerWorkspaceBack } from '@iptvnator/portal/shared/data-access/workspace-back';
import {
    ActorFilmographyCredit,
    ActorProfile,
} from '@iptvnator/shared/tmdb-runtime';
import { SettingsStore } from '@iptvnator/services';
import {
    TitleResultsComponent,
    TitleResultsScope,
} from '../title-results/title-results.component';

/**
 * One filmography entry as rendered on the actor page. `available` marks a
 * confident catalog match (direct navigation); the rest open the portal
 * search prefilled with the title.
 */
export interface ActorViewItem extends ActorFilmographyCredit {
    available: boolean;
    /** Playlist name shown in the badge (All-portals scope) */
    availableIn?: string;
}

export type ActorViewScope = TitleResultsScope;

@Component({
    selector: 'app-actor-view',
    imports: [
        MatIconModule,
        MatProgressSpinnerModule,
        RouterLink,
        TranslatePipe,
        TitleResultsComponent,
    ],
    templateUrl: './actor-view.component.html',
    styleUrls: ['./actor-view.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActorViewComponent {
    readonly profile = input<ActorProfile | null>(null);
    readonly items = input<ActorViewItem[]>([]);
    readonly isLoading = input(false);
    /** Cross-playlist matching in flight (All-portals scope) */
    readonly isMatching = input(false);
    /** Shows the all/in-library filter (portals with a local catalog) */
    readonly showAvailabilityFilter = input(false);
    /** Shows the this-portal/all-portals scope switch (Electron only) */
    readonly showScopeToggle = input(false);
    readonly scope = input<ActorViewScope>('portal');

    readonly itemClicked = output<ActorViewItem>();
    /** The workspace header's Back on this page. */
    readonly backClicked = output<void>();
    readonly scopeChanged = output<ActorViewScope>();

    private readonly settingsStore = inject(SettingsStore, { optional: true });
    /** Settings → Labs → Explore: the person as a starting point there. */
    readonly exploreQuery = computed(() => {
        const person = this.profile();
        if (!person?.tmdbId) return null;
        if (this.settingsStore?.resolvedLabs?.().explore !== true) return null;
        const node = `person:${person.tmdbId}`;
        return { node, path: node };
    });

    constructor() {
        registerWorkspaceBack({ run: () => this.backClicked.emit() });
    }
}
