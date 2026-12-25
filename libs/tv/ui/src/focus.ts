import {
    isBackKey,
    isEraseKey,
    mediaKeyAction,
    type TvMediaAction,
} from '@iptvnator/tv/util';
import { registerTvKeys } from './platform';
import { focusInView, focusWithoutScroll, revealFocus } from './focus-scroll';
import { editingImeField, imeOwnsKey } from './ime-guard';

const selectors =
    'button:not(:disabled):not([data-tv-pointer-only]),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[data-tv-scroll]';

const textFieldSelector =
    'textarea,input:not([type="checkbox"]):not([type="radio"])';

/** The element is a text field accepting input right now (not read-only). */
export function editingText(target: Element | null): boolean {
    return (
        !!target?.matches?.(textFieldSelector) &&
        !(target as HTMLInputElement).readOnly
    );
}

/** The element is a textarea accepting input right now (not read-only). */
export function editingTextarea(target: Element | null): boolean {
    return (
        !!target?.matches?.('textarea') &&
        !(target as HTMLTextAreaElement).readOnly
    );
}

/** Backspace/legacy erase deletes text only while an actual text field is editable. */
export function backspaceEdits(event: {
    key?: string;
    keyCode?: number;
    target: EventTarget | null;
}): boolean {
    if (!isEraseKey(event)) return false;
    const target = event.target;
    if (editingImeField(target as Element | null)) return true;
    // Native keyboard events can be dispatched to the document even when the
    // editor owns focus. Never treat an explicit button target as text entry.
    const documentTarget =
        !target ||
        target === document ||
        target === document.body ||
        target === document.documentElement ||
        target === window;
    return documentTarget && editingImeField(document.activeElement);
}
/**
 * Pointer mode: set while a pointer (mouse, air mouse, Magic Remote) is in
 * use, cleared by the next remote key. Styles show pointer-only affordances
 * under `.tv-pointer`.
 */
function setPointerMode(on: boolean) {
    document.documentElement.classList.toggle('tv-pointer', on);
}

/** A moving pointer enters pointer mode and focuses buttons outside active text edits. */
export function pointerMoved(event: MouseEvent) {
    if (!event.movementX && !event.movementY) return;
    setPointerMode(true);
    // Hovering must not blur an active editor: on TV this closes its IME.
    // A deliberate native click still focuses the clicked control.
    if (editingImeField(document.activeElement)) return;
    const button = (event.target as HTMLElement | null)?.closest?.('button');
    if (
        button &&
        !button.hasAttribute('data-tv-pointer-only') &&
        button !== document.activeElement
    )
        focusWithoutScroll(button);
}

/** The element that scrolls the page: Home scrolls its rows, not `main`. */
export function pageScroller(): HTMLElement | null {
    return (
        document.querySelector<HTMLElement>('main > .home-rows') ??
        document.querySelector<HTMLElement>('main')
    );
}
/** Later portaled dialogs own navigation over an underlying Live drawer. */
export function topmostTvModal(): HTMLElement | undefined {
    const modals = document.querySelectorAll<HTMLElement>('[data-tv-modal]');
    for (let i = modals.length - 1; i >= 0; i--)
        if (!modals[i].closest('[hidden]')) return modals[i];
    return undefined;
}
export function focusKey() {
    return (document.activeElement as HTMLElement)?.dataset.focus ?? '';
}
export function restoreFocus(
    key: string,
    fallback = '',
    scroll?: number,
    owns: () => boolean = () => true
) {
    requestAnimationFrame(() => {
        if (!owns()) return;
        const elements = Array.from(
            (topmostTvModal() ?? document).querySelectorAll<HTMLElement>(
                selectors
            )
        ).filter((e) => !!e.offsetWidth && !e.closest('[hidden]'));
        const target =
            elements.find((e) => e.dataset.focus === key) ??
            elements.find((e) => e.dataset.focus === fallback) ??
            firstFocus(elements);
        focusWithoutScroll(target);
        if (scroll !== undefined) {
            const main = pageScroller();
            if (main) main.scrollTop = scroll;
            // Virtual spacers are measured after this frame; retain their saved offset.
            if (!target?.hasAttribute('data-virtual-index'))
                revealFocus(target);
        } else revealFocus(target);
    });
}
/** A profile at the top of the rail is not the default entry point. */
function firstFocus(elements: HTMLElement[]) {
    return elements[0]?.dataset.focus === 'nav:profile'
        ? (elements.find((element) => element.dataset.focus === 'nav:home') ??
              elements[0])
        : elements[0];
}

/** On the main page, Home is always the rail entry, never the profile.
 * Modal and fullscreen scopes deliberately have no rail exit. */
function pageRailEntry(
    from: HTMLElement,
    root: Document | Element | null | undefined
) {
    if (root !== document || !from?.closest('main')) return undefined;
    const home = document.querySelector<HTMLElement>(
        'aside [data-focus="nav:home"]'
    );
    return home &&
        home.offsetWidth &&
        home.offsetHeight &&
        !home.closest('[hidden]')
        ? home
        : undefined;
}

/** A leftward step stays in the same horizontal band. Comparing centre
 * points alone can jump into the previous row, or a wider enclosing pane. */
function contentLeft(from: HTMLElement, candidates: HTMLElement[]) {
    const rect = from.getBoundingClientRect();
    return candidates.filter((item) => {
        if (!item.closest('main') || item.contains(from) || from.contains(item))
            return false;
        const other = item.getBoundingClientRect();
        const overlap =
            Math.min(rect.bottom, other.bottom) - Math.max(rect.top, other.top);
        return (
            other.right <= rect.left + 4 &&
            overlap >= Math.min(rect.height, other.height) / 2
        );
    });
}

function focusTarget(target?: HTMLElement) {
    focusInView(target);
}

/** Rows own their order, but the first item must never trap the Left key. */
function moveHorizontalRow(
    from: HTMLElement,
    direction: string,
    rail?: HTMLElement
) {
    const row = from.closest('[data-tv-horizontal]');
    if (!row) return false;
    const items = Array.from(
        row.querySelectorAll<HTMLElement>(selectors)
    ).filter(
        (item) =>
            !!item.offsetWidth &&
            !!item.offsetHeight &&
            !item.closest('[hidden]')
    );
    const index = items.indexOf(from);
    const target = items[index + (direction === 'ArrowRight' ? 1 : -1)];
    focusTarget(
        target ?? (direction === 'ArrowLeft' && index === 0 ? rail : undefined)
    );
    return true;
}

/** Vertical navigation is a same-region move, never a sideways exit to the rail. */
function pageVerticalTarget(
    from: HTMLElement,
    candidates: HTMLElement[],
    direction: string,
    region: Element
) {
    const local = candidates.filter((item) => region.contains(item));
    if (region.matches('aside'))
        return nearestTarget(from, local, direction, false);
    const adjacent = adjacentHomeRail(from, local, direction);
    if (adjacent) return adjacent.target;
    const origin = from.getBoundingClientRect();
    const down = direction === 'ArrowDown';
    const ranked: { item: HTMLElement; gap: number; alignment: number }[] = [];
    for (const item of local) {
        if (
            !verticalAvailable(item) ||
            item.contains(from) ||
            from.contains(item)
        )
            continue;
        const rect = item.getBoundingClientRect();
        const centerDelta =
            (rect.top + rect.bottom - origin.top - origin.bottom) / 2;
        const overlap =
            Math.min(origin.bottom, rect.bottom) -
            Math.max(origin.top, rect.top);
        // Differently sized controls in one row are not a vertical destination.
        if (
            centerDelta * (down ? 1 : -1) <= 3 ||
            overlap >= Math.min(rect.height, origin.height) / 2
        )
            continue;
        const gap = Math.max(
            0,
            down ? rect.top - origin.bottom : origin.top - rect.bottom
        );
        const lateralGap = Math.max(
            0,
            origin.left - rect.right,
            rect.left - origin.right
        );
        const centerGap = Math.abs(
            (rect.left + rect.right - origin.left - origin.right) / 2
        );
        ranked.push({ item, gap, alignment: lateralGap * 3 + centerGap });
    }
    const nearest = ranked.reduce(
        (gap, item) => Math.min(gap, item.gap),
        Infinity
    );
    // First reach the nearest row, then its closest column. A small tolerance
    // keeps unevenly sized controls together, including focused card transforms.
    return ranked
        .filter((item) => item.gap <= nearest + 12)
        .reduce<(typeof ranked)[number] | undefined>(
            (best, item) =>
                !best || item.alignment < best.alignment ? item : best,
            undefined
        )?.item;
}
/** Home's rail order is semantic: its earlier row may be scrolled behind
 * the fixed hero, so raw bounding boxes cannot identify the previous row. */
function adjacentHomeRail(
    from: HTMLElement,
    candidates: HTMLElement[],
    direction: string
) {
    const rail = from.closest('.home-rows .rail');
    if (!rail) return undefined;
    const rails = Array.from(
        rail.closest('.home-rows')!.querySelectorAll('.rail')
    );
    const next =
        rails[rails.indexOf(rail) + (direction === 'ArrowDown' ? 1 : -1)];
    if (!next)
        return direction === 'ArrowDown' ? { target: undefined } : undefined;
    const origin = from.getBoundingClientRect();
    let target: HTMLElement | undefined;
    let distance = Infinity;
    for (const item of candidates) {
        if (!next.contains(item) || !verticalAvailable(item)) continue;
        const rect = item.getBoundingClientRect();
        const gap = Math.abs(
            (rect.left + rect.right - origin.left - origin.right) / 2
        );
        if (gap < distance) {
            distance = gap;
            target = item;
        }
    }
    return { target };
}

function verticalAvailable(item: HTMLElement) {
    if (
        !item.getClientRects().length ||
        item.ownerDocument.defaultView?.getComputedStyle(item).visibility !==
            'visible'
    )
        return false;
    // Closed details can report a nonzero box without accepting focus.
    for (
        let closed = item.closest('details:not([open])');
        closed;
        closed = closed.parentElement?.closest('details:not([open])') ?? null
    )
        if (!closed.querySelector('summary')?.contains(item)) return false;
    return true;
}

function directionalTarget(
    from: HTMLElement,
    candidates: HTMLElement[],
    direction: string,
    horizontal: boolean,
    rail?: HTMLElement,
    page = false
) {
    if (direction === 'ArrowLeft' && rail)
        return (
            nearestTarget(
                from,
                contentLeft(from, candidates),
                direction,
                horizontal
            ) ?? rail
        );
    const home = candidates.find((item) => item.dataset.focus === 'nav:home');
    const profile = candidates.find(
        (item) => item.dataset.focus === 'nav:profile'
    );
    if (from.dataset.focus === 'nav:home' && direction === 'ArrowUp' && profile)
        return profile;
    if (
        from.dataset.focus === 'nav:profile' &&
        direction === 'ArrowDown' &&
        home
    )
        return home;

    const region = page && !horizontal ? from.closest('main,aside') : null;
    if (region)
        return pageVerticalTarget(
            from,
            candidates.filter((item) => item !== profile),
            direction,
            region
        );
    const target = nearestTarget(
        from,
        candidates.filter((item) => item !== profile),
        direction,
        horizontal
    );
    // Entering the menu from content selects Home; Up deliberately reaches
    // the profile. Without a selectable profile the existing rail is unchanged.
    if (
        profile &&
        home &&
        direction === 'ArrowLeft' &&
        !from.closest('aside') &&
        target?.closest('aside')
    )
        return home;
    return target;
}

function nearestTarget(
    from: HTMLElement,
    candidates: HTMLElement[],
    direction: string,
    horizontal: boolean
) {
    const rect = from.getBoundingClientRect();
    const sign = /Left|Up/.test(direction) ? -1 : 1;
    let score = Infinity;
    let target: HTMLElement | undefined;
    for (const element of candidates) {
        const r = element.getBoundingClientRect();
        const x = r.left + r.width / 2 - rect.left - rect.width / 2;
        const y = r.top + r.height / 2 - rect.top - rect.height / 2;
        const primary = horizontal ? x : y;
        const secondary = horizontal ? y : x;
        if (primary * sign <= 3) continue;
        const distance = Math.abs(primary) + Math.abs(secondary) * 3;
        if (distance < score) {
            score = distance;
            target = element;
        }
    }
    return target;
}

function remoteDirection(event: KeyboardEvent) {
    const directions: Record<number, string> = {
        37: 'ArrowLeft',
        38: 'ArrowUp',
        39: 'ArrowRight',
        40: 'ArrowDown',
    };
    return directions[event.keyCode] ?? event.key ?? '';
}
/** If a refreshed row removed its focused button, a vertical key recovers
 * inside the last owning region instead of treating the page as rail entry. */
function rememberPageRegion() {
    let region = document.activeElement?.closest('main,aside')?.tagName;
    const remember = (event: FocusEvent) => {
        const target = (event.target as Element | null)?.closest?.(
            'main,aside'
        );
        if (target) region = target.tagName;
    };
    document.addEventListener('focusin', remember);
    return {
        candidates: (items: HTMLElement[]) =>
            region
                ? items.filter(
                      (item) =>
                          item.closest(region!.toLowerCase()) &&
                          verticalAvailable(item)
                  )
                : items,
        dispose: () => document.removeEventListener('focusin', remember),
    };
}

function recoverPageFocus(
    candidates: HTMLElement[],
    pageFocus: ReturnType<typeof rememberPageRegion>,
    horizontal: boolean,
    root: ParentNode | null
) {
    firstFocus(
        !horizontal && root === document
            ? pageFocus.candidates(candidates)
            : candidates
    )?.focus();
}

export function installRemote(
    back: () => void,
    fullscreen: () => boolean,
    playerKey: (action: TvMediaAction) => void
) {
    registerTvKeys();
    const pageFocus = rememberPageRegion();
    let lastMove = 0;
    let spaceHandled = false;
    const handler = (event: KeyboardEvent) => {
        if (imeOwnsKey(event)) return;
        const code = event.keyCode;
        const direction = remoteDirection(event);
        if (isBackKey(event) && !backspaceEdits(event)) {
            event.preventDefault();
            back();
            return;
        }
        const action = mediaKeyAction(code);
        if (action) {
            event.preventDefault();
            playerKey(action);
            return;
        }
        if (event.key === ' ') {
            if (!event.repeat)
                spaceHandled = spaceTogglesPlayback(event, fullscreen());
            if (spaceHandled) {
                event.preventDefault();
                if (!event.repeat) playerKey('toggle');
            }
            return;
        }
        if (!direction.startsWith('Arrow')) return;
        const from = document.activeElement as HTMLElement;
        const horizontal = /Left|Right/.test(direction);
        // Keep caret/slider movement native while a field is editable;
        // read-only fields and vertical arrows leave single-line fields.
        // Selects own vertical choice changes and leave horizontally.
        if (
            editingTextarea(from) ||
            (horizontal && editingText(from)) ||
            (!horizontal && from?.matches('select'))
        )
            return;
        event.preventDefault();
        if (event.repeat && Date.now() - lastMove < 75) return;
        lastMove = Date.now();
        const root =
            topmostTvModal() ??
            (fullscreen()
                ? document.querySelector('.native-player.fullscreen')
                : document);
        const rail = pageRailEntry(from, root);
        if (horizontal && from && moveHorizontalRow(from, direction, rail))
            return;
        const candidates = Array.from(
            root?.querySelectorAll<HTMLElement>(selectors) ?? []
        ).filter(
            (e) =>
                e !== from &&
                !!e.offsetWidth &&
                !!e.offsetHeight &&
                !e.closest('[hidden]')
        );
        if (!from || from === document.body || !from.offsetWidth) {
            recoverPageFocus(candidates, pageFocus, horizontal, root);
            return;
        }
        const target = directionalTarget(
            from,
            candidates,
            direction,
            horizontal,
            rail,
            root === document
        );
        focusTarget(target);
    };
    // Match the handled keydown even if focus or fullscreen changed meanwhile.
    const keyup = (event: KeyboardEvent) => {
        if (event.key !== ' ') return;
        if (spaceHandled) event.preventDefault();
        spaceHandled = false;
    };
    // Capture phase: grids, rails and the guide stop arrow keys they handle,
    // and pointer mode must end for those too.
    const captureRemote = (event: KeyboardEvent) => {
        if (imeOwnsKey(event)) return;
        // A held Back must not cascade into the next screen or dismiss the
        // next overlay. Directional holds and editing Backspace remain native.
        if (event.repeat && isBackKey(event) && !backspaceEdits(event)) {
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }
        const code = event.keyCode;
        if ((code >= 37 && code <= 40) || event.key?.startsWith('Arrow'))
            setPointerMode(false);
    };
    document.addEventListener('keydown', captureRemote, true);
    document.addEventListener('keydown', handler);
    document.addEventListener('keyup', keyup);
    return () => {
        pageFocus.dispose();
        document.removeEventListener('keydown', captureRemote, true);
        document.removeEventListener('keydown', handler);
        document.removeEventListener('keyup', keyup);
    };
}

/**
 * Space toggles playback in the fullscreen player, never inside text entry.
 * The seek slider is an input too, but Space means nothing to it.
 */
function spaceTogglesPlayback(event: KeyboardEvent, fullscreen: boolean) {
    const target = event.target as Element | null;
    const slider = !!target?.matches?.('input[type="range"]');
    return (
        fullscreen &&
        event.key === ' ' &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        (slider || !editingText(target)) &&
        !document.querySelector('[data-tv-modal]')
    );
}
