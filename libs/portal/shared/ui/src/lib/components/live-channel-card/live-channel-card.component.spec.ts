import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { LiveChannelCardComponent } from './live-channel-card.component';

describe('LiveChannelCardComponent', () => {
    function render(inputs: Record<string, unknown>) {
        TestBed.configureTestingModule({
            imports: [LiveChannelCardComponent, TranslateModule.forRoot()],
        });
        const fixture = TestBed.createComponent(LiveChannelCardComponent);
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        return fixture;
    }

    const text = (root: HTMLElement, selector: string) =>
        root.querySelector(selector)?.textContent?.trim() ?? null;

    it('shows the programme on air with its progress and time', () => {
        const root = render({
            name: 'Aurora News',
            nowTitle: 'Morning Briefing',
            subtitle: 'Newsroom',
            progress: 40,
            timeRange: '18:45 – 19:05',
        }).nativeElement as HTMLElement;

        expect(text(root, '.live-channel-card__name')).toBe('Aurora News');
        expect(text(root, '.live-channel-card__now')).toBe('Morning Briefing');
        expect(text(root, '.live-channel-card__time')).toBe('18:45 – 19:05');
        expect(
            root
                .querySelector<HTMLElement>('.live-channel-card__progress i')
                ?.style.getPropertyValue('--live-progress')
        ).toBe('40');
    });

    it('falls back to the subtitle and hides the progress row without a guide', () => {
        const root = render({
            name: 'Civic One',
            subtitle: 'Newsroom',
            showProgress: false,
            note: 'Today',
        }).nativeElement as HTMLElement;

        expect(text(root, '.live-channel-card__now')).toBe('Newsroom');
        expect(text(root, '.live-channel-card__note')).toBe('Today');
        expect(
            root.querySelector('.live-channel-card__progress-row')
        ).toBeNull();
    });

    it('holds the programme line while the guide is on its way', () => {
        const root = render({ name: 'Civic One', nowPending: true })
            .nativeElement as HTMLElement;

        expect(
            root.querySelector('.live-channel-card__now-placeholder')
        ).not.toBeNull();
    });

    it('draws the fallback icon once the logo fails, and says so once', () => {
        const fixture = render({
            name: 'Civic One',
            logoUrl: 'http://localhost:3211/logo.png',
        });
        const errors: string[] = [];
        fixture.componentInstance.logoError.subscribe((url) =>
            errors.push(url)
        );
        const root = fixture.nativeElement as HTMLElement;

        root.querySelector('img')?.dispatchEvent(new Event('error'));
        fixture.detectChanges();

        expect(root.querySelector('img')).toBeNull();
        expect(text(root, 'mat-icon')).toBe('live_tv');
        expect(errors).toEqual(['http://localhost:3211/logo.png']);
    });
});
