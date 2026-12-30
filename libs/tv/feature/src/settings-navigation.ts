import { backspaceEdits, editingText, editingTextarea } from '@iptvnator/tv/ui';
import { isBackKey } from '@iptvnator/tv/util';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';

export const settingsCategories = [
    ['connection', 'Connection', 'Server address and connection check'],
    ['library', 'Library & sync', 'Pair TV and choose what syncs'],
    ['categories', 'Category selections', 'Source defaults & your profile'],
    ['appearance', 'Appearance', 'Home composition'],
    ['epg', 'Programme guide', 'Provider schedules'],
    ['playback', 'Playback', 'Autoplay next episode'],
    ['metadata', 'Metadata · TMDB', 'Artwork & descriptions'],
    ['remote', 'Your remote', 'Buttons & navigation'],
    ['diagnostics', 'Diagnostics', 'Activity log'],
    ['about', 'About', 'Version & device information'],
] as const;
export type SettingsCategory = (typeof settingsCategories)[number][0];
export interface SettingsMemory {
    category: SettingsCategory;
    focus?: string;
    controls: Partial<Record<SettingsCategory, string>>;
    scroll: Partial<Record<SettingsCategory, number>>;
}
// Closed <details> descendants can report dimensions in Chromium while native
// focus still refuses them. Keep entry, restoration and panel moves consistent.
function available(element: HTMLElement): boolean {
    if (
        element.matches(':disabled') ||
        !element.offsetHeight ||
        !element.getClientRects().length ||
        element.closest('[hidden]')
    )
        return false;
    let closed = element.closest<HTMLDetailsElement>('details:not([open])');
    while (closed) {
        if (!closed.querySelector('summary')?.contains(element)) return false;
        closed =
            closed.parentElement?.closest<HTMLDetailsElement>(
                'details:not([open])'
            ) ?? null;
    }
    return true;
}

/** Chrome 53 ignores focus({preventScroll:true}). Restore containing scroll
 * positions, then reveal the target only inside its owning settings pane. */
function focusSetting(target: HTMLElement | undefined | null) {
    if (!target) return;
    const positions: { element: HTMLElement; top: number; left: number }[] = [];
    for (
        let element = target.parentElement;
        element;
        element = element.parentElement
    )
        positions.push({
            element,
            top: element.scrollTop,
            left: element.scrollLeft,
        });
    target.focus({ preventScroll: true });
    for (const { element, top, left } of positions) {
        if (element.scrollTop !== top) element.scrollTop = top;
        if (element.scrollLeft !== left) element.scrollLeft = left;
    }
    const owner = target.closest<HTMLElement>(
        '[data-settings-panel],.settings-categories'
    );
    if (!owner || owner === target) return;
    const bounds = owner.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    const top = bounds.top + owner.clientTop;
    const bottom = top + owner.clientHeight;
    const left = bounds.left + owner.clientLeft;
    const right = left + owner.clientWidth;
    if (rect.top < top) owner.scrollTop += rect.top - top;
    else if (rect.bottom > bottom) owner.scrollTop += rect.bottom - bottom;
    if (rect.left < left) owner.scrollLeft += rect.left - left;
    else if (rect.right > right) owner.scrollLeft += rect.right - right;
}
/** Above the first category sits the header's phone setup. */
function focusCategoryNeighbour(
    root: HTMLElement | null,
    current: SettingsCategory,
    step: -1 | 1
) {
    const index = settingsCategories.findIndex(([id]) => id === current);
    const next = settingsCategories[index + step];
    const focusKey = next
        ? `settings:${next[0]}`
        : step < 0
          ? 'phone-start'
          : undefined;
    const target = focusKey
        ? root?.querySelector<HTMLElement>(`[data-focus="${focusKey}"]`)
        : undefined;
    if (target && available(target)) focusSetting(target);
}

export function useSettingsNavigation(memory: SettingsMemory) {
    const [category, setCategory] = useState(memory.category);
    const root = useRef<HTMLDivElement>(null);
    const categoryButton = () =>
        root.current?.querySelector<HTMLElement>(
            `[data-focus="settings:${memory.category}"]`
        );
    const panel = () =>
        root.current?.querySelector<HTMLElement>(
            `#settings-panel-${memory.category}`
        );
    const controls = () =>
        Array.from(
            panel()?.querySelectorAll<HTMLElement>(
                'button,input,select,textarea,summary'
            ) ?? []
        ).filter(available);
    const enter = () => {
        const candidates = controls();
        focusSetting(
            candidates.find(
                (element) =>
                    element.dataset.focus === memory.controls[memory.category]
            ) ??
                candidates[0] ??
                panel()
        );
    };
    useLayoutEffect(() => {
        const selected = root.current?.querySelector<HTMLElement>(
            '#settings-panel-' + category
        );
        if (selected) selected.scrollTop = memory.scroll[category] ?? 0;
    }, [category, memory]);
    useEffect(() => {
        const frame = requestAnimationFrame(() => {
            const target = Array.from(
                root.current?.querySelectorAll<HTMLElement>('[data-focus]') ??
                    []
            ).find(
                (element) =>
                    element.dataset.focus === memory.focus && available(element)
            );
            focusSetting(target ?? categoryButton());
        });
        return () => cancelAnimationFrame(frame);
    }, [memory]);
    const select = (next: SettingsCategory) => {
        memory.category = next;
        setCategory(next);
    };
    const onFocus: JSX.FocusEventHandler<HTMLDivElement> = (event) => {
        const target = event.target as HTMLElement;
        memory.focus = target.dataset.focus;
        if (target.closest('[data-settings-panel]') && target.dataset.focus)
            memory.controls[memory.category] = target.dataset.focus;
    };
    const onKeyDown: JSX.KeyboardEventHandler<HTMLDivElement> = (event) => {
        const target = event.target as HTMLElement;
        const key =
            (
                {
                    13: 'Enter',
                    37: 'ArrowLeft',
                    38: 'ArrowUp',
                    39: 'ArrowRight',
                    40: 'ArrowDown',
                } as Record<number, string>
            )[event.keyCode] ?? event.key;
        const inPanel = !!target.closest('[data-settings-panel]');
        const back = isBackKey(event) && !backspaceEdits(event);
        // Editable text inputs retain horizontal caret movement. Native
        // selects leave horizontally, as in the shared remote engine.
        if (
            inPanel &&
            (back || (key === 'ArrowLeft' && !editingText(target)))
        ) {
            event.preventDefault();
            event.stopPropagation();
            focusSetting(categoryButton());
        } else if (
            inPanel &&
            key === 'Enter' &&
            target.matches('input[type="checkbox"]')
        ) {
            event.preventDefault();
            event.stopPropagation();
            target.click();
        } else if (
            inPanel &&
            ['ArrowUp', 'ArrowDown', 'ArrowRight'].includes(key)
        ) {
            // Selects own choice keys and editable text inputs own the caret.
            // Other moves stay in this form rather than crossing categories.
            if (
                ((target.matches('select') || editingTextarea(target)) &&
                    key !== 'ArrowRight') ||
                (key === 'ArrowRight' && editingText(target))
            )
                return;
            event.preventDefault();
            event.stopPropagation();
            const candidates = controls();
            const index = candidates.indexOf(target);
            const next = candidates[index + (key === 'ArrowUp' ? -1 : 1)];
            if (next) {
                focusSetting(next);
            } else if (key === 'ArrowUp' || key === 'ArrowDown') {
                const owner = panel();
                const before = owner?.scrollTop ?? 0;
                if (owner)
                    owner.scrollTop +=
                        ((key === 'ArrowUp' ? -1 : 1) * owner.clientHeight) / 2;
                if (owner && owner.scrollTop !== before) return;
                if (key !== 'ArrowUp' || index > 0) return;
                const phone = root.current?.querySelector<HTMLElement>(
                    '[data-focus="phone-start"]'
                );
                focusSetting(
                    phone && available(phone) ? phone : categoryButton()
                );
            }
        } else if (
            target.closest('.settings-categories') &&
            (key === 'ArrowUp' || key === 'ArrowDown')
        ) {
            event.preventDefault();
            event.stopPropagation();
            focusCategoryNeighbour(
                root.current,
                memory.category,
                key === 'ArrowUp' ? -1 : 1
            );
        } else if (
            target.closest('.settings-categories') &&
            (key === 'ArrowRight' || key === 'Enter')
        ) {
            event.preventDefault();
            event.stopPropagation();
            enter();
        }
    };
    return { root, category, select, onFocus, onKeyDown };
}
