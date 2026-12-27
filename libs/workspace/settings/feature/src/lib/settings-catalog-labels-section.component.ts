import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
} from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import {
    MatSlideToggleChange,
    MatSlideToggleModule,
} from '@angular/material/slide-toggle';
import {
    catalogLabelLanguageOptions,
    createCatalogLanguageNames,
    resolveCatalogLabelLanguages,
} from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import { CATALOG_LABELS_LAB } from '@iptvnator/shared/interfaces';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';
import { FieldComponent } from '@iptvnator/ui/components/form-field';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { LabRequirementsComponent } from './lab-requirements.component';
import { SettingsLabsFacade } from './settings-labs.facade';

/**
 * Settings → Labs → Language and quality labels: the viewer's languages and
 * the clean titles. The page exists only while the lab is on; it writes at
 * once, like the Labs page.
 */
@Component({
    selector: 'app-settings-catalog-labels-section',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [SettingsLabsFacade, provideFormFieldDefaults()],
    imports: [
        FieldComponent,
        LabRequirementsComponent,
        MatFormFieldModule,
        MatSelectModule,
        MatSlideToggleModule,
        TranslatePipe,
    ],
    templateUrl: './settings-catalog-labels-section.component.html',
    styles: [':host { display: contents; }'],
})
export class SettingsCatalogLabelsSectionComponent {
    private readonly settings = inject(SettingsStore);
    private readonly translate = inject(TranslateService);

    readonly facade = inject(SettingsLabsFacade);
    readonly lab = CATALOG_LABELS_LAB;
    readonly options = computed(() => this.facade.labs().catalogLabelsOptions);

    private readonly nameOf = computed(() =>
        createCatalogLanguageNames(this.settings.language(), (key) =>
            this.translate.instant(key)
        )
    );
    readonly languageOptions = computed(() =>
        catalogLabelLanguageOptions(this.nameOf())
    );
    /** The languages in use, in the order they were picked. */
    readonly languages = computed(() =>
        resolveCatalogLabelLanguages(this.options().languages, {
            uiLanguage: this.settings.language(),
            audioLanguage: this.settings.playerAudioLanguage?.(),
        })
    );
    readonly languageNames = computed(() =>
        this.languages().map(this.nameOf()).join(', ')
    );

    /** The select lists its values by name; the picking order decides here. */
    setLanguages(selected: readonly string[]): void {
        const kept = this.languages().filter((code) => selected.includes(code));
        void this.facade.setOptions('catalogLabels', {
            languages: kept.concat(
                selected.filter((code) => !kept.includes(code))
            ),
        });
    }

    async onToggleCleanTitles(event: MatSlideToggleChange): Promise<void> {
        const saved = await this.facade.setOptions('catalogLabels', {
            cleanTitles: event.checked,
        });
        if (!saved) event.source.checked = this.options().cleanTitles;
    }
}
