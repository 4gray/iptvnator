import type {
    ExternalPlayerSession,
    PlayerContentInfo,
} from '@iptvnator/shared/interfaces';
import type { MpvHttpOptions } from './mpv-http-options';

export interface MpvReuseAttemptState {
    contentMutated: boolean;
    teardownUnconfirmed: boolean;
}

export interface MpvReuseOptions {
    session: ExternalPlayerSession;
    previousProcessSessionId: string | null;
    url: string;
    title: string;
    httpOptions: MpvHttpOptions;
    contentInfo?: PlayerContentInfo;
    startTime?: number;
    state: MpvReuseAttemptState;
    startPositionPolling: (
        socketPath: string,
        contentInfo: PlayerContentInfo,
        sessionId: string
    ) => void;
    stopPositionPolling: (sessionId: string) => void;
}
