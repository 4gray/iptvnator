/**
 * Text-like controls whose focus must not summon the TV keyboard while the
 * user arrows through a form. OK, a click, or a physical edit starts editing.
 */
const editable =
    'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="hidden"]):not([type="file"]):not([type="image"]):not([type="color"]),textarea';

type TextField = HTMLInputElement | HTMLTextAreaElement;

function targetOf(event: Event) {
    const target = event.target as HTMLElement | null;
    return target?.matches?.(editable) ? (target as TextField) : null;
}

function isPhysicalEdit(event: KeyboardEvent) {
    const { key, altKey, ctrlKey, metaKey, shiftKey } = event;
    // Backspace still means Back until the field is editable.
    if (key === 'Delete' || (key === 'Insert' && shiftKey)) return true;
    const textKey = key.length === 1 || key === 'Dead';
    if (
        textKey &&
        ((!ctrlKey && !metaKey) || event.getModifierState('AltGraph'))
    )
        return true;
    return (ctrlKey || metaKey) && !altKey && /^[vxyz]$/i.test(key);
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
    const onKeyDown = (event: KeyboardEvent) => {
        invalidFields.clear();
        const element = targetOf(event);
        if (!element || event.defaultPrevented) return;
        if (
            event.isComposing ||
            event.key === 'Process' ||
            event.keyCode === 229
        ) {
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
    return () => {
        installed = false;
        observer?.disconnect();
        document.removeEventListener('focusin', onFocus, true);
        document.removeEventListener('focusout', onFocus, true);
        document.removeEventListener('invalid', onInvalid, true);
        document.removeEventListener('click', onClick, true);
        document.removeEventListener('keydown', onKeyDown, true);
        for (const field of document.querySelectorAll<TextField>(editable))
            release(field);
    };
}
