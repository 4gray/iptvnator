import { InjectionToken } from '@angular/core';
import type { EpgRuntimeBackend } from '@iptvnator/shared/interfaces';

/** Resolve at the point of use so an absent or partial preload stays observable. */
export type EpgRuntimeBackendResolver = () => EpgRuntimeBackend | undefined;

export const EPG_RUNTIME_BACKEND =
    new InjectionToken<EpgRuntimeBackendResolver>('EPG_RUNTIME_BACKEND', {
        providedIn: 'root',
        factory: () => () => globalThis.window?.electron,
    });
