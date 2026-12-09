import {
    inject,
    type Provider,
    type ProviderToken,
    type Signal,
} from '@angular/core';
import type {
    RecordingStartMetadata,
    RecordingStoppedEvent,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    WEB_VIDEO_DVR_CONTEXT,
    type WebVideoDvrContext,
} from '../player-controls/web-video-controls-dvr.context';

export interface WebPlayerDvrHost {
    readonly resolvedPlayback: Signal<ResolvedPortalPlayback>;
    readonly recordingFolder: Signal<string>;
    readonly recordingMetadata: Signal<RecordingStartMetadata | null>;
    readonly recordingStopped: { emit(value: RecordingStoppedEvent): void };
}

export function createWebVideoDvrContext(
    host: WebPlayerDvrHost
): WebVideoDvrContext {
    return {
        playback: host.resolvedPlayback,
        recordingFolder: host.recordingFolder,
        recordingMetadata: host.recordingMetadata,
        emitRecordingStopped: (event) => host.recordingStopped.emit(event),
    };
}

export function provideWebVideoDvrContext(
    hostToken: ProviderToken<WebPlayerDvrHost>
): Provider {
    return {
        provide: WEB_VIDEO_DVR_CONTEXT,
        useFactory: () => createWebVideoDvrContext(inject(hostToken)),
    };
}
