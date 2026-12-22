import {
    ChangeDetectionStrategy,
    Component,
    inject,
    InjectionToken,
    signal,
    type Signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import {
    MatSlideToggleChange,
    MatSlideToggleModule,
} from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    labsForRuntime,
    type LabDefinition,
    type LabId,
} from '@iptvnator/shared/interfaces';
import {
    injectLabRequirements,
    type LabRequirementState,
} from '@iptvnator/workspace/shell/util';
import { LabRequirementsComponent } from './lab-requirements.component';
import { SettingsLabsFacade } from './settings-labs.facade';

/** How the page reads a lab's live requirement statuses. */
export const LAB_REQUIREMENT_READER = new InjectionToken<
    (lab: LabDefinition) => Signal<LabRequirementState[]>
>('LAB_REQUIREMENT_READER', {
    providedIn: 'root',
    factory: () => injectLabRequirements,
});

interface LabReadiness {
    ready: number;
    total: number;
    /** The first required thing that is not ready, if any. */
    blocker: LabRequirementState | null;
    /** A required thing this runtime cannot do: the lab cannot work here. */
    unavailable: boolean;
}

/**
 * Settings → Labs: experimental features, each off until switched on here.
 * Renders one row per lab this runtime offers (`labsForRuntime`) and acts at once (no save
 * bar). A row is compact: what the lab needs is behind its disclosure
 * button, with the count of what is ready left on the row. A lab with
 * options gets its own page in the Labs navigation group while it is on.
 */
@Component({
    selector: 'app-settings-labs-section',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [SettingsLabsFacade],
    imports: [
        LabRequirementsComponent,
        MatButtonModule,
        MatIconModule,
        MatSlideToggleModule,
        MatTooltipModule,
        RouterLink,
        TranslatePipe,
    ],
    templateUrl: './settings-labs-section.component.html',
    styleUrl: './settings-labs-section.component.scss',
})
export class SettingsLabsSectionComponent {
    readonly facade = inject(SettingsLabsFacade);
    /** The registry's labs, without web-only labs on the desktop. */
    readonly labs = labsForRuntime(
        inject(RuntimeCapabilitiesService).isPwa === true
    );
    /** Live requirement statuses, read once per lab for row and details. */
    private readonly readRequirements = inject(LAB_REQUIREMENT_READER);
    readonly requirements = new Map(
        this.labs.map((lab) => [lab.id, this.readRequirements(lab)])
    );
    private readonly expanded = signal<ReadonlySet<LabId>>(new Set());

    isExpanded(id: LabId): boolean {
        return this.expanded().has(id);
    }

    toggleDetails(id: LabId): void {
        this.expanded.update((open) => {
            const next = new Set(open);
            if (!next.delete(id)) next.add(id);
            return next;
        });
    }

    /** What the closed row says about a lab's requirements. */
    readiness(id: LabId): LabReadiness {
        const states = this.requirements.get(id)?.() ?? [];
        const required = states.filter(
            (state) =>
                state.definition.level === 'required' && state.status !== 'ok'
        );
        return {
            ready: states.filter((state) => state.status === 'ok').length,
            total: states.length,
            blocker: required[0] ?? null,
            unavailable: required.some(
                (state) => state.status === 'unavailable'
            ),
        };
    }

    statusKey(state: LabRequirementState): string {
        return `SETTINGS.LABS.REQUIREMENTS.STATUS_${state.status.toUpperCase()}`;
    }

    async onToggle(
        lab: LabDefinition,
        event: MatSlideToggleChange
    ): Promise<void> {
        const saved = await this.facade.setEnabled(lab.id, event.checked);
        // A refused write leaves the switch where the setting really is.
        if (!saved) event.source.checked = this.facade.isEnabled(lab.id);
    }
}
