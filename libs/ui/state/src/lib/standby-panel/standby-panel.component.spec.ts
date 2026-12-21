import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    STANDBY_ART_UNITS,
    STANDBY_PEEK_ART,
} from '../standby-view/standby-art';
import { StandbyPanelComponent } from './standby-panel.component';

describe('StandbyPanelComponent', () => {
    let fixture: ComponentFixture<StandbyPanelComponent>;
    let host: HTMLElement;

    beforeEach(() => {
        TestBed.configureTestingModule({ imports: [StandbyPanelComponent] });
        fixture = TestBed.createComponent(StandbyPanelComponent);
        fixture.componentRef.setInput('heading', 'Select a channel');
        fixture.componentRef.setInput('description', 'Playback starts here.');
        host = fixture.nativeElement;
        fixture.detectChanges();
    });

    it('renders the heading and the hint', () => {
        expect(host.querySelector('h2')?.textContent?.trim()).toBe(
            'Select a channel'
        );
        expect(
            host.querySelector('.standby-panel__description')?.textContent
        ).toContain('Playback starts here.');
    });

    it('leaves the hint out when there is none', () => {
        fixture.componentRef.setInput('description', null);
        fixture.detectChanges();

        expect(host.querySelector('.standby-panel__description')).toBeNull();
    });

    it('peeks the mascot over the bottom edge, hidden from assistive tech', () => {
        const mascot = host.querySelector('.standby-panel__mascot');
        expect(mascot?.getAttribute('aria-hidden')).toBe('true');
        expect(mascot?.querySelector('img')?.getAttribute('src')).toBe(
            STANDBY_PEEK_ART.src
        );
        expect(mascot?.querySelectorAll('circle')).toHaveLength(3);
        // The part below the hands hides under the edge.
        const edge = Number(
            host.style.getPropertyValue('--standby-panel-edge')
        );
        expect(edge).toBeCloseTo(
            (STANDBY_ART_UNITS - STANDBY_PEEK_ART.edge) / STANDBY_ART_UNITS
        );
    });
});
