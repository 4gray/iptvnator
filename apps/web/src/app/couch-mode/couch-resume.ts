/**
 * Plays the last live channel again when the application starts, the way a TV
 * does. The category and channel are read from the page and replayed through
 * its own buttons, so locks and playback settings apply as for a click.
 */
import {
    activePersonalScope,
    personalScopeGeneration,
} from '@iptvnator/services/profiles/active-scope';
import { BACK_REQUEST_EVENT } from '@iptvnator/shared/interfaces';
import { sectionLink } from './couch-selection';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Couch mode');

const STORAGE_KEY = 'iptvnator:couch-last-live';

/** One record per profile; the Default (shared) scope keeps the plain key. */
const storageKey = (): string => {
    const scope = activePersonalScope();
    return scope === 'shared' ? STORAGE_KEY : `${STORAGE_KEY}:${scope}`;
};
/** Set once per application window: a reload must not start over. */
const DONE_KEY = 'iptvnator:couch-resumed';

export const RESUME_TIMINGS = {
    saveMs: 3000,
    pollMs: 300,
    pageMs: 30_000,
    /** The application may still be restoring its last view. */
    settleMs: 1000,
    /** A large catalogue takes a while to load. */
    categoryMs: 60_000,
    listMs: 30_000,
    /** The list of the new category replaces the previous one. */
    swapMs: 500,
    scrollMs: 120,
    playMs: 4000,
};

const LAYOUT = 'app-live-stream-layout';
const PLAYER = 'app-embedded-mpv-player, app-web-player-view';
const CHANNEL_LIST = '#live-channels';
const CHANNEL = '.channel-list-item';
const CATEGORY = 'button.category-item';
/** A list of this many screens is given up on. */
const MAX_SCROLLS = 2000;

export interface LastLiveChannel {
    url: string;
    link: string | null;
    category: string;
    channel: string;
    /** Tells channels of the same name apart. */
    id?: string;
}

const nameOf = (item: Element) =>
    item.querySelector('.channel-name')?.textContent?.trim() ?? '';

/** The portal source a live page address belongs to. */
const sourceOf = (url: string) => /\/xtreams\/([^/?#]+)/.exec(url)?.[1] ?? '';

const idOf = (item: Element) =>
    item.closest('[data-channel-id]')?.getAttribute('data-channel-id') ??
    undefined;

export class CouchResume {
    private saver: ReturnType<typeof setInterval> | undefined;
    private cancelled = false;
    /** The profile the replay started in: a switch ends it. */
    private scopeGeneration = personalScopeGeneration();
    private detachers: (() => void)[] = [];

    constructor(private readonly doc: Document) {}

    /** Resolves once the replay is over: false when the user took over. */
    start(): Promise<boolean> {
        const view = this.doc.defaultView ?? window;
        this.saver = setInterval(() => this.save(), RESUME_TIMINGS.saveMs);
        // Switched on from the settings page: the user is busy there.
        const nothing = Promise.resolve(true);
        if (view.location.href.includes('/settings')) return nothing;
        if (this.read(view.sessionStorage, DONE_KEY)) return nothing;
        this.write(view.sessionStorage, DONE_KEY, '1');
        this.scopeGeneration = personalScopeGeneration();
        const saved = this.saved();
        if (!saved) return nothing;
        // Never against the user: any input of theirs ends the replay.
        // The platform Back may reach the page as a request, not as a key.
        for (const type of [
            'keydown',
            'keyup',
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
        return this.restore(saved).then((step) => {
            const free = !this.cancelled;
            this.release();
            if (step) logger.info(`Did not resume: ${step}.`);
            return free;
        });
    }

    /** Ends the replay in progress, e.g. for a key the page does not see. */
    cancel(): void {
        this.cancelled = true;
        this.release();
    }

    stop(): void {
        clearInterval(this.saver);
        this.cancel();
    }

    /** Null once the channel plays, otherwise what stopped the replay. */
    private async restore(saved: LastLiveChannel): Promise<string | null> {
        const stopped = (step: string) =>
            this.cancelled ? 'the user took over' : step;
        const view = this.doc.defaultView ?? window;
        const onSavedPage = () =>
            sourceOf(view.location.href) === sourceOf(saved.url)
                ? this.find(LAYOUT)
                : null;
        if (!onSavedPage()) {
            if (
                !(await this.waitFor('.app-rail', RESUME_TIMINGS.pageMs)) ||
                !(await this.sleep(RESUME_TIMINGS.settleMs))
            ) {
                return stopped('the interface was not ready');
            }
            if (!onSavedPage()) this.openLivePage(saved);
            if (
                !(await this.until(onSavedPage, RESUME_TIMINGS.pageMs)) ||
                // Another source's categories may still be on screen.
                !(await this.sleep(RESUME_TIMINGS.settleMs))
            ) {
                return stopped('the live page did not open');
            }
        }

        const category = await this.until(
            () =>
                [...this.doc.querySelectorAll<HTMLElement>(CATEGORY)].find(
                    (button) =>
                        button.getAttribute('data-category-id') ===
                        saved.category
                ),
            RESUME_TIMINGS.categoryMs
        );
        if (!category) return stopped('the category is gone');
        if (category.getAttribute('aria-current') !== 'true') category.click();
        category.scrollIntoView?.({ block: 'nearest' });

        if (
            !(await this.waitFor(
                `${CHANNEL_LIST} ${CHANNEL}`,
                RESUME_TIMINGS.listMs
            )) ||
            !(await this.sleep(RESUME_TIMINGS.swapMs))
        ) {
            return stopped('the channel list did not show');
        }
        // By id first; by name if the provider has renumbered its channels.
        const item =
            (saved.id &&
                (await this.findChannel((row) => idOf(row) === saved.id))) ||
            (await this.findChannel((row) => nameOf(row) === saved.channel));
        if (!item) return stopped('the channel is gone');
        item.querySelector<HTMLElement>('button.channel-content')?.click();

        if (!(await this.waitFor(PLAYER, RESUME_TIMINGS.playMs))) {
            if (this.cancelled) return stopped('');
            // Some settings start playback on a double click only.
            item.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        }
        return null;
    }

    private openLivePage(saved: LastLiveChannel): void {
        const link = [
            ...this.doc.querySelectorAll<HTMLElement>('.app-rail a'),
        ].find((anchor) => anchor.getAttribute('href') === saved.link);
        if (link) {
            link.click();
            return;
        }
        const view = this.doc.defaultView ?? window;
        view.history.pushState(null, '', saved.url);
        view.dispatchEvent(new PopStateEvent('popstate'));
    }

    /** The list only holds the rows on screen: scroll until the channel shows. */
    private async findChannel(
        matches: (row: Element) => boolean
    ): Promise<Element | null> {
        const list = this.find(CHANNEL_LIST);
        if (!list) return null;
        list.scrollTop = 0;
        for (let scroll = 0; scroll < MAX_SCROLLS; scroll++) {
            if (!(await this.sleep(RESUME_TIMINGS.scrollMs))) return null;
            const item = [...list.querySelectorAll(CHANNEL)].find(matches);
            if (item) return item;
            if (list.scrollTop + list.clientHeight >= list.scrollHeight - 1) {
                return null;
            }
            list.scrollTop += Math.max(list.clientHeight * 0.8, 40);
        }
        return null;
    }

    /** The live category and channel playing, when both are on screen. */
    private current(): LastLiveChannel | null {
        const category = this.find(
            `${CATEGORY}[aria-current="true"]`
        )?.getAttribute('data-category-id');
        const item = this.find(`${CHANNEL_LIST} ${CHANNEL}.active`);
        const channel = item ? nameOf(item) : '';
        if (!category || !channel || !this.find(LAYOUT) || !this.find(PLAYER)) {
            return null;
        }
        return {
            url: (this.doc.defaultView ?? window).location.href,
            link: sectionLink(this.doc)?.getAttribute('href') ?? null,
            category,
            channel,
            id: item ? idOf(item) : undefined,
        };
    }

    private save(): void {
        const state = this.current();
        if (!state) return;
        const view = this.doc.defaultView ?? window;
        this.write(view.localStorage, storageKey(), JSON.stringify(state));
    }

    private saved(): LastLiveChannel | null {
        const view = this.doc.defaultView ?? window;
        try {
            const value = JSON.parse(
                this.read(view.localStorage, storageKey()) ?? 'null'
            ) as LastLiveChannel | null;
            return value?.category && value.channel ? value : null;
        } catch {
            return null;
        }
    }

    private read(storage: Storage, key: string): string | null {
        try {
            return storage.getItem(key);
        } catch {
            return null;
        }
    }

    private write(storage: Storage, key: string, value: string): void {
        try {
            storage.setItem(key, value);
        } catch {
            // Storage unavailable: nothing is remembered.
        }
    }

    private find(selector: string): HTMLElement | null {
        return this.doc.querySelector<HTMLElement>(selector);
    }

    /** False when the replay was cancelled meanwhile. */
    private async sleep(ms: number): Promise<boolean> {
        await new Promise((resolve) => setTimeout(resolve, ms));
        if (personalScopeGeneration() !== this.scopeGeneration) this.cancel();
        return !this.cancelled;
    }

    private waitFor(selector: string, ms: number) {
        return this.until(() => this.find(selector), ms);
    }

    private async until<T>(
        check: () => T | null | undefined,
        ms: number
    ): Promise<T | null> {
        const end = Date.now() + ms;
        while (!this.cancelled && Date.now() < end) {
            const value = check();
            if (value) return value;
            await this.sleep(RESUME_TIMINGS.pollMs);
        }
        return null;
    }

    private release(): void {
        this.detachers.forEach((detach) => detach());
        this.detachers = [];
    }
}
