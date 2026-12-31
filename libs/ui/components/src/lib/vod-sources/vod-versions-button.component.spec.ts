import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { VodVersionsButtonComponent } from './vod-versions-button.component';

describe('VodVersionsButtonComponent', () => {
    it('names the quality and the version count beside Play', async () => {
        await TestBed.configureTestingModule({
            imports: [VodVersionsButtonComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const fixture = TestBed.createComponent(VodVersionsButtonComponent);
        const host = fixture.nativeElement as HTMLElement;
        const quality = () =>
            host.querySelector('.versions__quality')?.textContent;
        const render = (value: unknown) => {
            fixture.componentRef.setInput('quality', value);
            fixture.detectChanges();
        };
        fixture.componentRef.setInput('count', 3);

        render({ value: '2160p', provenance: 'api' });
        expect(quality()).toBe('4K');
        expect(host.textContent).toContain('PORTALS.MULTI_SOURCE.VERSIONS');

        render({ value: 'HD', provenance: 'parsed' });
        expect(quality()).toBe('~HD');

        render(undefined);
        expect(quality()).toBeUndefined();
    });
});
