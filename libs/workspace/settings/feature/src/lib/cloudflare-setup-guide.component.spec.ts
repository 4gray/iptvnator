import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { CloudflareSetupGuideComponent } from './cloudflare-setup-guide.component';

describe('CloudflareSetupGuideComponent', () => {
    it('renders accessible ordered instructions and safe official links', async () => {
        TestBed.configureTestingModule({
            imports: [CloudflareSetupGuideComponent, TranslateModule.forRoot()],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            HOSTED_SERVER: {
                GUIDED_TITLE: 'Set up remote access',
                GUIDED_INTRO: 'Reuse saved credentials',
                GUIDED_ACCESS: 'Protect your hostname',
                GUIDED_DASHBOARD: 'Open dashboard',
                GUIDED_ACCESS_DOC: 'Access instructions',
                GUIDED_TUNNEL: 'Create a protected tunnel',
                GUIDED_TUNNEL_DOC: 'Tunnel instructions',
                GUIDED_VALUES: 'Copy the required values',
                GUIDED_EXTERNAL: 'Run your own connector',
                GUIDED_LIMITATION: 'Never paste an account API key',
            },
        });
        translate.use('en');
        const fixture = TestBed.createComponent(CloudflareSetupGuideComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        const root = fixture.nativeElement as HTMLElement;
        const section = root.querySelector('section')!;
        const heading = section.querySelector('h3')!;
        expect(section.getAttribute('aria-labelledby')).toBe(heading.id);
        expect(heading.textContent).toContain('Set up remote access');
        const steps = Array.from(section.querySelectorAll('ol > li'));
        expect(steps).toHaveLength(3);
        expect(steps[0].textContent).toContain('Protect your hostname');
        expect(steps[1].textContent).toContain('Create a protected tunnel');
        expect(steps[1].querySelector('code')?.textContent).toBe(
            'http://127.0.0.1:4335'
        );
        expect(steps[2].textContent).toContain('Copy the required values');
        expect(section.textContent).toContain('Reuse saved credentials');
        expect(section.textContent).toContain('Never paste an account API key');

        fixture.componentRef.setInput('managed', false);
        fixture.detectChanges();
        expect(section.textContent).toContain('Run your own connector');
        expect(section.textContent).not.toContain('Copy the required values');
        expect(section.textContent).not.toContain('Reuse saved credentials');
        expect(section.textContent).not.toContain(
            'Never paste an account API key'
        );

        const links = Array.from(section.querySelectorAll('a'));
        expect(links.map((link) => link.href)).toEqual([
            'https://dash.cloudflare.com/',
            'https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/',
            'https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/',
        ]);
        expect(links.map((link) => link.textContent?.trim())).toEqual([
            'Open dashboard',
            'Access instructions',
            'Tunnel instructions',
        ]);
        for (const link of links) {
            expect(link.target).toBe('_blank');
            expect(link.relList.contains('noopener')).toBe(true);
            expect(link.relList.contains('noreferrer')).toBe(true);
        }
        expect(section.querySelector('input, form, button')).toBeNull();
    });
});
