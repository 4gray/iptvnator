import { InjectionToken } from '@angular/core';

/**
 * Whether the desktop couch mode has started in this app run. The app
 * provides the real answer; a library that only needs to ask (the settings
 * page, for its restart notice) must not import the app, so it reads this.
 */
export interface CouchModeRunning {
    readonly isRunning: boolean;
}

export const COUCH_MODE_RUNNING = new InjectionToken<CouchModeRunning>(
    'COUCH_MODE_RUNNING',
    {
        providedIn: 'root',
        factory: () => ({
            get isRunning() {
                return false;
            },
        }),
    }
);
