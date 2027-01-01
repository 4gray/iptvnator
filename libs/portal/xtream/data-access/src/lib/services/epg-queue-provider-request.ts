import {
    EpgItem,
    windowEpgItemsAtProviderClock,
} from '@iptvnator/shared/interfaces';
import { XtreamApiService, XtreamCredentials } from './xtream-api.service';

export type EpgPreviewOutcome =
    | { items: EpgItem[] }
    | { error: unknown };

export async function requestEpgPreviewWindow(
    api: XtreamApiService,
    credentials: XtreamCredentials,
    streamId: number,
    offsetMinutes: number,
    previewLimit: number
): Promise<EpgPreviewOutcome> {
    try {
        if (offsetMinutes === 0) {
            return {
                items: await api.getShortEpg(credentials, streamId, previewLimit, {
                    suppressErrorLog: true,
                }),
            };
        }
        return {
            items: windowEpgItemsAtProviderClock(
                await api.getFullEpg(credentials, streamId, {
                    suppressErrorLog: true,
                }),
                offsetMinutes,
                previewLimit
            ),
        };
    } catch (error) {
        return { error };
    }
}
