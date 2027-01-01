import type { ActivatedRoute } from '@angular/router';

/** The portal ':id' param lives on an ancestor route */
export function portalIdFromRoute(route: ActivatedRoute): string | null {
    for (const snapshot of route.snapshot.pathFromRoot) {
        const id = snapshot.params['id'];
        if (typeof id === 'string' && id !== '') {
            return id;
        }
    }
    return null;
}
