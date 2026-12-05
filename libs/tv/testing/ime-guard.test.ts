import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installImeGuard } from '@iptvnator/tv/ui';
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
