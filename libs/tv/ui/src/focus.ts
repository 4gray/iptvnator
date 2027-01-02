import { directionalTarget, verticalAvailable } from './focus-direction';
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
