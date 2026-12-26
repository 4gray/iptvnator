import { BACK_REQUEST_EVENT } from '@iptvnator/shared/interfaces';
import { sectionLink } from './couch-selection';

export const START_TIMINGS = {
    pollMs: 300,
    /** How long the interface may take to show the section on screen. */
    waitMs: 30_000,
};

/**
 * Starts the selection on the section on screen, in the side menu, so the first
 * press of the remote has somewhere to move from.
 */
export class CouchStartFocus {
    private timer: ReturnType<typeof setInterval> | undefined;
    private detachers: (() => void)[] = [];

    constructor(private readonly doc: Document) {}

    /** Starts over when called again, e.g. once another section was opened. */
    start(): void {
        this.cancel();
        const view = this.doc.defaultView ?? window;
        // Switched on from the settings page: the focus stays where it is.
        if (view.location.href.includes('/settings')) return;
        for (const type of [
            'keydown',
            'pointerdown',
            'wheel',
            BACK_REQUEST_EVENT,
        ]) {
            const listener = () => this.cancel();
            view.addEventListener(type, listener, true);
            this.detachers.push(() =>
                view.removeEventListener(type, listener, true)
            );
        }
        const until = Date.now() + START_TIMINGS.waitMs;
        this.timer = setInterval(() => {
            // The page stays hidden while the application starts, and a hidden
            // icon cannot take the focus: ask again until it does.
            const link = sectionLink(this.doc);
            link?.focus();
            const landed = !!link && this.doc.activeElement === link;
            if (landed || Date.now() > until) this.cancel();
        }, START_TIMINGS.pollMs);
    }

    cancel(): void {
        clearInterval(this.timer);
        this.detachers.forEach((detach) => detach());
        this.detachers = [];
    }
}
