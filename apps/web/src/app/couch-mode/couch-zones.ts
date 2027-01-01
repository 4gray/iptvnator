/**
 * The areas of a page the Home key walks through, in a loop: section icons,
 * categories, channels (or posters and episodes), picture, past programmes.
 */
import { CouchSelection, RememberedItem } from './couch-selection';

export type CouchZone = 'rail' | 'categories' | 'list' | 'picture' | 'archive';

const ORDER: readonly CouchZone[] = [
    'rail',
    'categories',
    'list',
    'picture',
    'archive',
];

/** What belongs to an area, checked in this order. */
const AREAS: readonly (readonly [CouchZone, string])[] = [
    ['rail', '.app-rail'],
    [
        'picture',
        'app-embedded-mpv-player, app-web-player-view, app-player-controls',
    ],
    ['archive', 'app-epg-timeline, app-epg-list-view'],
    ['categories', 'app-workspace-context-panel, button.category-item'],
    [
        'list',
        '#live-channels, app-portal-channels-list, app-channel-list-container, ' +
            'app-grid-list, mat-card, [class*="episode"]',
    ],
];

const CHANNEL = 'button.channel-content';
const CHANNEL_LISTS = ['#live-channels', 'app-channel-list-container'];

const within = (containers: string[], item: string) =>
    containers.map((container) => `${container} ${item}`).join(', ');

export class CouchZones {
    private readonly left = new Map<CouchZone, RememberedItem>();

    constructor(
        private readonly doc: Document,
        private readonly selection: CouchSelection
    ) {}

    zoneOf(element: Element | null): CouchZone | null {
        if (!element) return null;
        if (this.selection.isPicture(element)) return 'picture';
        return (
            AREAS.find(([, selector]) => element.closest(selector))?.[0] ?? null
        );
    }

    /** Remembers where an area was left. */
    remember(element: Element): void {
        const zone = this.zoneOf(element);
        if (zone && zone !== 'picture' && element instanceof HTMLElement) {
            this.left.set(zone, new RememberedItem(element));
        }
    }

    /** Selects the next area present after `from`; the first one from nowhere. */
    selectNext(from: CouchZone | null): void {
        const start = from ? ORDER.indexOf(from) + 1 : 0;
        for (let step = 0; step < ORDER.length; step++) {
            if (this.select(ORDER[(start + step) % ORDER.length])) return;
        }
    }

    /** False when the page has nothing to select in that area. */
    private select(zone: CouchZone): boolean {
        if (zone === 'picture') return this.selection.selectPicture();
        if (zone === 'rail') {
            this.selection.selectSectionIcon();
            return this.zoneOf(this.doc.activeElement) === 'rail';
        }
        // A programme whose button is not shown (a short block hides it) cannot
        // take the focus: the next candidate does.
        const candidates =
            zone === 'archive' ? this.archiveTargets() : [this.target(zone)];
        for (const item of candidates) {
            if (!item) continue;
            item.focus();
            item.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
            if (this.doc.activeElement === item) return true;
        }
        return false;
    }

    /** What is in use there, else what was left there, else a sensible start. */
    private target(zone: 'categories' | 'list'): HTMLElement | null {
        const remembered = () => this.left.get(zone)?.find(this.doc) ?? null;
        switch (zone) {
            case 'categories':
                return (
                    this.find('button.category-item[aria-current="true"]') ??
                    remembered() ??
                    this.find('button.category-item:not([disabled])')
                );
            case 'list':
                return (
                    this.find(
                        within(
                            CHANNEL_LISTS,
                            `.channel-list-item.active ${CHANNEL}`
                        )
                    ) ??
                    remembered() ??
                    this.find(within(CHANNEL_LISTS, CHANNEL)) ??
                    this.find('app-grid-list mat-card, [class*="episode"]')
                );
        }
    }

    /**
     * The programme replayed, else the one left, else the replayable ones from
     * the latest back.
     */
    private archiveTargets(): (HTMLElement | null)[] {
        return [
            this.control(
                this.find(
                    '.epg-timeline__block.is-playing, app-epg-list-view-row.playing'
                ),
                'button'
            ),
            this.left.get('archive')?.find(this.doc) ?? null,
            ...this.replayable()
                .reverse()
                .map((row) =>
                    this.control(row, '.epg-timeline__watch, button.watch')
                ),
        ];
    }

    /**
     * A programme block is a container, not a control: what takes the focus is
     * the button inside it (`selector`), or the block itself when it is
     * focusable (a list row).
     */
    private control(
        block: HTMLElement | null,
        selector: string
    ): HTMLElement | null {
        if (!block || block.tabIndex >= 0) return block;
        return block.querySelector<HTMLElement>(selector) ?? block;
    }

    /** The programmes that can be replayed, in time order: the last is the most recent. */
    private replayable(): HTMLElement[] {
        const rows = this.doc.querySelectorAll<HTMLElement>(
            '.epg-timeline__block.is-past, app-epg-list-view-row[data-when="past"]'
        );
        return Array.from(rows).filter((row) =>
            row.querySelector('.epg-timeline__watch, button.watch')
        );
    }

    private find(selector: string): HTMLElement | null {
        return this.doc.querySelector<HTMLElement>(selector);
    }
}
