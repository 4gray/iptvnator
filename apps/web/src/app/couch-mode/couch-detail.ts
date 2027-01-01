/** Selects Play when a film or series page opens. */

const SHELL = 'app-portal-detail-shell';
/** The page's main call to action: Play, or Resume. */
const PRIMARY =
    'app-detail-action-button .play-btn:not(.play-btn--secondary):not([disabled])';
/** The page fills in as its data arrives: look again shortly after a change. */
const SETTLE_MS = 50;
/**
 * A page keeps filling in after Play shows (ratings, description, artwork) and
 * the selection can be moved meanwhile: it is taken back for this long.
 */
export const DETAIL_HOLD_MS = 4000;

export class CouchDetailFocus {
    private readonly shells: HTMLCollectionOf<Element>;
    /** Per detail page: the address it shows and how long Play is held. */
    private readonly pages = new WeakMap<
        Element,
        { address: string; until: number }
    >();
    private observer: MutationObserver | undefined;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private readonly takeOver = () => this.release();
    private readonly lookAgain = () => this.schedule();

    constructor(
        private readonly doc: Document,
        /** False while something above the page owns the selection. */
        private readonly isFree: () => boolean
    ) {
        // A live collection: cheap to ask on every change of the page.
        this.shells = doc.getElementsByTagName(SHELL);
    }

    attach(): void {
        const view = this.doc.defaultView ?? window;
        // Once the user acts on a page, the selection is theirs.
        view.addEventListener('keydown', this.takeOver, true);
        view.addEventListener('pointerdown', this.takeOver, true);
        // The selection can move without any change of the page.
        this.doc.addEventListener('focusin', this.lookAgain, true);
        this.observer = new MutationObserver(this.lookAgain);
        this.observer.observe(this.doc.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['disabled'],
        });
        this.schedule();
    }

    detach(): void {
        const view = this.doc.defaultView ?? window;
        view.removeEventListener('keydown', this.takeOver, true);
        view.removeEventListener('pointerdown', this.takeOver, true);
        this.doc.removeEventListener('focusin', this.lookAgain, true);
        this.observer?.disconnect();
        clearTimeout(this.timer);
        this.timer = undefined;
    }

    private schedule(): void {
        if (this.timer !== undefined || this.shells.length === 0) return;
        this.timer = setTimeout(() => {
            this.timer = undefined;
            this.selectPrimary();
        }, SETTLE_MS);
    }

    private selectPrimary(): void {
        const shell = this.current();
        if (!shell || this.doc.fullscreenElement || !this.isFree()) return;
        const button = shell.querySelector<HTMLElement>(PRIMARY);
        if (!button) return;
        if (this.pages.get(shell)?.address !== this.address()) {
            this.pages.set(shell, {
                address: this.address(),
                until: Date.now() + DETAIL_HOLD_MS,
            });
        }
        if (this.doc.activeElement !== button) button.focus();
    }

    /** The detail page on screen, while Play may still be selected on it. */
    private current(): Element | null {
        const shell = this.shells[this.shells.length - 1];
        if (!shell) return null;
        const page = this.pages.get(shell);
        return page?.address === this.address() && Date.now() > page.until
            ? null
            : shell;
    }

    /** Leaves the selection to the user, e.g. for a key the page does not see. */
    release(): void {
        const shell = this.shells[this.shells.length - 1];
        if (shell) {
            this.pages.set(shell, {
                address: this.address(),
                until: -Infinity,
            });
        }
    }

    private address(): string {
        return this.doc.location.href;
    }
}
