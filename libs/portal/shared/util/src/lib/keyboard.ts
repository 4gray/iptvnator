/**
 * Returns true when the keyboard event originated inside an editable text
 * field, so global shortcuts should not fire.
 */
export function isTypingInInput(event: Event): boolean {
    const target = event.target;
    if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
    ) {
        return true;
    }
    return target instanceof HTMLElement && target.isContentEditable;
}

/**
 * Cmd/Ctrl+B, the live layouts' "hide/show the channel list" shortcut.
 * Ignored while typing, and when `host` sits behind the workspace's phone
 * context drawer: that route content is inert, but a document-level
 * listener still fires, so the host opts out instead of toggling an
 * obscured list.
 */
export function isLiveSidebarShortcut(
    event: KeyboardEvent,
    host: HTMLElement
): boolean {
    return (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 'b' &&
        !isTypingInInput(event) &&
        !host.closest('[inert]')
    );
}
