import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import {
    MatSlideToggleChange,
    MatSlideToggleModule,
} from '@angular/material/slide-toggle';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
    EXPLORE_MAX_LINKS_OPTIONS,
    ExploreMaxLinks,
} from '@iptvnator/shared/interfaces';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import { SettingsLabsFacade } from './settings-labs.facade';

/**
 * Settings → Labs → Explore: the lab's own options. The page exists only
 * while the lab is on; it writes at once, like the Labs page.
 */
@Component({
    selector: 'app-settings-explore-section',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [SettingsLabsFacade, provideFormFieldDefaults()],
    imports: [
        MatButtonModule,
        MatFormFieldModule,
        MatIconModule,
        MatSelectModule,
        MatSlideToggleModule,
        RouterLink,
        TranslatePipe,
    ],
    templateUrl: './settings-explore-section.component.html',
    styles: [':host { display: contents; }'],
})
export class SettingsExploreSectionComponent {
    readonly facade = inject(SettingsLabsFacade);
    readonly maxLinksOptions = EXPLORE_MAX_LINKS_OPTIONS;

    setMaxLinks(maxLinks: ExploreMaxLinks): void {
        void this.facade.setExploreOptions({ maxLinks });
    }

    async onToggleAvailableOnly(event: MatSlideToggleChange): Promise<void> {
        const saved = await this.facade.setExploreOptions({
            availableOnly: event.checked,
        });
        if (!saved) {
            event.source.checked =
                this.facade.labs().exploreOptions.availableOnly;
        }
    }
}
