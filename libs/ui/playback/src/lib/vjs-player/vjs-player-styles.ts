import { CSP_NONCE, DOCUMENT, inject } from '@angular/core';
import videoJs from 'video.js';
// @ts-expect-error Angular's text loader provides the stylesheet string.
import videoJsStyles from 'video.js/dist/video-js.min.css';

const VIDEO_JS_STYLE_ID = 'iptvnator-video-js-styles';

export function injectStyledVideoJs(): typeof videoJs {
    const document = inject(DOCUMENT);
    if (document.getElementById(VIDEO_JS_STYLE_ID)) return videoJs;

    const style = document.createElement('style');
    style.id = VIDEO_JS_STYLE_ID;
    const nonce = inject(CSP_NONCE);
    if (nonce) style.nonce = nonce;
    style.textContent = videoJsStyles;
    // Keep the vendor skin below app styles in the cascade.
    document.head.prepend(style);
    return videoJs;
}
