import {
    isBackKey,
    mediaKeyAction,
    type TvMediaAction,
} from '@iptvnator/tv/util';
import { registerTvKeys } from './platform';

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

/** Backspace deletes text only while the target field is editable. */
export function backspaceEdits(event: {
    key: string;
    target: EventTarget | null;
}): boolean {
    return event.key === 'Backspace' && editingText(event.target as Element);
}

/**
 * Pointer mode: set while a pointer (mouse, air mouse, Magic Remote) is in
 * use, cleared by the next remote key. Styles show pointer-only affordances
 * under `.tv-pointer`.
 */
function setPointerMode(on: boolean) {
    document.documentElement.classList.toggle('tv-pointer', on);
}

/** A moving pointer enters pointer mode and takes focus to its button. */
export function pointerMoved(event: MouseEvent) {
    if (!event.movementX && !event.movementY) return;
    setPointerMode(true);
    const button = (event.target as HTMLElement).closest('button');
    if (
        button &&
        !button.hasAttribute('data-tv-pointer-only') &&
        button !== document.activeElement
    )
        button.focus({ preventScroll: true });
}

/** The element that scrolls the page: Home scrolls its rows, not `main`. */
export function pageScroller(): HTMLElement | null {
    return (
        document.querySelector<HTMLElement>('main > .home-rows') ??
        document.querySelector<HTMLElement>('main')
    );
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
            (
                document.querySelector('[data-tv-modal]') ?? document
            ).querySelectorAll<HTMLElement>(selectors)
        ).filter((e) => !!e.offsetWidth && !e.closest('[hidden]'));
        const target =
            elements.find((e) => e.dataset.focus === key) ??
            elements.find((e) => e.dataset.focus === fallback) ??
            firstFocus(elements);
        target?.focus();
        if (scroll !== undefined) {
            const main = pageScroller();
            if (main) main.scrollTop = scroll;
            // Virtual spacers are measured after this frame; retain their saved offset.
            if (!target?.hasAttribute('data-virtual-index'))
                target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
    });
}
/** A profile at the top of the rail is not the default entry point. */
function firstFocus(elements: HTMLElement[]) {
    return elements[0]?.dataset.focus === 'nav:profile'
        ? (elements.find((element) => element.dataset.focus === 'nav:home') ??
              elements[0])
        : elements[0];
}

function directionalTarget(
    from: HTMLElement,
    candidates: HTMLElement[],
    direction: string,
    horizontal: boolean
) {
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

let menuOrigin: { card: HTMLElement; page?: string } | undefined;
const menuPage = () =>
    document.querySelector<HTMLElement>('aside [aria-current="page"]');

/** The current page's menu entry, remembering the card to return to. */
function enterMenu(card: HTMLElement): HTMLElement | undefined {
    const entry =
        menuPage() ??
        document.querySelector<HTMLElement>('aside [data-focus="nav:home"]');
    if (!entry?.offsetWidth || document.querySelector('[data-tv-modal]'))
        return;
    menuOrigin = { card, page: menuPage()?.dataset.focus };
    return entry;
}
/** The card the menu was opened from, while its page is still shown. */
function leaveMenu(
    from: HTMLElement | null,
    direction: string
): HTMLElement | undefined {
    if (direction !== 'ArrowRight' || !from?.closest('aside')) return;
    const origin = menuOrigin;
    menuOrigin = undefined;
    return origin?.card.isConnected &&
        origin.card.offsetWidth &&
        origin.page === menuPage()?.dataset.focus
        ? origin.card
        : undefined;
}

function focusVisibly(target: HTMLElement | undefined) {
    target?.focus();
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
/** The neighbour in a row; a new Left press on the first item opens the menu. */
function rowTarget(
    row: Element,
    from: HTMLElement,
    direction: string,
    stay: boolean
): HTMLElement | undefined {
    const items = Array.from(row.querySelectorAll<HTMLElement>(selectors));
    const step = direction === 'ArrowRight' ? 1 : -1;
    const next = items[items.indexOf(from) + step];
    return next ?? (step < 0 && !stay ? enterMenu(from) : undefined);
}

export function installRemote(
    back: () => void,
    fullscreen: () => boolean,
    playerKey: (action: TvMediaAction) => void
) {
    registerTvKeys();
    let lastMove = 0;
    let spaceHandled = false;
    const handler = (event: KeyboardEvent) => {
        const code = event.keyCode;
        const direction =
            (
                {
                    37: 'ArrowLeft',
                    38: 'ArrowUp',
                    39: 'ArrowRight',
                    40: 'ArrowDown',
                } as Record<number, string>
            )[code] ?? event.key;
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
        const row = horizontal && from?.closest('[data-tv-horizontal]');
        if (row) {
            focusVisibly(
                rowTarget(row, from, direction, event.repeat || fullscreen())
            );
            return;
        }
        const origin = leaveMenu(from, direction);
        if (origin) {
            focusVisibly(origin);
            return;
        }
        const root =
            document.querySelector('[data-tv-modal]') ??
            (fullscreen()
                ? document.querySelector('.native-player.fullscreen')
                : document);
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
            firstFocus(candidates)?.focus();
            return;
        }
        const target = directionalTarget(
            from,
            candidates,
            direction,
            horizontal
        );
        focusVisibly(target);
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
        // A held Back must not cascade into the next screen or dismiss the
        // next overlay. Directional holds and editing Backspace remain native.
        if (event.repeat && isBackKey(event) && !backspaceEdits(event)) {
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }
        const code = event.keyCode;
        if ((code >= 37 && code <= 40) || event.key.startsWith('Arrow'))
            setPointerMode(false);
    };
    document.addEventListener('keydown', captureRemote, true);
    document.addEventListener('keydown', handler);
    document.addEventListener('keyup', keyup);
    return () => {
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
