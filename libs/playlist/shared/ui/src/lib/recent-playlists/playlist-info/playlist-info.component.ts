import { DatePipe, NgTemplateOutlet } from '@angular/common';
import {
    Component,
    computed,
    DestroyRef,
    inject,
    Injector,
    runInInjectionContext,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import {
    FormControl,
    ReactiveFormsModule,
    UntypedFormArray,
    UntypedFormBuilder,
    UntypedFormGroup,
} from '@angular/forms';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import {
    MAT_DIALOG_DATA,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { NotificationService } from '@iptvnator/services/notifications';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { firstValueFrom, Subscription } from 'rxjs';
import {
    PlaylistsService,
    PlaylistStorageBackend,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import { createXtreamConnectionTestState } from '@iptvnator/services/xtream-connection-test-state';
import {
    normalizeStalkerIdentityValue,
    normalizeStalkerMacAddress,
    normalizeXtreamContentTypes,
    Playlist,
    PlaylistMeta,
    sourceDialogSubtitle,
} from '@iptvnator/shared/interfaces';
import { PasswordVisibilityToggleDirective } from '@iptvnator/ui/components/password-visibility-toggle';
import { RevealDetailsDirective } from '@iptvnator/ui/components/reveal-details';
import {
    FieldComponent,
    FieldControlDirective,
} from '@iptvnator/ui/components/form-field';
import {
    DialogFooterDirective,
    DialogFooterStartDirective,
    DialogShellComponent,
    XtreamContentSelectionComponent,
} from '@iptvnator/ui/components';

import { createPlaylistDetailsForm } from './playlist-info-form';
import { PlaylistEpgSourceEditor } from './playlist-epg-source-editor';
import { PlaylistInfoFileActions } from './playlist-info-file-actions';
import { PlaylistInfoSaver } from './playlist-info-saver';
import { XtreamSelectionProgressComponent } from '../../xtream-selection-progress.component';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Playlist info');

@Component({
    selector: 'app-playlist-info',
    templateUrl: './playlist-info.component.html',
    styleUrl: './playlist-info.component.scss',
    providers: [DatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        RevealDetailsDirective,
        NgTemplateOutlet,
        DialogFooterDirective,
        DialogFooterStartDirective,
        DialogShellComponent,
        FieldComponent,
        FieldControlDirective,
        XtreamContentSelectionComponent,
        XtreamSelectionProgressComponent,
        MatButton,
        MatCheckboxModule,
        MatDialogModule,
        MatIcon,
        MatIconButton,
        MatTooltip,
        PasswordVisibilityToggleDirective,
        ReactiveFormsModule,
        TranslatePipe,
    ],
})
export class PlaylistInfoComponent {
    private datePipe = inject(DatePipe);
    private formBuilder = inject(UntypedFormBuilder);
    private playlistsService = inject(PlaylistsService);
    private readonly playlistStorage = inject(PlaylistStorageBackend);
    private readonly notifications = inject(NotificationService);
    private translate = inject(TranslateService);
    private runtime = inject(RuntimeCapabilitiesService);
    private readonly destroyRef = inject(DestroyRef);
    private formEdits?: Subscription;
    private dialogRef = inject(MatDialogRef<PlaylistInfoComponent>, {
        optional: true,
    });
    public playlistData = inject<Playlist & { id: string }>(MAT_DIALOG_DATA);
    readonly isSaving = signal(false);
    readonly isRefreshingSelectedCatalogs = signal(false);
    /** Saved a new M3U source and waiting for its channels to load. */
    readonly isLoadingSource = signal(false);
    /** The saved M3U source could not be loaded; old channels remain. */
    readonly sourceLoadFailed = signal(false);
    readonly isHydratingStalkerPlaylist = signal(false);
    readonly stalkerPlaylistHydrationFailed = signal(false);
    private dialogClosing = false;
    private readonly stalkerPlaylistHydration: Promise<void>;

    get supportsXtreamSelection(): boolean {
        return this.runtime.supportsXtreamSqliteDataSource;
    }

    get supportsXtreamStartupRefresh(): boolean {
        return this.runtime.supportsXtreamStartupRefresh;
    }

    get isDesktop(): boolean {
        return this.runtime.supportsDesktopFileSave;
    }

    /**
     * True once a device ID has actually reached the portal, which is the
     * point of no return: the stock server pins the first non-empty
     * `device_id`/`device_id2` to the MAC permanently, refuses a different one
     * as a device conflict, and treats a later empty value as a lockout. The
     * fields stay editable — a value that was never accepted may well need
     * correcting — but the consequence has to be on screen.
     *
     * Storage is not transmission, so `isFullStalkerPortal` gates it.
     * `device_id` travels only on `get_profile`/`do_auth`, which simple
     * panel-style portals never run; the import's offline fallback also
     * persists whatever was typed and records the playlist as simple. Warning
     * those users that a change "will lock this source out" would be false,
     * and would discourage them from fixing an ID that was never pinned.
     */
    get hasStoredStalkerDeviceIds(): boolean {
        if (!this.playlist.isFullStalkerPortal) {
            return false;
        }

        return Boolean(
            normalizeStalkerIdentityValue(this.playlist.stalkerDeviceId1) ??
            normalizeStalkerIdentityValue(this.playlist.stalkerDeviceId2)
        );
    }

    /**
     * Canonicalizes an edited MAC on blur, so the stored value is the one the
     * portal's own format check accepts.
     *
     * Only an EDIT normalizes it. Merely focusing the field and tabbing on
     * must leave it alone: rewriting it there would mark the form dirty and
     * make the value differ from the stored one, which is exactly what the
     * submit-path guard reads — so a later title-only save would carry the
     * rewritten identity through and move the session fingerprint without the
     * user having touched the MAC at all.
     */
    onMacAddressBlur(): void {
        const control = this.playlistDetails.get('macAddress');

        if (!control || control.value === this.playlist.macAddress) {
            return;
        }

        const normalized = normalizeStalkerMacAddress(control.value);

        if (normalized && normalized !== control.value) {
            control.setValue(normalized);
            control.markAsDirty();
        }
    }

    /**
     * Playlist object. Signal-backed because it is replaced after awaited
     * hydration and EPG source edits, which no template event marks for an
     * OnPush check.
     */
    private readonly playlistState = signal<Playlist & { id: string }>(
        this.playlistData
    );
    private readonly languageTick = injectTranslationTick();
    /** The saved name and type of the source being edited. */
    readonly sourceSubtitle = computed(() => {
        this.languageTick();
        return sourceDialogSubtitle(this.playlistState(), (key) =>
            this.translate.instant(key)
        );
    });
    get playlist(): Playlist & { id: string } {
        return this.playlistState();
    }
    set playlist(value: Playlist & { id: string }) {
        this.playlistState.set(value);
    }

    /** Form group with playlist details */
    playlistDetails!: UntypedFormGroup;
    readonly epg = new PlaylistEpgSourceEditor(
        () => this.playlist,
        (playlist) => {
            this.playlist = playlist;
        },
        () =>
            this.playlistDetails.get(
                'playlistEpgSourceInputs'
            ) as UntypedFormArray,
        () => this.isSaving()
    );
    private readonly fileActions = new PlaylistInfoFileActions(
        () => this.playlist,
        () => this.playlistDetails.get('url')?.value
    );
    private readonly saver = new PlaylistInfoSaver(
        this,
        () => this.stalkerPlaylistHydration,
        () => this.dialogClosing
    );
    private readonly injector = inject(Injector);
    connectionTest: ReturnType<typeof createXtreamConnectionTestState>;

    constructor() {
        this.destroyRef.onDestroy(() => this.formEdits?.unsubscribe());
        this.dialogRef?.beforeClosed().subscribe(() => {
            this.dialogClosing = true;
        });
        this.createForm();
        this.connectionTest = createXtreamConnectionTestState(
            this.playlistDetails
        );
        if (
            this.playlist.portalUrl ||
            this.playlistStorage.kind() === 'server'
        ) {
            this.isHydratingStalkerPlaylist.set(true);
            this.stalkerPlaylistHydration =
                this.hydrateCompleteStalkerPlaylist();
        } else {
            this.stalkerPlaylistHydration = Promise.resolve();
        }
    }

    /**
     * Create the form and set initial data on component init
     */
    createForm(): void {
        this.playlistDetails = createPlaylistDetailsForm(
            this.playlist,
            this.formBuilder,
            this.datePipe
        );
        this.playlistDetails.addControl(
            'xtreamContentTypes',
            new FormControl(
                normalizeXtreamContentTypes(this.playlist.xtreamContentTypes)
            )
        );
        // An inline load failure is cleared by any edit, as other checks are.
        // Hydration rebuilds the form, so the listener follows the new one.
        this.formEdits?.unsubscribe();
        this.formEdits = this.playlistDetails.valueChanges.subscribe(() => {
            if (!this.isSaving()) this.sourceLoadFailed.set(false);
        });
    }

    get hasAdvancedStalkerOptions(): boolean {
        return [
            'stalkerSerialNumber',
            'stalkerDeviceId1',
            'stalkerDeviceId2',
            'stalkerSignature1',
            'stalkerSignature2',
            'username',
            'password',
        ].some(
            (key) =>
                Boolean(this.playlistDetails.get(key)?.value) ||
                this.playlistDetails.get(key)?.invalid
        );
    }

    saveChanges(playlist: PlaylistMeta): Promise<void> {
        return this.saver.saveChanges(playlist);
    }

    /**
     * Electron's startup metadata projection deliberately excludes the
     * payload-only Stalker identity and source revision fields. Editing that summary
     * directly would render the identity controls empty and could clear a
     * portal-pinned serial/device identity on the next discovery. Hydrate the
     * authoritative row before enabling the form in every runtime so Edit
     * always starts from the same persisted connection that playback uses.
     * Shared editors also capture the complete source baseline and revision here,
     * while inventory reads remain payload-free.
     */
    private async hydrateCompleteStalkerPlaylist(): Promise<void> {
        try {
            const persistedPlaylist = await firstValueFrom(
                this.playlistsService.getPlaylistById(this.playlist._id)
            );
            if (!persistedPlaylist) {
                throw new Error('Stored Stalker playlist was not found');
            }

            this.playlist = {
                ...this.playlistData,
                ...persistedPlaylist,
                id: this.playlistData.id ?? persistedPlaylist._id,
            };
            this.createForm();
            this.connectionTest = runInInjectionContext(this.injector, () =>
                createXtreamConnectionTestState(this.playlistDetails)
            );
        } catch (error) {
            logger.error('Failed to load complete Stalker playlist:', error);
            this.stalkerPlaylistHydrationFailed.set(true);
            this.notifications.error('HOME.PLAYLISTS.PLAYLIST_UPDATE_FAILED');
        } finally {
            this.isHydratingStalkerPlaylist.set(false);
        }
    }

    updateXtreamPlaylist(
        playlist: PlaylistMeta,
        persistShared?: () => Promise<PlaylistMeta>
    ): Promise<PlaylistMeta> {
        return this.saver.updateXtreamPlaylist(playlist, persistShared);
    }

    exportPlaylist(): Promise<void> {
        return this.fileActions.exportPlaylist();
    }

    copyUrl(): void {
        this.fileActions.copyUrl();
    }
}
