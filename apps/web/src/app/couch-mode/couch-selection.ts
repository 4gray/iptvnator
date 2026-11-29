/** Where the remote's selection goes between lists, the picture and the rail. */

/** The area that shows the video. Embedded MPV has no element of its own to focus. */
const PICTURE_SELECTOR =
    'app-embedded-mpv-player .embedded-mpv-player__viewport, app-web-player-view video';
const PICTURE_ATTRIBUTE = 'data-couch-picture';
/** `tv.js` leaves the arrows to the application inside such an element. */
const PASSTHROUGH_ATTRIBUTE = 'data-tv-passthrough';
const LIST_ITEMS =
    '#live-channels, button.category-item, mat-card, [class*="episode"]';
const PLAYER_PARTS =
    'app-embedded-mpv-player, app-web-player-view, app-player-controls';
/** Where Back or Home goes when nothing was left earlier, best first. */
const LIST_FALLBACKS = [
    '#live-channels .channel-list-item.active button.channel-content',
    'button.category-item[aria-current="true"]',
    '#live-channels button.channel-content',
    'button.category-item',
    '#live-channels',
];
const RAIL_SELECTED =
    '.app-rail [aria-current="page"], .app-rail .portal-rail-link.active';

export class CouchSelection {
    /**
     * The list item left last. Lists recycle their rows, so the element is
     * checked against its text and looked up again; kept in memory only.
     */
    private last: { element: HTMLElement; text: string } | null = null;

    constructor(private readonly doc: Document) {}

    isPicture(element: EventTarget | null): boolean {
        return (
            element instanceof Element &&
            element.hasAttribute(PICTURE_ATTRIBUTE)
        );
    }

    /** False when nothing is being played. */
    selectPicture(): boolean {
        const picture = this.doc.querySelector<HTMLElement>(PICTURE_SELECTOR);
        if (!picture) return false;
        picture.setAttribute('tabindex', '-1');
        picture.setAttribute(PICTURE_ATTRIBUTE, '');
        picture.setAttribute(PASSTHROUGH_ATTRIBUTE, '');
        picture.focus({ preventScroll: true });
        return this.doc.activeElement === picture;
    }

    /** The icon of the section on screen. */
    selectSectionIcon(): void {
        const link =
            this.doc.querySelector<HTMLElement>(RAIL_SELECTED) ??
            this.doc.querySelector<HTMLElement>('.app-rail .portal-rail-link');
        link?.focus();
    }

    /** Remembers an element worth coming back to. */
    remember(element: Element | null): void {
        if (
            element instanceof HTMLElement &&
            element !== this.doc.body &&
            !this.isPicture(element) &&
            element.closest(LIST_ITEMS)
        ) {
            this.last = { element, text: element.textContent ?? '' };
        }
    }

    /** The item left last; otherwise the playing channel or a list. */
    returnToList(): void {
        const item =
            this.findLast() ??
            LIST_FALLBACKS.reduce<HTMLElement | null>(
                (found, selector) =>
                    found ?? this.doc.querySelector<HTMLElement>(selector),
                null
            );
        if (!item) {
            this.selectSectionIcon();
            return;
        }
        item.focus();
        item.scrollIntoView?.({ block: 'nearest' });
    }

    /** True when the arrows would no longer move through a list. */
    isLost(): boolean {
        const element = this.doc.activeElement;
        return (
            !element ||
            element === this.doc.body ||
            element.tagName === 'MAIN' ||
            this.isPicture(element) ||
            element.closest(PLAYER_PARTS) !== null
        );
    }

    private findLast(): HTMLElement | null {
        if (!this.last) return null;
        const { element, text } = this.last;
        if (element.isConnected && element.textContent === text) return element;
        if (!text.trim()) return null;
        return (
            Array.from(
                this.doc.getElementsByTagName(
                    element.tagName
                ) as HTMLCollectionOf<HTMLElement>
            ).find((candidate) => candidate.textContent === text) ?? null
        );
    }
}
