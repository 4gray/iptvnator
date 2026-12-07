import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import {
    MatSlideToggleChange,
    MatSlideToggleModule,
} from '@angular/material/slide-toggle';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { SettingsLabsFacade } from './settings-labs.facade';

/**
 * Settings → Labs: experimental features, each off until switched on here.
 * Acts at once (no save bar). A lab with options gets its own page in the
 * Labs navigation group while it is on.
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

    async onToggleExplore(event: MatSlideToggleChange): Promise<void> {
        const saved = await this.facade.setExplore(event.checked);
        // A refused write leaves the switch where the setting really is.
        if (!saved) event.source.checked = this.facade.labs().explore;
    }
}
