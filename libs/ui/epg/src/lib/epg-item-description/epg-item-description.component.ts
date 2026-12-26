import { DatePipe } from '@angular/common';
import {
    Component,
    computed,
    inject,
    ChangeDetectionStrategy,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { normalizeDateLocale } from '@iptvnator/pipes';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { differenceInMinutes } from 'date-fns';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { SettingsStore } from '@iptvnator/services';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import {
    DialogFooterDirective,
    DialogShellComponent,
} from '@iptvnator/ui/dialog';
import { getProgramTimeMs } from '../epg-program.utils';

export type EpgItemDialogAction =
    'live' | 'timeshift' | 'copy-catchup-url' | 'download-catchup';

export type EpgItemDialogData = EpgProgram & {
    /** Host can resolve an archive URL without starting playback. */
    archiveUrlAvailable?: boolean;
    archiveDownloadAvailable?: boolean;
    channelName?: string | null;
    channel_name?: string | null;
    display_name?: string | null;
    /** Channel logo shown as the body's first block, when there is one. */
    channelLogo?: string | null;
    /** State-aware primary action; closes the dialog with this value. */
    primaryAction?: EpgItemDialogAction | null;
    /** Show a "catch-up unavailable" note instead of an action button. */
    archiveUnavailableNote?: boolean;
};

@Component({
    selector: 'app-epg-item-description',
    templateUrl: './epg-item-description.component.html',
    styleUrls: ['./epg-item-description.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        DatePipe,
        DialogFooterDirective,
        DialogShellComponent,
        MatButtonModule,
        MatDialogModule,
        MatIcon,
        TranslatePipe,
    ],
})
export class EpgItemDescriptionComponent {
    dialogData = inject<EpgItemDialogData>(MAT_DIALOG_DATA);
    private readonly translate = inject(TranslateService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly languageTick = injectTranslationTick();

    epgProgram: EpgProgram;
    channelName: string | null = null;
    channelLogo: string | null = null;
    /** Set when the logo image fails to load; the logo block then goes. */
    logoFailed = false;
    duration: string | null = null;
    primaryAction: EpgItemDialogAction | null = null;
    archiveUnavailableNote = false;
    /**
     * Display-time ms timestamps for the date pipe (unix timestamp preferred
     * when present, then shifted by the EPG display offset).
     */
    startMs = 0;
    stopMs = 0;
    readonly currentLocale = computed(() => {
        this.languageTick();
        return normalizeDateLocale(
            this.translate.currentLang || this.translate.defaultLang
        );
    });

    constructor() {
        this.epgProgram = this.dialogData;
        // Check multiple possible field names for channel name
        this.channelName =
            this.dialogData.channelName ||
            this.dialogData.channel_name ||
            this.dialogData.display_name ||
            null;
        // Prefer the channel logo; fall back to the programme/EPG icon
        // (M3U playlists without tvg-logo still get an icon from the EPG feed).
        this.channelLogo =
            this.dialogData.channelLogo?.trim() ||
            this.epgProgram.iconUrl?.trim() ||
            null;
        this.duration = this.calculateDuration();
        this.primaryAction = this.dialogData.primaryAction ?? null;
        this.archiveUnavailableNote =
            this.dialogData.archiveUnavailableNote ?? false;
        // Opened imperatively from six surfaces (timeline, list, channel rows,
        // the programme guide grid and its search), so the dialog reads the
        // display offset itself instead of trusting every opener to forward it.
        const offsetMinutes = this.settingsStore.resolvedEpgOffsetMinutes();
        this.startMs = getProgramTimeMs(
            this.epgProgram.start,
            this.epgProgram.startTimestamp,
            offsetMinutes
        );
        this.stopMs = getProgramTimeMs(
            this.epgProgram.stop,
            this.epgProgram.stopTimestamp,
            offsetMinutes
        );
    }

    private calculateDuration(): string | null {
        if (!this.epgProgram.start || !this.epgProgram.stop) return null;
        try {
            const start = new Date(this.epgProgram.start);
            const stop = new Date(this.epgProgram.stop);
            const mins = differenceInMinutes(stop, start);
            if (mins < 60) {
                return `${mins} min`;
            }
            const hours = Math.floor(mins / 60);
            const remainingMins = mins % 60;
            return remainingMins > 0
                ? `${hours}h ${remainingMins}m`
                : `${hours}h`;
        } catch {
            return null;
        }
    }
}
