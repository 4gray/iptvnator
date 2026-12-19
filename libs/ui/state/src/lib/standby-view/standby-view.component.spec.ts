import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { StandbyMascot } from './standby-art';
import { StandbyViewComponent } from './standby-view.component';

@Component({
    imports: [StandbyViewComponent],
    template: `
        <app-standby-view
            [mascot]="mascot()"
            plate="Ready to air"
            heading="Welcome"
            description="Add a source to start."
            [headingLevel]="level()"
            [align]="align()"
        >
            <button type="button" data-standby-wire>Add M3U</button>
        </app-standby-view>
    `,
})
class HostComponent {
    readonly mascot = signal<StandbyMascot>('welcome');
    readonly level = signal<1 | 2>(2);
    readonly align = signal<'end' | 'center'>('end');
}

describe('StandbyViewComponent', () => {
    let fixture: ComponentFixture<HostComponent>;
    let host: HTMLElement;

    beforeEach(() => {
        TestBed.configureTestingModule({ imports: [HostComponent] });
        fixture = TestBed.createComponent(HostComponent);
        host = fixture.nativeElement;
        fixture.detectChanges();
    });

    it('renders the plate, the heading, the description and the content', () => {
        expect(host.querySelector('.standby__plate')?.textContent?.trim()).toBe(
            'Ready to air'
        );
        expect(host.querySelector('h2')?.textContent?.trim()).toBe('Welcome');
        expect(
            host.querySelector('.standby__description')?.textContent
        ).toContain('Add a source to start.');
        expect(
            host.querySelector('.standby__copy button')?.textContent
        ).toContain('Add M3U');
    });

    it('names the page with an h1 when asked', () => {
        fixture.componentInstance.level.set(1);
        fixture.detectChanges();

        expect(host.querySelector('h1')?.textContent?.trim()).toBe('Welcome');
        expect(host.querySelector('h2')).toBeNull();
    });

    it('shows the drawing of its mascot, hidden from assistive tech', () => {
        const image = () =>
            host.querySelector<HTMLImageElement>('.standby__mascot-image');
        expect(image()?.getAttribute('src')).toBe(
            'assets/images/mascot/welcome.webp'
        );
        expect(host.querySelectorAll('.standby__ring')).toHaveLength(7);
        expect(
            host.querySelector('.standby__mascot')?.getAttribute('aria-hidden')
        ).toBe('true');

        fixture.componentInstance.mascot.set('sources');
        fixture.detectChanges();

        expect(image()?.getAttribute('src')).toBe(
            'assets/images/mascot/sources.webp'
        );
        expect(host.querySelectorAll('.standby__ring')).toHaveLength(3);
    });

    it('centres a long block on request', () => {
        const view = host.querySelector('app-standby-view');
        expect(view?.classList).not.toContain('app-standby-view--center');

        fixture.componentInstance.align.set('center');
        fixture.detectChanges();

        expect(view?.classList).toContain('app-standby-view--center');
    });

    it('draws no wires while nothing has a size (a test DOM)', () => {
        expect(host.querySelectorAll('.standby__wire')).toHaveLength(0);
    });
});
