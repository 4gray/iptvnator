import { ipcMain } from 'electron';
import {
    ONLINE_SUBTITLES_DOWNLOAD,
    ONLINE_SUBTITLES_SEARCH,
    OnlineSubtitleDownloadRequest,
    OnlineSubtitleSearchRequest,
} from '@iptvnator/shared/interfaces';
import { onlineSubtitlesService } from '../services/online-subtitles.service';

/** IPC for the player's "Search OpenSubtitles" subtitle action. */
export function registerOnlineSubtitlesHandlers(): void {
    ipcMain.handle(
        ONLINE_SUBTITLES_SEARCH,
        (_event, request: OnlineSubtitleSearchRequest) =>
            onlineSubtitlesService.search(request)
    );
    ipcMain.handle(
        ONLINE_SUBTITLES_DOWNLOAD,
        (_event, request: OnlineSubtitleDownloadRequest) =>
            onlineSubtitlesService.download(request?.id)
    );
}
