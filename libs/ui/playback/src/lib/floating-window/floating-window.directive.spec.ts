import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FLOATING_WINDOW, FloatingWindowPosition } from './index';

@Component({
    imports: [FLOATING_WINDOW],
    template: `
        <div data-window tabindex="0" [appFloatingWindowMove]="position">
            <button type="button">Close</button>
            <div
                data-corner
                appFloatingWindowResize="left"
                [floatingWindowPosition]="position"
            ></div>
            <div
                appFloatingWindowResize="top-left"
                [floatingWindowPosition]="position"
            ></div>
        </div>
    `,
})
class HostComponent {
    readonly position = new FloatingWindowPosition();
}

function pointer(type: string, init: Partial<PointerEvent>): PointerEvent {
    const event = new Event(type, { bubbles: true, cancelable: true });
    return Object.assign(event, {
        button: 0,
        pointerId: 1,
        ...init,
    }) as unknown as PointerEvent;
}

describe('floating window directives', () => {
    function setup() {
        const fixture = TestBed.createComponent(HostComponent);
        const { position } = fixture.componentInstance;
        position.area.set({ width: 800, height: 450 });
        position.point.set({ x: 0.5, y: 0.5 });
        fixture.detectChanges();
        const root: HTMLElement = fixture.nativeElement;
        const windowElement = root.querySelector<HTMLElement>('[data-window]');
        const corner = root.querySelector<HTMLElement>('[data-corner]');
        const button = root.querySelector<HTMLElement>('button');
        if (!windowElement || !corner || !button) throw new Error('no window');
        windowElement.setPointerCapture = vi.fn();
        corner.setPointerCapture = vi.fn();
        return { fixture, position, windowElement, corner, button };
    }

    it('drags the window and marks it while the pointer is down', () => {
        const { fixture, position, windowElement } = setup();
        const before = position.geometry();

        windowElement.dispatchEvent(
            pointer('pointerdown', { clientX: 400, clientY: 200 })
        );
        windowElement.dispatchEvent(
            pointer('pointermove', { clientX: 360, clientY: 180 })
        );
        fixture.detectChanges();

        expect(position.geometry().left).toBeCloseTo(before.left - 40);
        expect(position.geometry().top).toBeCloseTo(before.top - 20);
        expect(windowElement.classList).toContain('floating-window--dragging');

        windowElement.dispatchEvent(pointer('pointerup', {}));
        fixture.detectChanges();
        expect(windowElement.classList).not.toContain(
            'floating-window--dragging'
        );
    });

    it('leaves presses on buttons to the buttons', () => {
        const { position, button } = setup();
        button.dispatchEvent(
            pointer('pointerdown', { clientX: 400, clientY: 200 })
        );
        expect(position.dragging()).toBe(false);
    });

    it('keeps upper-left resize clicks off the surface and reports its anchored keyboard range', () => {
        const { fixture, position, windowElement } = setup();
        position.point.set({ x: 0.25, y: 0.5 });
        fixture.detectChanges();
        const grip = windowElement.querySelector<HTMLElement>(
            '[data-floating-window-resize="top-left"]'
        );
        if (!grip) throw new Error('missing upper-left grip');
        const expand = vi.fn();
        windowElement.addEventListener('click', expand);
        grip.click();
        expect(expand).not.toHaveBeenCalled();
        expect(grip.tabIndex).toBe(0);
        expect(grip.getAttribute('role')).toBe('slider');
        expect(grip.getAttribute('aria-valuemax')).toBe('436');

        const before = position.geometry();
        for (const [key, width] of [
            ['ArrowUp', '336'],
            ['Home', '240'],
            ['End', '436'],
        ]) {
            grip.dispatchEvent(
                new KeyboardEvent('keydown', { key, bubbles: true })
            );
            fixture.detectChanges();
            const after = position.geometry();
            expect(grip.getAttribute('aria-valuenow')).toBe(width);
            expect(after.left + after.width).toBeCloseTo(
                before.left + before.width
            );
            expect(after.top + after.height).toBeCloseTo(
                before.top + before.height
            );
        }
    });

    it('resizes from a corner and exposes it as a slider', () => {
        const { fixture, position, windowElement, corner } = setup();
        const before = position.geometry();

        expect(corner.getAttribute('role')).toBe('slider');
        expect(corner.getAttribute('data-floating-window-resize')).toBe('left');
        expect(corner.getAttribute('aria-valuenow')).toBe(`${before.width}`);

        corner.dispatchEvent(
            pointer('pointerdown', { clientX: 300, clientY: 300 })
        );
        corner.dispatchEvent(
            pointer('pointermove', { clientX: 260, clientY: 300 })
        );
        fixture.detectChanges();

        expect(position.dragging()).toBe(false);
        expect(position.geometry().width).toBeCloseTo(before.width + 40);
        expect(windowElement.classList).toContain('floating-window--resizing');
        expect(corner.getAttribute('aria-valuenow')).toBe(
            `${position.geometry().width}`
        );
    });
});
