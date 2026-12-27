import { InjectionToken } from '@angular/core';
import type { EpgRuntimeBackend } from '@iptvnator/shared/interfaces';

/**
 * Resolve at the point of use. Return the same object while a guide is active
 * so cached channel IDs are scoped to that backend.
 */
export type EpgRuntimeBackendResolver = () => EpgRuntimeBackend | undefined;

export const EPG_RUNTIME_BACKEND =
    new InjectionToken<EpgRuntimeBackendResolver>('EPG_RUNTIME_BACKEND', {
        providedIn: 'root',
        factory: () => () => globalThis.window?.electron,
    });
