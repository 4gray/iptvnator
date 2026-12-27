/** A mouse wheel over a bar wider than its window scrolls it sideways. */
export function scrollChipBar(event: WheelEvent): void {
    const bar = event.currentTarget as HTMLElement;
    // A trackpad already scrolls sideways; at either end the page scrolls.
    if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) {
        return;
    }
    const before = bar.scrollLeft;
    bar.scrollLeft += event.deltaY;
    if (bar.scrollLeft !== before) event.preventDefault();
}

/** Left and Right move focus along the chips of a bar. */
export function moveChipFocus(
    event: KeyboardEvent,
    host: HTMLElement,
    selector: string
): void {
    const step =
        event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    const chips = Array.from(
        host.querySelectorAll<HTMLButtonElement>(selector)
    );
    const index = chips.indexOf(event.target as HTMLButtonElement);
    const next = chips[index + step];
    if (index < 0 || !next) return;
    event.preventDefault();
    next.focus();
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
