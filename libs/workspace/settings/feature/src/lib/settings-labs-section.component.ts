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
    LAB_DEFINITIONS,
    type LabDefinition,
} from '@iptvnator/shared/interfaces';
import { LabRequirementsComponent } from './lab-requirements.component';
import { SettingsLabsFacade } from './settings-labs.facade';

/**
 * Settings → Labs: experimental features, each off until switched on here.
 * Renders one card per `LAB_DEFINITIONS` entry and acts at once (no save
 * bar). A lab with options gets its own page in the Labs navigation group
 * while it is on.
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
        RouterLink,
        TranslatePipe,
    ],
    templateUrl: './settings-labs-section.component.html',
    styleUrl: './settings-labs-section.component.scss',
})
export class SettingsLabsSectionComponent {
    readonly facade = inject(SettingsLabsFacade);
    /** The page renders whatever the registry holds. */
    readonly labs = LAB_DEFINITIONS;

    async onToggle(
        lab: LabDefinition,
        event: MatSlideToggleChange
    ): Promise<void> {
        const saved = await this.facade.setEnabled(lab.id, event.checked);
        // A refused write leaves the switch where the setting really is.
        if (!saved) event.source.checked = this.facade.isEnabled(lab.id);
    }
}
