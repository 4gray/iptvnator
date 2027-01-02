import { isBackKey } from '@iptvnator/tv/util';
import { backspaceEdits, topmostTvModal } from './focus';
import { editingImeField, imeOwnsKey } from './ime-guard';
import { createPortal } from 'preact/compat';
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

/** Own remote, pointer and Tab focus until the originating control is restored. */
export function TvDialog({
    title,
    close,
    children,
    className = '',
    clear = false,
}: {
    title: string;
    close: () => void;
    children: ComponentChildren;
    className?: string;
    /** Leaves the picture behind the dialog undimmed. */
    clear?: boolean;
}) {
    const root = useRef<HTMLDivElement>(null);
    const latestClose = useRef(close);
    latestClose.current = close;
    useLayoutEffect(() => {
        const origin = document.activeElement as HTMLElement;
        const panel = root.current!;
        let last: HTMLElement;
        const ownsModal = () => topmostTvModal() === panel;
        const keepFocus = (event: FocusEvent) => {
            if (!ownsModal()) return;
            const target = event.target as HTMLElement;
            if (panel.contains(target)) last = target;
            else
                (last?.isConnected
                    ? last
                    : panel.querySelector<HTMLElement>('button')
                )?.focus();
        };
        // Some TV remotes target document rather than the focused element.
        // Own Back in capture so a portaled menu cannot be bypassed.
        const onBack = (event: KeyboardEvent) => {
            if (
                !ownsModal() ||
                !isBackKey(event) ||
                backspaceEdits(event) ||
                imeOwnsKey(event)
            )
                return;
            event.preventDefault();
            event.stopImmediatePropagation();
            if (!event.repeat) latestClose.current();
        };
        document.addEventListener('focusin', keepFocus, true);
        document.addEventListener('keydown', onBack, true);
        (
            panel.querySelector<HTMLElement>('[data-dialog-initial]') ??
            panel.querySelector<HTMLElement>('button')
        )?.focus();
        return () => {
            document.removeEventListener('focusin', keepFocus, true);
            document.removeEventListener('keydown', onBack, true);
            requestAnimationFrame(() => {
                if (
                    // Never take focus back from a newly opened panel or player.
                    document.activeElement === document.body &&
                    (!topmostTvModal() || topmostTvModal()?.contains(origin)) &&
                    !origin.closest('[hidden]') &&
                    origin.isConnected &&
                    origin.offsetHeight &&
                    !origin.matches(':disabled')
                )
                    origin.focus({ preventScroll: true });
            });
        };
    }, []);
    return createPortal(
        <div
            class={`tv-dialog-backdrop ${clear ? 'clear' : ''}`}
            onClick={(event) => {
                if (event.target === event.currentTarget) close();
            }}
        >
            <div
                ref={root}
                class={`tv-dialog ${className}`}
                role="dialog"
                aria-modal="true"
                aria-label={title}
                data-tv-modal
                onMouseMove={(event) => {
                    if (!event.movementX && !event.movementY) return;
                    if (editingImeField(document.activeElement)) return;
                    const button = (
                        event.target as HTMLElement | null
                    )?.closest?.('button');
                    if (button && button !== document.activeElement)
                        button.focus({ preventScroll: true });
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Tab') {
                        const controls = Array.from(
                            root.current!.querySelectorAll<HTMLElement>(
                                'button:not(:disabled),input:not(:disabled),[data-tv-scroll]'
                            )
                        ).filter(
                            (element) =>
                                element.offsetHeight &&
                                !element.closest('[hidden]')
                        );
                        const index = controls.indexOf(
                            document.activeElement as HTMLElement
                        );
                        controls[
                            (index +
                                (event.shiftKey ? -1 : 1) +
                                controls.length) %
                                controls.length
                        ]?.focus();
                        event.preventDefault();
                        event.stopPropagation();
                    }
                }}
            >
                <div class="tv-dialog-header">
                    <h2>{title}</h2>
                    <button type="button" onClick={close}>
                        Close
                    </button>
                </div>
                {children}
            </div>
        </div>,
        document.body
    );
}
