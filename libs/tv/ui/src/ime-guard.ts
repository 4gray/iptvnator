/**
 * Text-like controls whose focus must not summon the TV keyboard while the
 * user arrows through a form. OK, a click, or a physical edit starts editing.
 */
const editable =
    'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="hidden"]):not([type="file"]):not([type="image"]):not([type="color"]),textarea';

type TextField = HTMLInputElement | HTMLTextAreaElement;
// Chromium 53 may omit KeyboardEvent.isComposing for native IME key events.
const compositionActive = new WeakSet<TextField>();

function targetOf(event: Event) {
    const target = event.target as HTMLElement | null;
    return target?.matches?.(editable) ? (target as TextField) : null;
}

function keyboardTargetOf(event: KeyboardEvent) {
    const direct = targetOf(event);
    if (direct) return direct;
    const target = event.target;
    if (
        target &&
        target !== document &&
        target !== document.body &&
        target !== document.documentElement &&
        target !== window
    )
        return null;
    const active = document.activeElement;
    return active?.matches?.(editable) ? (active as TextField) : null;
}
function isLegacyPrintable(event: KeyboardEvent) {
    const key = event.key || '';
    const code = event.keyCode;
    return (
        (!key || key === 'Unidentified') &&
        (code === 32 ||
            (code >= 48 && code <= 90) ||
            (code >= 96 && code <= 111) ||
            (code >= 186 && code <= 222) ||
            code === 226)
    );
}

function isPhysicalEdit(event: KeyboardEvent) {
    const { altKey, ctrlKey, metaKey, shiftKey } = event;
    const key = event.key || '';
    // Backspace still means Back until the field is editable.
    if (key === 'Delete' || (key === 'Insert' && shiftKey)) return true;
    const textKey =
        key.length === 1 || key === 'Dead' || isLegacyPrintable(event);
    // Older TV engines can report AltGr as Ctrl+Alt without AltGraph state.
    if (
        textKey &&
        !metaKey &&
        (!ctrlKey || altKey || event.getModifierState?.('AltGraph'))
    )
        return true;
    return (ctrlKey || metaKey) && !altKey && /^[vxyz]$/i.test(key);
}

function composing(event: KeyboardEvent) {
    const element = keyboardTargetOf(event);
    return (
        !!event.isComposing ||
        event.key === 'Process' ||
        event.keyCode === 229 ||
        (!!element && compositionActive.has(element))
    );
}
/** An actual text editor, not a slider or other input control. */
export function editingImeField(element: Element | null): boolean {
    return !!element?.matches?.(editable) && !(element as TextField).readOnly;
}

/** Native IME/printable events must not also be interpreted as TV shortcuts. */
export function imeOwnsKey(event: KeyboardEvent): boolean {
    return (
        editingImeField(keyboardTargetOf(event)) &&
        (composing(event) || isPhysicalEdit(event))
    );
}

export function installImeGuard() {
    const guarded = new WeakSet<TextField>();
    const invalidFields = new Set<TextField>();
    let activating = false;
    let installed = true;
    const release = (element: TextField) => {
        if (guarded.delete(element)) element.readOnly = false;
    };
    // Fields are read-only before they are focused: webOS 5 opens its
    // keyboard for a field that becomes read-only only once it has focus.
    // App-owned read-only fields and the field being edited stay as they are.
    const lock = (element: TextField) => {
        if (
            !installed ||
            element.readOnly ||
            element === element.ownerDocument.activeElement ||
            !element.matches(editable)
        )
            return;
        guarded.add(element);
        element.readOnly = true;
    };
    const lockWithin = (root: ParentNode) => {
        if ((root as Element).matches?.(editable)) lock(root as TextField);
        root.querySelectorAll<TextField>(editable).forEach(lock);
    };
    // After the blur, not during it: webOS 5 keeps its keyboard attached to a
    // field made read-only while losing focus and then reopens it for every
    // OK, whichever control has focus.
    const lockLater = (element: TextField) =>
        setTimeout(() => lock(element), 0);
    const activate = (element: TextField, selectText: boolean) => {
        activating = true;
        try {
            release(element);
            // Refocus so firmwares that only summon the keyboard on a focus
            // transition fire for an already-focused field.
            if (document.activeElement === element) element.blur();
            element.focus();
            if (selectText) {
                try {
                    element.select();
                } catch {
                    /* number/email fields do not support selection */
                }
            }
        } finally {
            activating = false;
        }
    };
    const onFocus = (event: FocusEvent) => {
        const element = targetOf(event);
        if (!element || element.readOnly || activating) return;
        if (event.type === 'focusout') {
            compositionActive.delete(element);
            lockLater(element);
            return;
        }
        if (invalidFields.has(element)) {
            invalidFields.clear();
            return;
        }
        // A field added and focused before the observer saw it.
        guarded.add(element);
        element.readOnly = true;
    };
    const onInvalid = (event: Event) => {
        const element = targetOf(event);
        if (!element) return;
        // The browser focuses the first invalid field to show its message.
        if (!invalidFields.size) setTimeout(() => invalidFields.clear(), 0);
        invalidFields.add(element);
    };
    // Read-only controls are barred from constraint validation: before a
    // form can submit, its required fields must be editable again so the
    // browser can still refuse empty values. Once the attempt is over, the
    // fields that did not receive focus are locked again.
    const unlockForm = (element: HTMLElement | null) => {
        const form = element?.closest?.('form');
        if (!form) return;
        for (const field of form.querySelectorAll<TextField>(editable))
            release(field);
        setTimeout(() => lockWithin(form), 0);
    };
    const onClick = (event: MouseEvent) => {
        const element = targetOf(event);
        if (element && guarded.has(element)) return activate(element, false);
        const target = event.target as HTMLElement | null;
        const button = target?.closest?.('button');
        if (button?.type === 'submit') unlockForm(button);
    };
    const onCompositionStart = (event: CompositionEvent) => {
        const element = targetOf(event);
        if (!element) return;
        release(element);
        if (!element.readOnly) compositionActive.add(element);
    };
    const onCompositionEnd = (event: CompositionEvent) => {
        const element = targetOf(event);
        if (element) compositionActive.delete(element);
    };
    const onKeyDown = (event: KeyboardEvent) => {
        invalidFields.clear();
        const element = keyboardTargetOf(event);
        if (!element || event.defaultPrevented) return;
        if (composing(event)) {
            release(element);
            return;
        }
        if (event.keyCode !== 13 && event.key !== 'Enter') {
            if (guarded.has(element) && isPhysicalEdit(event)) release(element);
            return;
        }
        if (guarded.has(element)) {
            event.preventDefault();
            activate(element, true);
        } else {
            unlockForm(element);
        }
    };
    const Observer = document.defaultView?.MutationObserver;
    const observer =
        Observer &&
        new Observer((records) => {
            for (const record of records)
                record.addedNodes.forEach((node) => {
                    if (node.nodeType === 1) lockWithin(node as Element);
                });
        });
    observer?.observe(document, { childList: true, subtree: true });
    lockWithin(document);
    document.addEventListener('focusin', onFocus, true);
    document.addEventListener('focusout', onFocus, true);
    document.addEventListener('invalid', onInvalid, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('compositionstart', onCompositionStart, true);
    document.addEventListener('compositionend', onCompositionEnd, true);
    return () => {
        installed = false;
        observer?.disconnect();
        document.removeEventListener('focusin', onFocus, true);
        document.removeEventListener('focusout', onFocus, true);
        document.removeEventListener('invalid', onInvalid, true);
        document.removeEventListener('click', onClick, true);
        document.removeEventListener('keydown', onKeyDown, true);
        document.removeEventListener(
            'compositionstart',
            onCompositionStart,
            true
        );
        document.removeEventListener('compositionend', onCompositionEnd, true);
        for (const field of document.querySelectorAll<TextField>(editable)) {
            compositionActive.delete(field);
            release(field);
        }
    };
}
