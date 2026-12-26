/** The elements a browser clicks when Enter is pressed on them. */
const CLICKED_BY_ENTER =
    'button, a[href], summary, input[type="button"], input[type="submit"]';

/**
 * A press of OK that can still become a long one. It acts once: on release
 * when short, or as soon as it has been held long enough.
 */
export class CouchOkPress {
    private press: {
        target: Element;
        timer: ReturnType<typeof setTimeout>;
        long: boolean;
    } | null = null;
    private replayed: Event | null = null;

    constructor(
        private readonly holdMs: number,
        private readonly onLongPress: () => void
    ) {}

    /** True from the key going down until its release. */
    get pending(): boolean {
        return this.press !== null;
    }

    /** True for the key press given to the page after a short press. */
    isReplay(event: Event): boolean {
        return event === this.replayed;
    }

    /** Takes over a key press; the caller keeps the page from acting on it. */
    start(target: Element): void {
        this.cancel();
        const press = {
            target,
            long: false,
            timer: setTimeout(() => {
                press.long = true;
                this.onLongPress();
            }, this.holdMs),
        };
        this.press = press;
    }

    release(): void {
        const press = this.press;
        this.cancel();
        if (press && !press.long && press.target.isConnected) {
            this.replay(press.target);
        }
    }

    /** Forgets the press without acting, e.g. when its release is lost. */
    cancel(): void {
        clearTimeout(this.press?.timer);
        this.press = null;
    }

    private replay(target: Element): void {
        const event = new KeyboardEvent('keydown', {
            key: 'Enter',
            code: 'Enter',
            bubbles: true,
            cancelable: true,
        });
        this.replayed = event;
        const free = target.dispatchEvent(event);
        this.replayed = null;
        // A dispatched key does not click: do what the browser would have.
        if (free && target.matches(CLICKED_BY_ENTER)) {
            (target as HTMLElement).click();
        }
    }
}
