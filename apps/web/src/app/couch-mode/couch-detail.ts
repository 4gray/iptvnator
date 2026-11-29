/** Selects Play when a film or series page opens. */

const SHELL = 'app-portal-detail-shell';
/** The page's main call to action: Play, or Resume. */
const PRIMARY =
    'app-detail-action-button .play-btn:not(.play-btn--secondary):not([disabled])';
/** The page fills in as its data arrives: look again shortly after a change. */
const SETTLE_MS = 50;

export class CouchDetailFocus {
    private readonly shells: HTMLCollectionOf<Element>;
    /** The address each detail page was last dealt with at. */
    private readonly handled = new WeakMap<Element, string>();
    private observer: MutationObserver | undefined;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private readonly takeOver = () => this.leaveAlone();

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
        this.observer = new MutationObserver(() => this.schedule());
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
        this.leaveAlone();
        button.focus();
    }

    /** The detail page on screen, unless it was already dealt with. */
    private current(): Element | null {
        const shell = this.shells[this.shells.length - 1];
        return shell && this.handled.get(shell) !== this.address()
            ? shell
            : null;
    }

    private leaveAlone(): void {
        const shell = this.current();
        if (shell) this.handled.set(shell, this.address());
    }

    private address(): string {
        return this.doc.location.href;
    }
}
