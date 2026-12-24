import {
    scopeRefusalOf,
    type ScopeRefusal,
} from '@iptvnator/shared/interfaces/profiles';

/** Only the authenticated named-history endpoint's recognized refusal crosses
 * into the sync engine; arbitrary server diagnostics are never propagated. */
export class HistoryRefusal extends Error {
    constructor(readonly code: ScopeRefusal) {
        super('Server history unavailable.');
    }
}

export async function preserveRefusal(response: Response) {
    if (response.status !== 409) return;
    const code = scopeRefusalOf(
        response.status,
        await response.json().catch(() => undefined)
    );
    if (code) throw new HistoryRefusal(code);
}
