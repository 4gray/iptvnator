import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useProfileSession } from '@iptvnator/tv/feature';
import { ProfilePicker } from '@iptvnator/tv/feature/profile-picker';
import { browser } from './dom';
import { settle } from './catalog-fixtures';
import { aId, bId, server, setup, signal } from './profile-runtime-fixture';

test('fresh already-active adult card dismisses immediately without reactivation, network, checkpoint or owner retirement', async (t) => {
    let cleanup: () => void = () => undefined;
    t.after(() => cleanup());
    const dom = browser(t);
    server(t);
    const { storage } = await setup(t);
    const original = globalThis.fetch;
    const raf = globalThis.requestAnimationFrame;
    const frames: FrameRequestCallback[] = [];
    globalThis.requestAnimationFrame = (callback) => frames.push(callback);
    let requests = 0,
        protect = false,
        omit = false,
        refused = false;
    let waitForList: Promise<void> | undefined;
    globalThis.fetch = async (input, init) => {
        requests++;
        const response = await original(input, init);
        if (!new URL(String(input)).pathname.endsWith('/profiles'))
            return response;
        if (refused) return new Response(null, { status: 403 });
        await waitForList;
        const list = await response.json();
        return Response.json({
            ...list,
            revision: protect || omit ? 2 : 1,
            profiles: list.profiles
                .filter((p: { id: string }) => !omit || p.id !== bId)
                .map((p: { id: string; hasPin: boolean }) =>
                    p.id === bId && protect ? { ...p, hasPin: true } : p
                ),
        });
    };
    let result!: ReturnType<typeof useProfileSession>;
    const root = document.createElement('div');
    document.body.append(root);
    function Session() {
        result = useProfileSession();
        return h(
            'div',
            {},
            h('button', { onClick: result.openPicker }, 'Switch profile'),
            result.pickerOpen ? h(ProfilePicker, { session: result }) : null
        );
    }
    cleanup = () => {
        render(null, root);
        storage.close();
        globalThis.fetch = original;
        globalThis.requestAnimationFrame = raf;
    };
    const wait = async (check: () => boolean) => {
        for (let n = 0; n < 100 && !check(); n++)
            await act(async () => {
                await settle();
            });
        assert.ok(check());
    };
    await act(() => render(h(Session, {}), root));
    await wait(() => !!result.profiles && !result.listing);
    assert.equal(result.reselectCurrent('default'), false);
    await act(async () => result.select(bId, '', signal()));
    assert.equal(result.repo.current!.activeProfile?.id, bId);
    const originalView = result.view;
    const owner = result.repo.current!.owner;
    let stopped = 0;
    originalView.playbackGate.stop = () => {
        stopped++;
    };
    const open = async () => {
        await act(() => result.openPicker());
        await wait(() => !!result.profiles && !result.listing);
    };
    const origin = root.querySelector<HTMLButtonElement>('button')!;
    Object.defineProperty(origin, 'offsetHeight', { value: 1 });
    for (const frame of frames.splice(0)) frame(0);
    origin.focus();
    await open();
    const before = requests;
    const tile = document.querySelector<HTMLButtonElement>(
        `[data-focus="profile:${bId}"]`
    )!;
    tile.focus();
    await act(() => tile.click());
    assert.equal(result.pickerOpen, false);
    for (const frame of frames.splice(0)) frame(0);
    assert.equal(document.activeElement, origin);
    assert.equal(requests, before);
    assert.equal(result.view, originalView);
    assert.equal(result.repo.current!.owner, owner);
    assert.equal(stopped, 0);
    assert.equal(originalView.owns(), true);
    // A second same-profile request through the normal session API is also a no-op.
    await open();
    const again = requests;
    await act(async () => result.select(bId, '', signal()));
    assert.equal(requests, again);
    assert.equal(result.view, originalView);
    // A still-pending refreshed list cannot grant the shortcut.
    let release!: () => void;
    waitForList = new Promise<void>((resolve) => {
        release = resolve;
    });
    await act(() => result.openPicker());
    assert.equal(result.reselectCurrent(bId), false);
    await act(async () => {
        release();
        await settle();
    });
    waitForList = undefined;
    await wait(() => !result.listing);
    await act(() => result.closePicker());
    // Current policy changes must traverse the real verifier, not close silently.
    protect = true;
    await open();
    const changed = requests;
    assert.equal(result.reselectCurrent(bId), false);
    await act(async () => {
        await assert.rejects(result.select(bId, '', signal()));
    });
    assert.ok(requests > changed);
    assert.equal(result.pickerOpen, true);
    assert.equal(result.view, originalView);
    assert.equal(stopped, 0);
    await act(() => result.closePicker());
    protect = false;
    omit = true;
    await open();
    assert.equal(result.reselectCurrent(bId), false);
    assert.equal(result.reselectCurrent('default'), false);
    await act(() => result.closePicker());
    assert.equal(result.view, originalView);
    assert.equal(dom.window.document.querySelector('.profile-picker'), null);
    omit = false;
    refused = true;
    await act(() => result.openPicker());
    await wait(() => result.listFailed && !result.listing);
    assert.equal(result.reselectCurrent(bId), false);
    await act(async () => {
        await assert.rejects(result.select(bId, '', signal()));
    });
    assert.equal(result.pickerOpen, true);
    assert.equal(result.view, originalView);
    refused = false;
    await act(() => result.refreshProfiles());
    await wait(() => !!result.profiles && !result.listing);
    await act(async () => result.select(aId, '1234', signal()));
    assert.equal(result.repo.current!.activeProfile?.id, aId);
    await open();
    assert.equal(result.reselectCurrent(aId), false);
    await act(async () => {
        await assert.rejects(result.select(aId, '', signal()));
    });
    assert.equal(result.pickerOpen, true);
});
