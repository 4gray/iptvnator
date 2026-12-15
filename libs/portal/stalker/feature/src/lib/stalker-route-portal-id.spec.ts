import type { ActivatedRoute } from '@angular/router';
import { portalIdFromRoute } from './stalker-route-portal-id';

function routeWith(...params: Record<string, unknown>[]): ActivatedRoute {
    return {
        snapshot: { pathFromRoot: params.map((entry) => ({ params: entry })) },
    } as unknown as ActivatedRoute;
}

describe('portalIdFromRoute', () => {
    it('finds the portal id on an ancestor route', () => {
        expect(
            portalIdFromRoute(
                routeWith({}, { id: 'portal-1' }, { personId: '7' })
            )
        ).toBe('portal-1');
    });

    it('returns null when no ancestor carries a usable id', () => {
        expect(portalIdFromRoute(routeWith({}, { id: '' }))).toBeNull();
    });
});
