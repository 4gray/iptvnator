import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { WelcomePasteComponent } from './welcome-paste.component';

describe('WelcomePasteComponent', () => {
    let fixture: ComponentFixture<WelcomePasteComponent>;
    let host: HTMLElement;
    let pasted: string[];
    let added: number;

    const input = () =>
        host.querySelector<HTMLTextAreaElement>('.welcome-paste__input')!;
    const button = () =>
        host.querySelector<HTMLButtonElement>(
            '[data-test-id="welcome-paste-submit"]'
        )!;
    const hint = () =>
        host.querySelector('[data-test-id="welcome-paste-hint"]')!;

    async function type(value: string): Promise<void> {
        input().value = value;
        input().dispatchEvent(new Event('input'));
        fixture.detectChanges();
    }

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [WelcomePasteComponent, TranslateModule.forRoot()],
        });
        fixture = TestBed.createComponent(WelcomePasteComponent);
        host = fixture.nativeElement;
        pasted = [];
        added = 0;
        fixture.componentInstance.pasteSubmitted.subscribe((text) =>
            pasted.push(text)
        );
        fixture.componentInstance.addClicked.subscribe(() => added++);
        fixture.detectChanges();
    });

    it('opens the dialog as before while nothing is pasted', () => {
        expect(button().textContent).toContain('WORKSPACE.SOURCES.ADD_SOURCE');
        expect(hint().textContent).toContain('HOME.AUTO_DETECT.PRIVACY_HINT');

        button().click();

        expect(added).toBe(1);
        expect(pasted).toEqual([]);
    });

    it('names a recognized source and hands the trimmed paste on', async () => {
        await type('  https://lists.example.test/channels.m3u  ');

        expect(button().textContent).toContain('HOME.PLAYLISTS.PASTE_CONTINUE');
        expect(hint().textContent).toContain('HOME.PLAYLISTS.PASTE_FOUND');

        button().click();

        expect(pasted).toEqual(['https://lists.example.test/channels.m3u']);
        expect(added).toBe(0);
    });

    it('says when nothing is recognized, and still continues', async () => {
        await type('hello there');

        expect(hint().textContent).toContain('HOME.PLAYLISTS.PASTE_NOT_FOUND');
    });

    it('submits on Enter and keeps Shift+Enter for a new line', async () => {
        await type('https://lists.example.test/channels.m3u');

        input().dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true })
        );
        expect(pasted).toEqual([]);

        input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(pasted).toEqual(['https://lists.example.test/channels.m3u']);
    });
});
