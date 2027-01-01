import { activePersonalScope } from '@iptvnator/services/profiles/active-scope';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';

const LIMIT = 100;

/** The scope each playback session began in: a late checkpoint never lands in another profile. */
export class ActivitySessionScopes {
    private readonly scopes = new Map<string, PersonalScope>();

    begin(sessionId: string | undefined, scope: PersonalScope): void {
        if (!sessionId || this.scopes.has(sessionId)) return;
        if (this.scopes.size >= LIMIT)
            this.scopes.delete(this.scopes.keys().next().value!);
        this.scopes.set(sessionId, scope);
    }

    /** True when the session began under a profile other than the active one. */
    foreign(position: { activitySessionId?: string }): boolean {
        const scope = this.scopes.get(position.activitySessionId ?? '');
        return !!scope && scope !== activePersonalScope();
    }

    foreignWrite(method: string, args: unknown[]): boolean {
        if (method === 'savePlaybackPosition')
            return this.foreign(args[1] as PlaybackPositionData);
        return (
            method === 'savePlaybackPositionsBatch' &&
            (args[1] as PlaybackPositionData[]).some((position) =>
                this.foreign(position)
            )
        );
    }
}
