import { CSP_NONCE, DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';

const videoJs = jest.fn();
const vendorStyles = '.video-js { display: block; }';

jest.unstable_mockModule('video.js', () => ({ default: videoJs }));
jest.unstable_mockModule('video.js/dist/video-js.min.css', () => ({
    default: vendorStyles,
}));

it('installs the vendor stylesheet once with the CSP nonce before app styles', async () => {
    const styleDocument = document.implementation.createHTMLDocument();
    const appStyle = styleDocument.createElement('style');
    styleDocument.head.append(appStyle);
    TestBed.configureTestingModule({
        providers: [
            { provide: DOCUMENT, useValue: styleDocument },
            { provide: CSP_NONCE, useValue: 'test-nonce' },
        ],
    });
    const { injectStyledVideoJs } = await import('./vjs-player-styles');

    expect(TestBed.runInInjectionContext(injectStyledVideoJs)).toBe(videoJs);
    expect(TestBed.runInInjectionContext(injectStyledVideoJs)).toBe(videoJs);

    const styles = styleDocument.head.querySelectorAll('style');
    expect(styles).toHaveLength(2);
    expect(styles[0].textContent).toBe(vendorStyles);
    expect(styles[0].nonce).toBe('test-nonce');
    expect(styles[1]).toBe(appStyle);
});
