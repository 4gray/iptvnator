import { InjectionToken, type Signal } from '@angular/core';
import type {
    RecordingStartMetadata,
    RecordingStoppedEvent,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';

export interface WebVideoDvrContext {
    readonly playback: Signal<ResolvedPortalPlayback>;
    readonly recordingFolder: Signal<string>;
    readonly recordingMetadata: Signal<RecordingStartMetadata | null>;
    emitRecordingStopped(event: RecordingStoppedEvent): void;
}

export const WEB_VIDEO_DVR_CONTEXT = new InjectionToken<WebVideoDvrContext>(
    'Web video player DVR recording context'
);
