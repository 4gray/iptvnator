import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    Injector,
    input,
    runInInjectionContext,
    type Signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import type { LabDefinition } from '@iptvnator/shared/interfaces';
import {
    injectLabRequirements,
    type LabRequirementState,
    type LabRequirementStatus,
} from '@iptvnator/workspace/shell/util';

const STATUS_ICONS: Record<LabRequirementStatus, string> = {
    ok: 'check_circle',
    partial: 'adjust',
    missing: 'radio_button_unchecked',
    unavailable: 'block',
};

/**
 * "To get the most out of it": a lab's requirements with their live status
 * and a link to where each is set up. Shown on the lab's card and on its
 * options page.
 */
@Component({
    selector: 'app-lab-requirements',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatButtonModule, MatIconModule, RouterLink, TranslatePipe],
    templateUrl: './lab-requirements.component.html',
    styleUrl: './lab-requirements.component.scss',
})
export class LabRequirementsComponent {
    private readonly injector = inject(Injector);

    readonly lab = input.required<LabDefinition>();
    /** Statuses the host already reads, so the checks do not run twice. */
    readonly states = input<Signal<LabRequirementState[]>>();

    /** The checks inject their sources, once per lab. */
    private readonly ownStates = computed(
        () =>
            this.states() ??
            runInInjectionContext(this.injector, () =>
                injectLabRequirements(this.lab())
            )
    );
    readonly items = computed(() => this.ownStates()());
    readonly ready = computed(
        () => this.items().filter((item) => item.status === 'ok').length
    );

    icon(status: LabRequirementStatus): string {
        return STATUS_ICONS[status];
    }

    statusKey(status: LabRequirementStatus): string {
        return `SETTINGS.LABS.REQUIREMENTS.STATUS_${status.toUpperCase()}`;
    }

    /** A link helps only where the user can still change the outcome. */
    canSetUp(status: LabRequirementStatus): boolean {
        return status === 'missing' || status === 'partial';
    }
}
