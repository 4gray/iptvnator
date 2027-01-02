import { IsActiveMatchOptions, Router } from '@angular/router';
import {
    PortalRailLink,
    PortalRailSection,
} from '@iptvnator/portal/shared/util';

/** Whether a rail link is the current page. */
export function isRailLinkActive(
    router: Router,
    link: PortalRailLink,
    selectedSection: PortalRailSection | string | null | undefined
): boolean {
    if (link.active) return true;
    if (selectedSection && link.section) {
        return selectedSection === link.section;
    }

    const commands = link.path.map((segment) => String(segment));
    const tree = router.createUrlTree(commands);
    const matchOptions: IsActiveMatchOptions = {
        paths: link.exact ? 'exact' : 'subset',
        queryParams: 'ignored',
        fragment: 'ignored',
        matrixParams: 'ignored',
    };
    return router.isActive(tree, matchOptions);
}
