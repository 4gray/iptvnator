import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { StandbyMascot } from './standby-art';
import { StandbyViewComponent } from './standby-view.component';

@Component({
    imports: [StandbyViewComponent],
    template: `
        <app-standby-view
            [mascot]="mascot()"
            plate="Favorites: 0"
            heading="No favorites yet"
            [actionLabel]="actionLabel()"
            actionIcon="space_dashboard"
            [secondaryLabel]="secondaryLabel()"
            (action)="actions.push('action')"
            (secondaryAction)="actions.push('secondary')"
        />
    `,
})
class HostComponent {
    readonly mascot = signal<StandbyMascot>('favorites');
    readonly actionLabel = signal<string | null>('Back to dashboard');
    readonly secondaryLabel = signal<string | null>(null);
    readonly actions: string[] = [];
}

describe('StandbyViewComponent actions and motifs', () => {
    let fixture: ComponentFixture<HostComponent>;
    let host: HTMLElement;

    beforeEach(() => {
        TestBed.configureTestingModule({ imports: [HostComponent] });
        fixture = TestBed.createComponent(HostComponent);
        host = fixture.nativeElement;
        fixture.detectChanges();
    });

    const button = (kind: string) =>
        host.querySelector<HTMLButtonElement>(
            `[data-standby-action="${kind}"]`
        );

    it('renders the accent action and emits it', () => {
        expect(button('action')?.textContent).toContain('Back to dashboard');
        expect(button('action')?.classList).toContain(
            'standby__button--accent'
        );
        expect(button('secondary')).toBeNull();

        button('action')?.click();
        expect(fixture.componentInstance.actions).toEqual(['action']);
    });

    it('adds the secondary action beside it', () => {
        fixture.componentInstance.secondaryLabel.set('Add source');
        fixture.detectChanges();

        button('secondary')?.click();
        expect(fixture.componentInstance.actions).toEqual(['secondary']);
        expect(button('secondary')?.classList).not.toContain(
            'standby__button--accent'
        );
    });

    it('renders no action row without labels', () => {
        fixture.componentInstance.actionLabel.set(null);
        fixture.detectChanges();

        expect(host.querySelector('.standby__actions')).toBeNull();
    });

    it('draws a card with a heart above the Favorites mascot', () => {
        const stage = host.querySelector('.standby__stage');
        expect(stage?.getAttribute('aria-hidden')).toBe('true');
        expect(stage?.querySelector('.standby__heart')).not.toBeNull();
        expect(stage?.querySelector('.standby__tape')).toBeNull();
        expect(host.querySelector('img')?.getAttribute('src')).toBe(
            'assets/images/mascot/favorites.webp'
        );
    });

    it('draws the running time scale and progress cards for History', () => {
        fixture.componentInstance.mascot.set('history');
        fixture.detectChanges();

        const stage = host.querySelector('.standby__stage');
        expect(stage?.querySelector('.standby__tape')).not.toBeNull();
        expect(stage?.querySelector('.standby__playhead')).not.toBeNull();
        expect(stage?.querySelectorAll('.standby__progress')).toHaveLength(3);
        expect(stage?.querySelector('.standby__heart')).toBeNull();
    });

    it('draws no motif for the welcome and Sources mascots', () => {
        for (const mascot of ['welcome', 'sources'] as const) {
            fixture.componentInstance.mascot.set(mascot);
            fixture.detectChanges();
            expect(host.querySelector('.standby__stage')).toBeNull();
        }
    });
});
