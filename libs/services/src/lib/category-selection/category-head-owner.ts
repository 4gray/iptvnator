import {
    DestroyRef,
    inject,
    Injectable,
    Injector,
    signal,
} from '@angular/core';
import {
    observePersonalScope,
    personalScopeGeneration,
} from '../profiles/active-scope';
import {
    onSourceVerificationInvalidated,
    sourceConnection,
    sourceVerificationEpoch,
} from '../source-sync/source-connection';

/**
 * Bind reactive verification invalidation only when a catalogue projection
 * actually needs an owner stamp. The root injector owns the listener.
 */
@Injectable({ providedIn: 'root' })
class CategoryHeadOwner {
    private readonly verification = signal(sourceVerificationEpoch());

    constructor() {
        const stop = onSourceVerificationInvalidated((epoch) =>
            this.verification.set(epoch)
        );
        inject(DestroyRef).onDestroy(stop);
    }

    stamp(): string {
        observePersonalScope();
        // Read the signal for reactive revocation and the authoritative epoch
        // for the stamp itself; a former library/profile never owns a new page.
        this.verification();
        const connection = sourceConnection();
        return JSON.stringify([
            connection?.instanceId,
            connection?.apiUrl,
            sourceVerificationEpoch(),
            personalScopeGeneration(),
        ]);
    }
}

export function categoryHeadOwnerStamp(injector: Injector): string {
    return injector.get(CategoryHeadOwner).stamp();
}
