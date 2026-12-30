import { computed, signal } from '@angular/core';
import type { AbstractControl } from '@angular/forms';
import type { ProviderImportCandidate } from '@iptvnator/shared/interfaces';
import type { AutoImportStatus } from '../auto-import/auto-import.component';
import type { ImportFormChildren } from './candidate-prefill';
import type { createUrlPlaylistImport } from './url-playlist-import';

type CandidateKind = ProviderImportCandidate['kind'];

/**
 * Adds a recognized source straight from the paste view. The matching import
 * form is mounted out of sight, prefilled, and asked to do what its own Add
 * button does, so every check a form runs (playlist fetch, Xtream connection
 * test, Stalker portal discovery) runs here too and nothing reaches the store
 * by a second path.
 *
 * Nothing is sent before the user presses Add: the Xtream test carries the
 * login and password, and Stalker discovery pins the device IDs to the MAC
 * on the portal for good.
 */
export function createQuickAdd(deps: {
    children: ImportFormChildren;
    urlImport: ReturnType<typeof createUrlPlaylistImport>;
    submitUrl: () => Promise<void>;
    submitText: (text: string) => void;
}) {
    const { children, urlImport } = deps;
    /** The source being added from the paste view; its form stays hidden. */
    const kind = signal<CandidateKind | null>(null);
    const failed = signal(false);

    const status = computed<AutoImportStatus | null>(() => {
        switch (kind()) {
            case 'xtream': {
                const test = children.xtream()?.connectionTest;
                if (!test) return null;
                const message = {
                    key: test.messageKey(),
                    params: test.messageParams(),
                };
                if (test.testing())
                    return { state: 'running', messages: [message] };
                return failed() && message.key
                    ? {
                          state: 'failed',
                          messages: [message],
                          canAddAnyway: true,
                      }
                    : null;
            }
            case 'stalker': {
                const child = children.stalker();
                if (child?.isLoading())
                    return {
                        state: 'running',
                        messages: [{ key: 'HOME.STALKER_PORTAL.VALIDATING' }],
                    };
                const feedback = child?.feedback();
                if (!failed() || !feedback) return null;
                return {
                    state: 'failed',
                    messages: [
                        { key: feedback.key },
                        ...(feedback.portalText
                            ? [
                                  {
                                      key: 'HOME.STALKER_PORTAL.PORTAL_MESSAGE',
                                      params: { message: feedback.portalText },
                                  },
                              ]
                            : []),
                    ],
                };
            }
            case 'm3u-url': {
                if (urlImport.pending())
                    return {
                        state: 'running',
                        messages: [{ key: 'HOME.URL_UPLOAD.FETCHING' }],
                    };
                const key = urlImport.errorKey();
                if (!failed() || !key) return null;
                return {
                    state: 'failed',
                    messages: [{ key }],
                    code: urlImport.errorCode(),
                    recovery: urlImport.recovery(),
                };
            }
            default:
                return null;
        }
    });

    /** A form that cannot be submitted as detected is shown for fixing. */
    function reveal(form: AbstractControl): void {
        form.markAllAsTouched();
        reset();
    }

    function reset(): void {
        kind.set(null);
        failed.set(false);
    }

    /** Runs once the candidate's form has mounted and holds its values. */
    async function run(candidateKind: CandidateKind): Promise<void> {
        kind.set(candidateKind);
        failed.set(false);
        switch (candidateKind) {
            case 'm3u-text': {
                const text = children.text()?.textForm.value.text;
                if (text) deps.submitText(text);
                else reset();
                return;
            }
            case 'm3u-url': {
                const form = children.url()?.form;
                if (!form) return reset();
                if (form.invalid) return reveal(form);
                await deps.submitUrl();
                if (kind() === 'm3u-url' && urlImport.errorKey())
                    failed.set(true);
                return;
            }
            case 'xtream': {
                const child = children.xtream();
                if (!child) return reset();
                if (child.form.invalid) return reveal(child.form);
                // No silent downgrade to HTTP here: that needs the notice the
                // form's own Test button carries.
                await child.testConnection(false);
                if (kind() !== 'xtream') return;
                const result = child.connectionTest.result();
                if (result?.status === 'active' && !result.failure)
                    child.addPlaylist();
                else if (child.connectionTest.messageKey()) failed.set(true);
                else reveal(child.form);
                return;
            }
            case 'stalker': {
                const child = children.stalker();
                if (!child) return reset();
                if (child.form.invalid) return reveal(child.form);
                await child.addPlaylist();
                if (kind() === 'stalker' && child.feedback()) failed.set(true);
                return;
            }
        }
    }

    /** Stores an Xtream account whose connection test did not pass. */
    function addAnyway(): void {
        if (kind() === 'xtream' && failed()) children.xtream()?.addPlaylist();
    }

    return {
        kind,
        status,
        busy: computed(() => status()?.state === 'running'),
        run,
        reset,
        addAnyway,
    };
}
