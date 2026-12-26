import {
    Component,
    input,
    output,
    ChangeDetectionStrategy,
} from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SOURCE_TYPE_ICONS } from '@iptvnator/shared/interfaces';
import {
    getAndroidLibraryControls,
    getAndroidSettingsControls,
    getAndroidShellControls,
} from '@iptvnator/services/android-shell-controls';
import { StandbyViewComponent } from '@iptvnator/ui/state';
import { WelcomePasteComponent } from './welcome-paste/welcome-paste.component';
import type { PlaylistType } from '../../add-playlist-menu/playlist-type';

/**
 * The first-run welcome of the dashboard and of Sources, on the Standby
 * Screen (`app-standby-view`). Every other empty, no-results, error and
 * offline view is `app-state-view`.
 */
export type EmptyStateType = 'welcome-dashboard' | 'welcome-sources';

interface SourceCard {
    type: PlaylistType;
    icon: string;
    nameKey: string;
    /** The source type's short name, on the dashboard's button. */
    linkKey: string;
    needsKey: string;
    addLabelKey: string;
    contentKeys: readonly string[];
}

const SOURCE_CARDS: readonly SourceCard[] = [
    {
        type: 'url',
        icon: SOURCE_TYPE_ICONS.m3u,
        nameKey: 'HOME.PLAYLISTS.FEATURE_M3U',
        linkKey: 'DIALOGS.SOURCE_KIND.M3U',
        needsKey: 'HOME.PLAYLISTS.SOURCE_M3U_NEEDS',
        addLabelKey: 'HOME.PLAYLISTS.SOURCE_M3U_ADD',
        contentKeys: [
            'HOME.PLAYLISTS.CONTENT_LIVE',
            'HOME.PLAYLISTS.CONTENT_EPG',
        ],
    },
    {
        type: 'xtream',
        icon: SOURCE_TYPE_ICONS.xtream,
        nameKey: 'HOME.PLAYLISTS.FEATURE_XTREAM',
        linkKey: 'DIALOGS.SOURCE_KIND.XTREAM',
        needsKey: 'HOME.PLAYLISTS.SOURCE_XTREAM_NEEDS',
        addLabelKey: 'HOME.PLAYLISTS.SOURCE_XTREAM_ADD',
        contentKeys: [
            'HOME.PLAYLISTS.CONTENT_LIVE',
            'HOME.PLAYLISTS.CONTENT_VOD',
            'HOME.PLAYLISTS.CONTENT_SERIES',
            'HOME.PLAYLISTS.CONTENT_EPG',
        ],
    },
    {
        type: 'stalker',
        icon: SOURCE_TYPE_ICONS.stalker,
        nameKey: 'WORKSPACE.SHELL.STALKER_PORTAL',
        linkKey: 'DIALOGS.SOURCE_KIND.STALKER',
        needsKey: 'HOME.PLAYLISTS.SOURCE_STALKER_NEEDS',
        addLabelKey: 'HOME.PLAYLISTS.SOURCE_STALKER_ADD',
        contentKeys: [
            'HOME.PLAYLISTS.CONTENT_LIVE',
            'HOME.PLAYLISTS.CONTENT_VOD',
            'HOME.PLAYLISTS.CONTENT_SERIES',
            'HOME.PLAYLISTS.CONTENT_EPG',
        ],
    },
];

let nextId = 0;

@Component({
    selector: 'app-empty-state',
    templateUrl: './empty-state.component.html',
    styleUrl: './empty-state.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        MatButton,
        MatIcon,
        StandbyViewComponent,
        TranslatePipe,
        WelcomePasteComponent,
    ],
})
export class EmptyStateComponent {
    readonly type = input.required<EmptyStateType>();
    private readonly androidSettings = getAndroidSettingsControls();
    private readonly androidLibrary = getAndroidLibraryControls();
    readonly handheld = !!getAndroidShellControls();
    readonly connectLibraryAvailable =
        !!this.androidSettings &&
        !this.androidLibrary?.libraryConnection().origin;

    readonly addPlaylistClicked = output<PlaylistType | undefined>();
    /** Text pasted into the welcome field, for the add-source dialog. */
    readonly pasteSubmitted = output<string>();

    readonly sourceCards = SOURCE_CARDS;
    readonly typesLabelId = `welcome-types-${nextId++}`;

    onConnectLibrary(): void {
        this.androidSettings?.openSettingsSection('server');
    }

    onAddPlaylist(type?: PlaylistType): void {
        this.addPlaylistClicked.emit(type);
    }

    onPaste(text: string): void {
        this.pasteSubmitted.emit(text);
    }
}
