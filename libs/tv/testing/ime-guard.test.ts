import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installImeGuard, installRemote, pointerMoved } from '@iptvnator/tv/ui';
import { browser } from './dom';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('IME guard keeps focus read-only until Enter or click starts editing', async (t) => {
    const dom = browser(t);
    const remove = installImeGuard();
    const input = dom.window.document.querySelector(
        'input'
    ) as HTMLInputElement;
    assert.equal(input.readOnly, true, 'fields are locked before focus');
    input.focus();
    assert.equal(input.readOnly, true, 'focus alone must not edit');
    const enter = new dom.window.KeyboardEvent('keydown', {
        key: 'Enter',
        keyCode: 13,
        bubbles: true,
        cancelable: true,
    });
    input.dispatchEvent(enter);
    assert.equal(enter.defaultPrevented, true);
    assert.equal(input.readOnly, false, 'explicit OK starts editing');
    assert.equal(dom.window.document.activeElement, input);
    const submit = new dom.window.KeyboardEvent('keydown', {
        key: 'Enter',
        keyCode: 13,
        bubbles: true,
        cancelable: true,
    });
    input.dispatchEvent(submit);
    assert.equal(
        submit.defaultPrevented,
        false,
        'Enter inside an editable field stays native'
    );
    let lockedWhileLeaving: boolean | undefined;
    input.addEventListener(
        'focusout',
        () => (lockedWhileLeaving = input.readOnly),
        { once: true }
    );
    input.blur();
    assert.equal(
        lockedWhileLeaving,
        false,
        'never locked while leaving: webOS 5 then reopens its keyboard on every OK'
    );
    await tick();
    assert.equal(input.readOnly, true, 'leaving restores read-only');
    input.focus();
    assert.equal(input.readOnly, true);
    input.dispatchEvent(
        new dom.window.MouseEvent('click', {
            bubbles: true,
            cancelable: true,
        })
    );
    assert.equal(input.readOnly, false, 'explicit click starts editing');
    input.blur();
    remove();
    await tick();
    input.focus();
    assert.equal(input.readOnly, false, 'cleanup removes the read-only guard');
});

test('IME guard locks fields added later before anything can focus them', async (t) => {
    const dom = browser(t);
    const remove = installImeGuard();
    const field = dom.window.document.createElement('input');
    const owned = dom.window.document.createElement('input');
    owned.readOnly = true;
    const wrapper = dom.window.document.createElement('label');
    wrapper.append(field);
    dom.window.document.body.append(wrapper, owned);
    await Promise.resolve();
    assert.equal(field.readOnly, true, 'a new field is locked at rest');
    field.focus();
    field.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', {
            key: 'Enter',
            keyCode: 13,
            bubbles: true,
            cancelable: true,
        })
    );
    assert.equal(field.readOnly, false, 'OK still starts editing');
    owned.focus();
    await tick();
    assert.equal(field.readOnly, true);
    remove();
    assert.equal(field.readOnly, false, 'cleanup releases guarded fields');
    assert.equal(owned.readOnly, true, 'app-owned read-only stays');
});

test('IME guard unlocks form fields on submit so required checks still run', async (t) => {
    const dom = browser(t);
    const form = dom.window.document.createElement('form');
    const required = dom.window.document.createElement('input');
    required.required = true;
    const save = dom.window.document.createElement('button');
    const other = dom.window.document.createElement('input');
    const locked = dom.window.document.createElement('input');
    locked.readOnly = true;
    form.append(required, other, locked, save);
    dom.window.document.body.append(form);
    const remove = installImeGuard();
    required.focus();
    assert.equal(required.readOnly, true);
    save.dispatchEvent(
        new dom.window.MouseEvent('click', {
            bubbles: true,
            cancelable: true,
        })
    );
    assert.equal(
        required.readOnly,
        false,
        'submit attempt re-enables constraint validation'
    );
    other.focus();
    required.focus();
    assert.equal(other.readOnly, true);
    const enter = () =>
        required.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', {
                key: 'Enter',
                keyCode: 13,
                bubbles: true,
                cancelable: true,
            })
        );
    enter();
    assert.equal(required.readOnly, false, 'Enter starts editing');
    enter();
    assert.equal(
        other.readOnly,
        false,
        'implicit submission also unlocks the form'
    );
    assert.equal(
        locked.readOnly,
        true,
        'fields owned by the app stay read-only'
    );
    await tick();
    assert.equal(other.readOnly, true, 'the attempt over, fields lock again');
    assert.equal(required.readOnly, false, 'the focused field stays editable');
    remove();
});

test('physical editing keys release guarded fields without consuming the key', (t) => {
    const dom = browser(t);
    const remove = installImeGuard();
    const input = dom.window.document.querySelector('input')!;
    for (const key of [
        { key: 'a' },
        { key: '@', altKey: true },
        { key: 'Dead', altKey: true },
        { key: '@', ctrlKey: true, altKey: true, modifierAltGraph: true },
        { key: 'Process' },
        { key: 'Unidentified', keyCode: 229 },
        { key: 'Enter', isComposing: true },
        { key: 'v', ctrlKey: true },
        { key: 'Delete' },
    ]) {
        input.focus();
        assert.equal(input.readOnly, true);
        const event = new dom.window.KeyboardEvent('keydown', {
            ...key,
            bubbles: true,
            cancelable: true,
        });
        input.dispatchEvent(event);
        assert.equal(input.readOnly, false, key.key);
        assert.equal(event.defaultPrevented, false, key.key);
        input.blur();
    }
    remove();
});

test('IME guard leaves range, checkbox and button inputs editable-free', (t) => {
    const dom = browser(t);
    const remove = installImeGuard();
    for (const type of ['range', 'checkbox', 'button']) {
        const control = dom.window.document.createElement('input');
        control.type = type;
        dom.window.document.body.append(control);
        control.focus();
        assert.equal(
            control.readOnly,
            false,
            `type=${type} never gains read-only focus`
        );
        control.remove();
    }
    remove();
});

test('hover leaves an actively edited search focused, but ordinary pointer focus and explicit clicks still work', async (t) => {
    const dom = browser(t);
    const document = dom.window.document;
    const input = document.querySelector('input');
    assert.ok(input);
    input.type = 'search';
    const button = document.querySelector('button');
    assert.ok(button);
    const label = document.createElement('span');
    button.append(label);
    const remove = installImeGuard();
    const hover = () => {
        const event = new dom.window.MouseEvent('mousemove', { bubbles: true });
        Object.defineProperty(event, 'movementX', { value: 5 });
        label.dispatchEvent(event);
    };
    document.addEventListener('mousemove', pointerMoved);
    input.focus();
    hover();
    assert.equal(
        document.activeElement,
        button,
        'read-only navigation remains intact'
    );
    input.focus();
    input.click();
    assert.equal(input.readOnly, false);
    input.value = `école d'été, Québec « test »`;
    hover();
    await tick();
    assert.equal(
        document.activeElement,
        input,
        'hover must not dismiss the keyboard'
    );
    assert.equal(input.readOnly, false, 'hover must not relock the search');
    assert.equal(input.value, `école d'été, Québec « test »`);
    let clicks = 0;
    button.addEventListener('click', () => clicks++);
    button.focus(); // native click focus in a browser
    button.click();
    await tick();
    assert.equal(clicks, 1, 'intentional outside click still executes');
    assert.equal(document.activeElement, button);
    assert.equal(
        input.readOnly,
        true,
        'deliberate departure still closes editing'
    );
    remove();
});

test('native IME composition owns navigation and printable legacy key collisions while editing', (t) => {
    const dom = browser(t);
    const input = dom.window.document.querySelector('input');
    assert.ok(input);
    let backs = 0;
    let actions = 0;
    const remove = installImeGuard();
    const removeRemote = installRemote(
        () => backs++,
        () => false,
        () => actions++
    );
    input.focus();
    input.click();
    for (const options of [
        { key: 'ArrowDown', keyCode: 40, isComposing: true },
        { key: 'Escape', keyCode: 27, isComposing: true },
        { key: 'Escape', keyCode: 461, isComposing: true, repeat: true },
        { key: 'é', keyCode: 461 },
        { key: 'à', keyCode: 415 },
        { key: 'œ', keyCode: 40 },
        { key: ' ', keyCode: 32 },
        { key: 'Process', keyCode: 229 },
    ]) {
        const event = new dom.window.KeyboardEvent('keydown', {
            ...options,
            bubbles: true,
            cancelable: true,
        });
        input.dispatchEvent(event);
        assert.equal(event.defaultPrevented, false, options.key);
        assert.equal(dom.window.document.activeElement, input);
    }
    // Chromium 53 can omit isComposing; composition events still identify it.
    input.dispatchEvent(
        new dom.window.CompositionEvent('compositionstart', {
            bubbles: true,
        })
    );
    const legacyArrow = () => {
        const event = new dom.window.KeyboardEvent('keydown', {
            key: 'ArrowDown',
            keyCode: 40,
            bubbles: true,
            cancelable: true,
        });
        input.dispatchEvent(event);
        return event.defaultPrevented;
    };
    assert.equal(legacyArrow(), false);
    input.dispatchEvent(
        new dom.window.CompositionEvent('compositionend', {
            bubbles: true,
        })
    );
    assert.equal(legacyArrow(), true, 'D-pad resumes after composition ends');
    assert.equal(backs, 0);
    assert.equal(actions, 0);
    const back = new dom.window.KeyboardEvent('keydown', {
        key: 'Unidentified',
        keyCode: 461,
        bubbles: true,
        cancelable: true,
    });
    input.dispatchEvent(back);
    assert.equal(
        back.defaultPrevented,
        true,
        'deliberate physical remote Back remains available'
    );
    assert.equal(backs, 1);
    removeRemote();
    remove();
});

test('legacy printable codes and French AltGr still unlock without consuming native input', async (t) => {
    const dom = browser(t);
    const input = dom.window.document.querySelector('input');
    assert.ok(input);
    const remove = installImeGuard();
    for (const options of [
        { key: 'é' },
        { key: 'ç' },
        { key: 'ù' },
        { key: ' ' },
        { key: "'" },
        { key: '"' },
        { key: '@', altKey: true, ctrlKey: true },
        { key: 'Unidentified', keyCode: 186 },
        { key: '', keyCode: 65 },
    ]) {
        input.focus();
        assert.equal(input.readOnly, true);
        const event = new dom.window.KeyboardEvent('keydown', {
            ...options,
            bubbles: true,
            cancelable: true,
        });
        input.dispatchEvent(event);
        assert.equal(input.readOnly, false, JSON.stringify(options));
        assert.equal(event.defaultPrevented, false);
        input.blur();
        await tick();
    }
    input.focus();
    input.dispatchEvent(
        new dom.window.CompositionEvent('compositionstart', { bubbles: true })
    );
    assert.equal(
        input.readOnly,
        false,
        'IME may start composition without a keydown'
    );
    remove();
});
