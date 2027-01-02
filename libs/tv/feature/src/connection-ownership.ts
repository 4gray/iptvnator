import { useState } from 'preact/hooks';
import type { Media } from '@iptvnator/tv/util';
import type { ProfileSession } from './profile-session';

export function useConnectionRetry() {
    const [attempt, setAttempt] = useState({ retry: 0, userInitiated: false });
    return {
        ...attempt,
        retrySource: (userInitiated = true) =>
            setAttempt((previous) => ({
                retry: previous.retry + 1,
                userInitiated,
            })),
    };
}
export function ownsProfileBack(session: ProfileSession, owns: () => boolean) {
    return owns() && !session.pickerOpen && !session.view.playbackGate.blocked;
}
export function resetConnectionView(
    stop: () => void,
    select: (item?: Media) => void,
    player: { current?: { clearDiagnostic: () => void } }
) {
    stop();
    select(undefined);
    player.current?.clearDiagnostic();
}
