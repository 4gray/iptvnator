import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import {
    MatSlideToggleChange,
    MatSlideToggleModule,
} from '@angular/material/slide-toggle';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
    isLabEnabled,
    LABS_REGISTRY,
    type LabDefinition,
} from '@iptvnator/shared/interfaces';
import { SettingsLabsFacade } from './settings-labs.facade';

/**
 * Settings → Labs: experimental features, each off until switched on here.
 * Acts at once (no save bar). Renders every lab of `LABS_REGISTRY` the same
 * way: what it is, what it needs with a live check of each need, and, while
 * it is on, where to open it and its options page.
 */
@Component({
    selector: 'app-settings-labs-section',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [SettingsLabsFacade],
    imports: [
        MatButtonModule,
        MatIconModule,
        MatSlideToggleModule,
        RouterLink,
        TranslatePipe,
    ],
    templateUrl: './settings-labs-section.component.html',
    styleUrl: './settings-labs-section.component.scss',
})
export class SettingsLabsSectionComponent {
    readonly facade = inject(SettingsLabsFacade);
    readonly labs = LABS_REGISTRY;

    enabled(lab: LabDefinition): boolean {
        return isLabEnabled(this.facade.labs(), lab.id);
    }

    readyCount(lab: LabDefinition): number {
        return lab.requirements.filter((requirement) =>
            this.facade.requirementMet(requirement.id)
        ).length;
    }

    async onToggle(
        lab: LabDefinition,
        event: MatSlideToggleChange
    ): Promise<void> {
        const saved = await this.facade.setLab(lab.id, event.checked);
        // A refused write leaves the switch where the setting really is.
        if (!saved) event.source.checked = this.enabled(lab);
    }
}
