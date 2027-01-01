import { InjectionToken } from '@angular/core';

/**
 * What only the app's build knows. The environment files stay in apps/web,
 * so libraries read these values through this token instead.
 */
export interface AppBuildInfo {
    /** Git commit the app was built from; empty for local builds. */
    readonly commit: string;
    /** True where a service worker delivers updates (the production PWA). */
    readonly serviceWorkerEnabled: () => boolean;
}

export const APP_BUILD_INFO = new InjectionToken<AppBuildInfo>(
    'APP_BUILD_INFO'
);
