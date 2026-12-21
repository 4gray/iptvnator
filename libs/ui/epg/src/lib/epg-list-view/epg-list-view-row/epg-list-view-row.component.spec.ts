import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { EpgListRow } from '../epg-list-view.utils';
import { EpgListViewRowComponent } from './epg-list-view-row.component';

function program(title = 'P', desc: string | null = null): EpgProgram {
    return {
        start: new Date().toISOString(),
        stop: new Date().toISOString(),
        channel: 'ch',
        title,
        desc,
        category: null,
    };
}

function row(overrides: Partial<EpgListRow> = {}): EpgListRow {
    return {
        program: program(),
        key: 'k',
        startMs: Date.now(),
        stopMs: Date.now() + 60_000,
        when: 'future',
        progress: null,
        isActive: false,
        canCatchUp: false,
        ...overrides,
    };
}

describe('EpgListViewRowComponent', () => {
    let fixture: ComponentFixture<EpgListViewRowComponent>;
    let component: EpgListViewRowComponent;

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [EpgListViewRowComponent, TranslateModule.forRoot()],
        });
        fixture = TestBed.createComponent(EpgListViewRowComponent);
        component = fixture.componentInstance;
    });

    it('marks an active past programme as playing (archive), not a now row', () => {
        fixture.componentRef.setInput(
            'row',
            row({ when: 'past', isActive: true })
        );
        expect(component.isPlaying()).toBe(true);

        fixture.componentRef.setInput(
            'row',
            row({ when: 'now', isActive: true })
        );
        expect(component.isPlaying()).toBe(false);
    });

    it('computes minutes left for a now row from the tick', () => {
        const stopMs = Date.now() + 25 * 60_000;
        fixture.componentRef.setInput('row', row({ when: 'now', stopMs }));
        fixture.componentRef.setInput('nowMs', Date.now());
        expect(component.minutesLeft()).toBeGreaterThanOrEqual(24);
        expect(component.minutesLeft()).toBeLessThanOrEqual(25);
    });

    it("keeps the description preview out of the main button's name", () => {
        fixture.componentRef.setInput(
            'row',
            row({ program: program('Title', 'A long synopsis') })
        );
        fixture.detectChanges();
        const desc = fixture.nativeElement.querySelector('.main .desc');
        expect(desc.textContent).toBe('A long synopsis');
        expect(desc.getAttribute('aria-hidden')).toBe('true');
    });

    it("keeps the row's actions beside its main button", () => {
        fixture.componentRef.setInput(
            'row',
            row({ when: 'past', canCatchUp: true, program: program('Recap') })
        );
        fixture.detectChanges();
        const events: string[] = [];
        component.activate.subscribe(() => events.push('activate'));
        component.watch.subscribe(() => events.push('watch'));
        component.info.subscribe(() => events.push('info'));

        const host = fixture.nativeElement as HTMLElement;
        expect(host.hasAttribute('role')).toBe(false);
        expect(host.hasAttribute('tabindex')).toBe(false);
        const buttons = [...host.querySelectorAll('button')];
        expect(buttons.map((button) => button.className)).toEqual([
            'main',
            'watch',
            'icbtn',
        ]);
        expect(buttons[0].textContent).toContain('Recap');
        for (const button of buttons) {
            expect(button.querySelector('button, [tabindex]')).toBeNull();
            button.click();
        }
        expect(events).toEqual(['activate', 'watch', 'info']);

        // The pointer can still use the rest of the row.
        host.click();
        expect(events).toEqual(['activate', 'watch', 'info', 'activate']);
    });

    it('leaves Enter and Space to the focused button', () => {
        fixture.componentRef.setInput('row', row());
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        const onParent = jest.fn();
        host.parentElement?.addEventListener('keydown', onParent);
        for (const [key, shiftKey] of [
            ['Enter', false],
            [' ', false],
            [' ', true],
        ] as const) {
            const event = new KeyboardEvent('keydown', {
                key,
                shiftKey,
                bubbles: true,
                cancelable: true,
            });
            host.querySelector('.main')?.dispatchEvent(event);
            // A prevented keydown would stop the browser's own click.
            expect(event.defaultPrevented).toBe(false);
        }
        // Space, Shift too, stays here: the player's document shortcuts
        // would pause.
        expect(onParent.mock.calls.map(([event]) => event.key)).toEqual([
            'Enter',
        ]);
    });

    it('emits activate on row click and stops propagation on watch/info', () => {
        fixture.componentRef.setInput('row', row());
        const events: string[] = [];
        component.activate.subscribe(() => events.push('activate'));
        component.watch.subscribe(() => events.push('watch'));
        component.info.subscribe(() => events.push('info'));

        component.onRowClick();
        const stop = jest.fn();
        component.onWatch({ stopPropagation: stop } as unknown as Event);
        component.onInfo({ stopPropagation: stop } as unknown as Event);

        expect(events).toEqual(['activate', 'watch', 'info']);
        expect(stop).toHaveBeenCalledTimes(2);
    });

    it('renders the temporal state and catch-up Watch affordance', () => {
        fixture.componentRef.setInput(
            'row',
            row({ when: 'past', canCatchUp: true })
        );
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        expect(host.getAttribute('data-when')).toBe('past');
        expect(host.querySelector('.watch')).not.toBeNull();
    });

    it('renders the live progress bar for a now row and hides Watch', () => {
        fixture.componentRef.setInput(
            'row',
            row({ when: 'now', progress: 40, canCatchUp: false })
        );
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;
        expect(host.getAttribute('data-when')).toBe('now');
        expect(host.querySelector('.g-now-bar')).not.toBeNull();
        expect(host.querySelector('.watch')).toBeNull();
    });
});
