import { inject, Injectable } from '@angular/core';
import { EPG_RUNTIME_BACKEND, RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    buildXtreamEpgMappingKey,
    EpgItem,
} from '@iptvnator/shared/interfaces';
import {
    XtreamApiService,
    XtreamCredentials,
    XtreamRequestOptions,
} from './xtream-api.service';
import { XtreamXmltvFallbackService } from './xtream-xmltv-fallback.service';

@Injectable({ providedIn: 'root' })
export class XtreamFullEpgService {
    private readonly api = inject(XtreamApiService);
    private readonly xmltv = inject(XtreamXmltvFallbackService);
    private readonly backend = inject(EPG_RUNTIME_BACKEND);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settings = inject(SettingsStore);

    async load(
        { id, ...credentials }: XtreamCredentials & { id?: string },
        streamId: number,
        epgChannelId: string | null,
        options?: Pick<XtreamRequestOptions, 'signal' | 'sessionId'> & {
            archiveDays?: number | string | null;
            channelName?: string | null;
        }
    ): Promise<EpgItem[]> {
        const { archiveDays, channelName, ...requestOptions } = options ?? {};
        requestOptions.signal?.throwIfAborted();
        const preferUploaded =
            this.settings.preferUploadedEpgOverXtream?.() ?? false;
        let manualEpgMapping = false;
        if (this.runtime.supportsEpgMapping && id) {
            try {
                const mapping = await this.backend()?.getEpgMapping?.(
                    buildXtreamEpgMappingKey(id, streamId)
                );
                const mappedId = mapping?.epgChannelId?.trim();
                if (mappedId) {
                    epgChannelId = mappedId;
                    manualEpgMapping = true;
                }
            } catch {
                // Keep the provider's EPG identifier if mapping lookup fails.
            }
        }

        return this.xmltv.resolveCurrentEpg({
            epgChannelId,
            channelName,
            manualEpgMapping,
            preferUploaded,
            signal: requestOptions.signal,
            archiveDays: Math.max(0, Number(archiveDays) || 0),
            fetchProvider: () =>
                this.api.getFullEpg(credentials, streamId, {
                    ...requestOptions,
                    suppressErrorLog: true,
                }),
        });
    }
}
