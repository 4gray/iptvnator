import { inject, InjectionToken, type Signal } from '@angular/core';

/** The workspace owns navigation. Controls need only this action. */
export interface MiniPlayerAction {
    readonly miniPlayerEnabled: Signal<boolean>;
    canMinimize(): boolean;
    minimize(): boolean;
}

export const MINI_PLAYER_ACTION = new InjectionToken<MiniPlayerAction>(
    'MINI_PLAYER_ACTION'
);
export const MINI_PLAYER_HOST = new InjectionToken<boolean>('MINI_PLAYER_HOST');

export function injectMiniPlayerAction() {
    return inject(MINI_PLAYER_HOST, { optional: true })
        ? null
        : inject(MINI_PLAYER_ACTION, { optional: true });
}
