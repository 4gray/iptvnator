import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { PlayerVideoFitComponent } from './player-video-fit.component';

describe('PlayerVideoFitComponent', () => {
    let fixture: ComponentFixture<PlayerVideoFitComponent>;
    let owner: HTMLElement;

    beforeEach(() => {
        owner = document.createElement('div');
        TestBed.configureTestingModule({
            imports: [PlayerVideoFitComponent],
            providers: [provideTranslateService()],
        });
        fixture = TestBed.createComponent(PlayerVideoFitComponent);
        fixture.componentRef.setInput('surface', owner);
    });

    afterEach(() => {
        fixture.destroy();
        localStorage.removeItem('playerVideoFit');
    });

    it('hides button until video exists, then exposes pressed state and translated mode labels', async () => {
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="player-controls-video-fit"]'
            )
        ).toBeNull();

        owner.innerHTML = '<video></video>';
        await new Promise((resolve) => setTimeout(resolve, 0));
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="player-controls-video-fit"]'
            )
        ).not.toBeNull();
        expect(
            fixture.nativeElement
                .querySelector('button')
                ?.getAttribute('aria-pressed')
        ).toBe('false');
        expect(
            fixture.nativeElement
                .querySelector('button')
                ?.getAttribute('aria-label')
        ).toContain('PLAYER_VIDEO_FIT.TITLE');
        fixture.nativeElement.querySelector('button')?.click();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(document.body.textContent).toContain(
            'PLAYER_VIDEO_FIT.ORIGINAL'
        );
        expect(document.body.textContent).toContain('PLAYER_VIDEO_FIT.CROP');
        expect(document.body.textContent).toContain('PLAYER_VIDEO_FIT.STRETCH');
    });

    it('keeps floating controls inside the current vendor fullscreen root', async () => {
        const first = document.createElement('div');
        const replacement = document.createElement('div');
        const video = document.createElement('video');
        first.append(video);
        owner.append(first, replacement);
        document.body.append(owner);
        fixture.componentRef.setInput('floating', true);
        fixture.detectChanges();
        await fixture.whenStable();
        const control = fixture.nativeElement as HTMLElement;
        expect(control.parentElement).toBe(first);
        fixture.componentInstance.fit.select('crop');
        try {
            const nextVideo = document.createElement('video');
            video.remove();
            replacement.append(nextVideo);
            await new Promise((resolve) => setTimeout(resolve, 0));
            fixture.detectChanges();
            await fixture.whenStable();
            expect(control.parentElement).toBe(replacement);
            expect(nextVideo.style.objectFit).toBe('cover');
            fixture.destroy();
            expect(nextVideo.style.objectFit).toBe('');
        } finally {
            owner.remove();
        }
    });

    it('restores the selected mode on a different vendor surface', () => {
        fixture.componentInstance.fit.select('crop');
        expect(localStorage.getItem('playerVideoFit')).toBe('crop');
        fixture.destroy();
        fixture = TestBed.createComponent(PlayerVideoFitComponent);
        fixture.componentRef.setInput(
            'surface',
            Object.assign(owner.cloneNode(true), {
                innerHTML: '<video></video>',
            })
        );
        fixture.detectChanges();
        expect(fixture.componentInstance.mode()).toBe('crop');
        expect(
            fixture.nativeElement
                .querySelector('button')
                ?.getAttribute('aria-pressed')
        ).toBe('true');
    });
});
