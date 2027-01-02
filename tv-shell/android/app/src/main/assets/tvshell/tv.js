/*
 * IPTVnator TV shell — remote-control layer.
 *
 * Loaded by the shell's local server before the Angular bundle (same-origin
 * script, so the app's CSP `script-src 'self'` allows it). It does not touch
 * IPTVnator's code: it only listens to key events and drives focus.
 *
 *   D-pad            → spatial navigation between the app's focusable elements
 *                      (Android's FocusFinder algorithm), with "scroll and look
 *                      again" for virtual-scroll lists.
 *   Center / Enter   → activation (native for buttons/links, synthesized click
 *                      for elements this layer made focusable, fullscreen on a
 *                      focused <video> — external player when it cannot play the
 *                      format (or video.js is in error) —,
 *                      soft keyboard on text fields).
 *   Back             → window.__tvShell.back(): closes overlays (Escape), leaves
 *                      fullscreen, goes back in history, finally asks the shell
 *                      to exit.
 *   Menu             → window.__tvShell.menu(): context menu on the focused item.
 *   Media keys       → window.__tvShell.media('playpause' | 'rewind' | ...).
 *
 * Android exposes `window.TvShell.postMessage` on the local origin. Without it
 * (plain browser) a console stub is used and F9/F10/F8/F7 emulate Back/Menu/
 * Play-Pause/External player.
 */
(function () {
    'use strict';

    if (window.__tvShell) {
        return;
    }

    var DIR = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
    var FOCUS_CLASS = 'tv-focus';
    var MADE_FOCUSABLE = 'data-tv-focusable';
    var MEDIA_URL_RE = /\.(m3u8|m3u|ts|mp4|mkv|avi|mov|webm|mpd|aac|mp3|flac)(\?|#|$)|\/(live|movie|movies|series|play|stream|hls|dash|radio)\//i;

    var touchLayout = window.__tvShellTouchLayout === true ||
        (document.currentScript && document.currentScript.getAttribute('data-layout') === 'touch');
    // The desktop app's opt-in couch mode loads this layer too: the same D-pad
    // navigation, but a mouse and a keyboard stay in use and no shell listens.
    var desktopLayout = !!document.currentScript &&
        document.currentScript.getAttribute('data-layout') === 'desktop';
    var bridge = window.TvShell || null;
    var isAndroid = !!bridge && typeof bridge.postMessage === 'function';
    var api = { handheld: isAndroid && !!touchLayout };
    var lastRect = null; // where focus last was, for recycled/removed elements
    var lastMediaUrl = null;
    // MediaSource playback sessions (see installMediaSourceTracking): the first
    // request of a session is the stream, later ones never replace it.
    var session = null;     // { pinned, seen } while an MSE engine is attached
    var prevSession = null; // { pin, seen } of the session before it
    var lastMediaTitle = null;
    var currentVideo = null;
    var foreground = true;
    var navDepth = 0;
    var exitArmedUntil = 0;
    var lastArrowAt = 0;
    var heldArrow = null; // arrow pressed and not released yet: only its keydowns can be queued repeats
    var movePainted = true; // the last D-pad move has reached the screen (a held key waits for it)
    var keepScreenOn = false;

    // --------------------------------------------------------------- bridge
    function native(method) {
        var args = Array.prototype.slice.call(arguments, 1);
        if (isAndroid) {
            try {
                bridge.postMessage(JSON.stringify([method].concat(args)));
            } catch (e) {
                log('bridge.' + method + ' failed');
            }
        } else {
            log('bridge.' + method + '()');
        }
        return undefined;
    }

    function log(message) {
        if (window.__tvShellDebug || !isAndroid) {
            try {
                console.log('[tvshell] ' + message);
            } catch (e) {
                /* ignore */
            }
        }
    }

    // ---------------------------------------------------------------- style
    function installStyle() {
        var style = document.createElement('style');
        style.setAttribute('data-tvshell', '');
        style.textContent =
            '.' + FOCUS_CLASS + '{outline:3px solid var(--app-focus-ring,#7cc4ff)!important;outline-offset:2px!important;' +
            'scroll-margin:32px;box-shadow:0 0 0 3px rgba(0,0,0,.55)!important;border-radius:6px}' +
            'video.' + FOCUS_CLASS + '{outline-offset:-3px!important}' +
            // In fullscreen the picture fills the screen, so a ring on it (or on the fullscreen
            // root itself) is a frame around the TV, not a focus cue. Controls inside keep theirs.
            '.' + FOCUS_CLASS + ':fullscreen,:fullscreen video.' + FOCUS_CLASS + ',' +
            '.' + FOCUS_CLASS + ':-webkit-full-screen,:-webkit-full-screen video.' + FOCUS_CLASS +
            '{outline:none!important;box-shadow:none!important}' +
            (desktopLayout ? '' : TV_ONLY_CSS + LITE_MOTION_CSS);
        (document.head || document.documentElement).appendChild(style);
    }

    /** A television has no scrollbar to drag. */
    var TV_ONLY_CSS = 'body.tv-shell ::-webkit-scrollbar{width:0;height:0}';

    /** Motion a Stick pays for on every frame and a remote never needs (see the performance audit). */
    var LITE_MOTION_CSS =
        // A card, a category entry or a rail link animates its box-shadow for 180-200 ms when the
        // ring lands on it or leaves it: a style and paint pass per frame for two elements after
        // every press, on a device with no hover to need it.
        'body.tv-shell mat-card,body.tv-shell .nav-item,body.tv-shell .portal-rail-link{transition:none!important}' +
        // The LIVE dot's endless pulse restyles the page on every frame while a channel plays.
        'body.tv-shell .player-controls__live-dot{animation:none!important}' +
        // The "select a channel" placeholder bobs its icon forever: 60 compositor frames a second on
        // an idle list, and extra style work on every D-pad step while it shows.
        'body.tv-shell .empty-state-icon{animation:none!important}' +
        // Dashboard hero: the slideshow still advances every 8 s (the active dot's fill animation ends
        // and the app moves on), but as a cut: no 700 ms crossfade, no 8 s zoom of a full-width image,
        // no entrance animation, and the dot fills in one step. An idle home screen then draws about
        // one frame a second instead of sixty.
        // (Scoped to its host: the detail page's hero uses the same class names.)
        'html.tv-shell lib-dashboard-hero .hero__dot-fill::before{animation-timing-function:steps(1,end)!important}' +
        'html.tv-shell lib-dashboard-hero .hero__content{animation:none!important}' +
        'html.tv-shell lib-dashboard-hero .hero__backdrop,html.tv-shell lib-dashboard-hero .hero__backdrop-image{transition:none!important}';

    // ------------------------------------------------------------- geometry
    function rectOf(el) {
        var r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    }

    // Room past the viewport edges a candidate may sit in. move() opens it in the direction of
    // travel: a virtual list keeps a few rows rendered past the fold and the next one is among them.
    var reach = { top: 0, right: 0, bottom: 0, left: 0 };

    function inView(r) {
        if (r.width < 2 || r.height < 2) return false;
        return !(r.bottom < -reach.top || r.right < -reach.left ||
            r.top > window.innerHeight + reach.bottom || r.left > window.innerWidth + reach.right);
    }

    function isVisible(el) {
        if (!el.isConnected) return false;
        // The geometry first: it rejects most of a long list before the ancestor walk and the style.
        return inView(el.getBoundingClientRect()) && isShown(el);
    }

    // Transparent native inputs retain activation while their component draws the control.
    function controlSurface(el) {
        if (el.tagName !== 'INPUT') return null;
        if (el.type === 'range' && el.classList.contains('player-controls__slider--timeline')) {
            return el.closest('.player-controls__timeline-bar');
        }
        if (!/^(checkbox|radio)$/.test(el.type)) return null;
        return el.closest('mat-checkbox,mat-radio-button');
    }

    /** The ancestor walk and the computed style: asked only of the few elements that matter. */
    function isShown(el) {
        if (el.closest('[hidden],[inert],[aria-hidden="true"],.cdk-visually-hidden,.cdk-overlay-backdrop')) return false;
        // Chromium can report a box for a field inside collapsed details even
        // though it cannot receive focus. Keep the summary and its children.
        if (el.closest('details:not([open]) > :not(summary)')) return false;
        var cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none') return false;
        if (cs.opacity !== '0') return true;
        var surface = controlSurface(el);
        return !!surface && isShown(surface);
    }

    function isDisabled(el) {
        return el.disabled === true || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('mat-mdc-button-disabled');
    }

    var CANDIDATE_SELECTOR = [
        'a[href]', 'button', 'input', 'select', 'textarea', 'summary', 'video', 'audio[controls]', 'iframe',
        '[tabindex]', '[contenteditable="true"]',
        '[role="button"]', '[role="link"]', '[role="option"]', '[role="menuitem"]', '[role="menuitemcheckbox"]',
        '[role="menuitemradio"]', '[role="tab"]', '[role="checkbox"]', '[role="radio"]', '[role="switch"]',
        '[role="treeitem"]', '[role="gridcell"]', '[role="slider"]', '[role="combobox"]',
        '.mat-mdc-list-item', '.mat-mdc-card', '.mat-mdc-chip', 'mat-chip', 'mat-card', '[mat-ripple]', '[matripple]', '.mat-mdc-tab'
    ].join(',');

    var INTERACTIVE_ROLE = /^(button|link|option|menuitem|menuitemcheckbox|menuitemradio|tab|checkbox|radio|switch|treeitem|gridcell|slider|combobox|textbox|searchbox|spinbutton)$/;

    var NATIVE_FOCUSABLE = /^(a|button|input|select|textarea|summary|iframe)$/i;

    function isNativelyFocusable(el) {
        if (NATIVE_FOCUSABLE.test(el.tagName)) return !(el.tagName === 'A' && !el.hasAttribute('href'));
        if (el.hasAttribute('contenteditable')) return true;
        var tabindex = el.getAttribute('tabindex');
        return tabindex !== null && Number(tabindex) >= 0;
    }

    /** Elements with an interactive role but no tabindex are made focusable. */
    function ensureFocusable(el) {
        if (isNativelyFocusable(el)) return true;
        var role = el.getAttribute('role');
        var clickable = INTERACTIVE_ROLE.test(role || '') || el.tagName === 'VIDEO' || /mat-mdc-list-item|mat-mdc-card|mat-mdc-chip|mat-mdc-tab/.test(el.className || '') ||
            /^(mat-chip|mat-card)$/i.test(el.tagName) || el.hasAttribute('mat-ripple') || el.hasAttribute('matripple');
        var tabindex = el.getAttribute('tabindex');
        if (tabindex !== null) {
            // Negative tabindex is a landing zone unless the element is an action.
            return clickable || el.hasAttribute(MADE_FOCUSABLE);
        }
        if (!clickable) return false;
        el.setAttribute('tabindex', '-1');
        el.setAttribute(MADE_FOCUSABLE, '');
        return true;
    }

    /** Overlay content that is not a place to navigate in: toasts and tooltips. */
    var TOAST_SELECTOR = '.mat-mdc-snack-bar-container,mat-snack-bar-container,[role="status"],[role="alert"],[role="tooltip"]';

    /** Topmost applicable overlay, else the fullscreen owner or the document. */
    function navigationScope() {
        var base = document.fullscreenElement || document;
        var active = document.activeElement;
        if (active && active !== document.body) {
            var pane = active.closest('.cdk-overlay-pane');
            // A snack bar's action button must not lock the D-pad into the toast while it shows.
            if (pane && base.contains(pane) && !pane.querySelector(TOAST_SELECTOR)) return pane;
        }
        var backdrop = base.querySelector('.cdk-overlay-backdrop.cdk-overlay-backdrop-showing');
        if (backdrop) {
            var panes = base.querySelectorAll('.cdk-overlay-pane');
            for (var i = panes.length - 1; i >= 0; i--) {
                if (panes[i].querySelector('[role="dialog"],mat-dialog-container,mat-bottom-sheet-container,[role="menu"],[role="listbox"]')) return panes[i];
            }
            if (panes.length) return panes[panes.length - 1];
        }
        return base;
    }

    /** The checks that cost: the disabled state, the ancestor walk, the style, the container test. */
    function qualifies(el) {
        if (isDisabled(el) || !isShown(el) || !ensureFocusable(el)) return false;
        // Landing zones (dialog container, scroll owners, detail shells)
        // are never navigation targets: their children are.
        return !isContainerFocus(el);
    }

    /** `lazy`: geometry only; the caller asks qualifies() of the element it picks. */
    function candidates(scope, exclude, lazy) {
        var nodes = scope.querySelectorAll(CANDIDATE_SELECTOR);
        var out = [];
        for (var i = 0; i < nodes.length; i++) {
            var el = nodes[i];
            if (el === exclude || !el.isConnected) continue;
            if (el.tagName === 'INPUT' && el.type === 'hidden') continue;
            var r = el.getBoundingClientRect();
            if (!inView(r)) continue;
            if (!lazy && !qualifies(el)) continue;
            out.push({ el: el, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } });
        }
        return out;
    }

    // Android FocusFinder (frameworks/base/core/java/android/view/FocusFinder.java)
    function isCandidate(src, dest, dir) {
        var cx = (src.left + src.right) / 2;
        var cy = (src.top + src.bottom) / 2;
        switch (dir) {
            case 'left': return (src.right > dest.right || src.left >= dest.right) && src.left > dest.left && dest.right <= cx;
            case 'right': return (src.left < dest.left || src.right <= dest.left) && src.right < dest.right && dest.left >= cx;
            case 'up': return (src.bottom > dest.bottom || src.top >= dest.bottom) && src.top > dest.top && dest.bottom <= cy;
            case 'down': return (src.top < dest.top || src.bottom <= dest.top) && src.bottom < dest.bottom && dest.top >= cy;
        }
        return false;
    }

    function beamsOverlap(dir, a, b) {
        if (dir === 'left' || dir === 'right') return b.bottom > a.top && b.top < a.bottom;
        return b.right > a.left && b.left < a.right;
    }

    function isToDirectionOf(dir, src, dest) {
        switch (dir) {
            case 'left': return src.left >= dest.right;
            case 'right': return src.right <= dest.left;
            case 'up': return src.top >= dest.bottom;
            case 'down': return src.bottom <= dest.top;
        }
        return false;
    }

    function majorAxisDistance(dir, src, dest) {
        var d;
        switch (dir) {
            case 'left': d = src.left - dest.right; break;
            case 'right': d = dest.left - src.right; break;
            case 'up': d = src.top - dest.bottom; break;
            default: d = dest.top - src.bottom;
        }
        return Math.max(0, d);
    }

    function majorAxisDistanceToFarEdge(dir, src, dest) {
        var d;
        switch (dir) {
            case 'left': d = src.left - dest.left; break;
            case 'right': d = dest.right - src.right; break;
            case 'up': d = src.top - dest.top; break;
            default: d = dest.bottom - src.bottom;
        }
        return Math.max(1, d);
    }

    function minorAxisDistance(dir, src, dest) {
        if (dir === 'left' || dir === 'right') return Math.abs((src.top + src.bottom) / 2 - (dest.top + dest.bottom) / 2);
        return Math.abs((src.left + src.right) / 2 - (dest.left + dest.right) / 2);
    }

    function weightedDistance(major, minor) {
        return 13 * major * major + minor * minor;
    }

    function beamBeats(dir, src, r1, r2) {
        var r1InBeam = beamsOverlap(dir, src, r1);
        var r2InBeam = beamsOverlap(dir, src, r2);
        if (r2InBeam || !r1InBeam) return false;
        if (!isToDirectionOf(dir, src, r2)) return true;
        if (dir === 'left' || dir === 'right') return true;
        return majorAxisDistance(dir, src, r1) < majorAxisDistanceToFarEdge(dir, src, r2);
    }

    /** src covers r across its whole width (a full-width field above a row of half-width ones). */
    function spans(src, r) {
        return r.left >= src.left - 1 && r.right <= src.right + 1;
    }

    function isBetterCandidate(dir, src, r1, r2) {
        if (!isCandidate(src, r1, dir)) return false;
        if (!isCandidate(src, r2, dir)) return true;
        if (beamBeats(dir, src, r1, r2)) return true;
        if (beamBeats(dir, src, r2, r1)) return false;
        // Up/Down from a wide control into a row it spans (Username | Password under the
        // full-width Server URL): the row is entered at its first item, in reading order,
        // not at the one whose centre happens to sit nearer the middle.
        if ((dir === 'up' || dir === 'down') && spans(src, r1) && spans(src, r2) &&
            Math.abs(majorAxisDistance(dir, src, r1) - majorAxisDistance(dir, src, r2)) < 1 &&
            Math.abs(r1.left - r2.left) >= 1) {
            return r1.left < r2.left;
        }
        return weightedDistance(majorAxisDistance(dir, src, r1), minorAxisDistance(dir, src, r1)) <
            weightedDistance(majorAxisDistance(dir, src, r2), minorAxisDistance(dir, src, r2));
    }

    function findNext(dir, srcRect, scope, exclude) {
        var list = candidates(scope, exclude, true);
        var best = null;
        for (var i = 0; i < list.length; i++) {
            var c = list[i];
            if (exclude && (exclude.contains(c.el) || c.el.contains(exclude))) {
                // nested: a card and the button inside it. Allow leaving a child
                // for its parent only when the parent is in the direction.
                if (!isCandidate(srcRect, c.rect, dir)) continue;
            }
            // The geometry first; the costly checks only for an element that would take the
            // lead. A hidden or disabled element, or a container, never takes it: the ranking is
            // the one the qualified elements alone would give (the comparator is not transitive).
            if (best === null) {
                if (isCandidate(srcRect, c.rect, dir) && qualifies(c.el)) best = c;
            } else if (isBetterCandidate(dir, srcRect, c.rect, best.rect) && qualifies(c.el)) {
                best = c;
            }
        }
        return best;
    }

    // ------------------------------------------------------------ scrolling
    function scrollableAncestor(el, dir) {
        var node = el && el !== document ? el.parentElement : null;
        var vertical = dir === 'up' || dir === 'down';
        while (node && node !== document.body && node !== document.documentElement) {
            var cs = getComputedStyle(node);
            var overflow = vertical ? cs.overflowY : cs.overflowX;
            if (/(auto|scroll|overlay)/.test(overflow)) {
                var canScroll = vertical ? node.scrollHeight > node.clientHeight + 1 : node.scrollWidth > node.clientWidth + 1;
                if (canScroll) return node;
            }
            node = node.parentElement;
        }
        return document.scrollingElement || document.documentElement;
    }

    function scrollInDirection(scroller, dir, item) {
        var before = dir === 'up' || dir === 'down' ? scroller.scrollTop : scroller.scrollLeft;
        var vertical = dir === 'up' || dir === 'down';
        // From an item of a virtual list: one item's worth, so the rows it renders next are the
        // neighbours (a page at a time lands the focus far from where it was). Else 60% of a page,
        // which is how a page that ends in text is read.
        var box = item ? item.getBoundingClientRect() : null;
        var size = box ? (vertical ? box.height : box.width) : 0;
        var amount = size >= 24 ? size : vertical ? Math.max(80, scroller.clientHeight * 0.6) : Math.max(80, scroller.clientWidth * 0.6);
        var delta = dir === 'up' || dir === 'left' ? -amount : amount;
        // Never animated: the next decision reads the rects right away, and a rail with
        // `scroll-behavior: smooth` would still be moving.
        try {
            scroller.scrollTo({ top: vertical ? before + delta : scroller.scrollTop, left: vertical ? scroller.scrollLeft : before + delta, behavior: 'instant' });
        } catch (e) {
            if (vertical) scroller.scrollTop = before + delta;
            else scroller.scrollLeft = before + delta;
        }
        var after = vertical ? scroller.scrollTop : scroller.scrollLeft;
        return after !== before;
    }

    // ---------------------------------------------------------------- focus
    function paintFocus(el) {
        el.classList.add(FOCUS_CLASS);
        var surface = controlSurface(el);
        if (surface && el.type === 'range') surface = surface.querySelector('.player-controls__timeline-track') || surface;
        if (surface) surface.classList.add(FOCUS_CLASS);
    }

    // A text field reached with the D-pad must not raise the soft keyboard: the WebView shows it
    // for any focus that follows a key press, and the next arrow then lands on the keyboard
    // instead of the next control. The field is held read-only while it only has the remote's
    // focus; OK makes it editable again and opens the keyboard (see onKeyDown). Read-only rather
    // than inputmode="none": the WebView handles OK on an editable field itself, so the page
    // would never see the key that should open the keyboard.
    var TEXT_INPUT_TYPE = /^(text|search|url|email|password|tel|number)$/;
    var KEYBOARD_HELD = 'data-tv-keyboard-held';

    function isTextField(el) {
        if (el.tagName === 'TEXTAREA') return true;
        return el.tagName === 'INPUT' && TEXT_INPUT_TYPE.test((el.getAttribute('type') || 'text').toLowerCase());
    }

    function holdKeyboard(el) {
        if (!isAndroid || !isTextField(el) || el.readOnly || el.hasAttribute(KEYBOARD_HELD)) return;
        el.setAttribute(KEYBOARD_HELD, '');
        el.readOnly = true;
        el.addEventListener('blur', releaseKeyboard, { once: true });
    }

    function releaseKeyboard(elOrEvent) {
        var el = elOrEvent && elOrEvent.target ? elOrEvent.target : elOrEvent;
        if (!el || !el.hasAttribute || !el.hasAttribute(KEYBOARD_HELD)) return false;
        el.removeAttribute(KEYBOARD_HELD);
        el.readOnly = false;
        return true;
    }

    function isHardwareEdit(event) {
        var key = event.key;
        if (key === 'Backspace' || key === 'Delete' || (key === 'Insert' && event.shiftKey)) return true;
        if (key && key.length === 1 && event.getModifierState('AltGraph')) return true;
        if ((event.ctrlKey || event.metaKey) && !event.altKey) return /^[vxyz]$/i.test(key);
        return key && key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey;
    }

    /** OK on a text field: make a held field editable again, then open the keyboard. */
    function openKeyboard(el) {
        releaseKeyboard(el);
        // The next task: the field must be editable (and still focused) when the shell asks.
        setTimeout(function () {
            if (document.activeElement === el) native('showKeyboard');
        }, 0);
    }

    function setFocus(el, opts) {
        var previous = document.querySelectorAll('.' + FOCUS_CLASS);
        for (var i = 0; i < previous.length; i++) previous[i].classList.remove(FOCUS_CLASS);
        holdKeyboard(el);
        try {
            el.focus({ preventScroll: true });
        } catch (e) {
            el.focus();
        }
        paintFocus(el);
        try {
            el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' }); // never animated
        } catch (e) {
            try {
                el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            } catch (e2) {
                /* ignore */
            }
        }
        lastRect = rectOf(el);
        movePainted = false;
        requestAnimationFrame(function () {
            // This frame draws the move and fires the scroll event; the list renders the rows it
            // uncovered in the change-detection pass scheduled from it (a timer, queued before this one).
            setTimeout(function () {
                movePainted = true;
            }, 0);
        });
        if (!(opts && opts.silent)) revealPlayerControls(el);
    }

    function sourceRect() {
        var active = document.activeElement;
        if (active && active !== document.body && isVisible(active)) return rectOf(active);
        if (lastRect) return lastRect;
        return { left: -1, top: -1, right: 0, bottom: 0, width: 1, height: 1 };
    }


    /** A focus landing zone (dialog container, scroll owner, detail page) rather than an action. */
    function isContainerFocus(el) {
        if (!el || el === document.body) return false;
        if (NATIVE_FOCUSABLE.test(el.tagName) || el.tagName === 'VIDEO' || el.tagName === 'AUDIO') return false;
        var role = el.getAttribute('role');
        if (role && INTERACTIVE_ROLE.test(role)) return false;
        if (el.hasAttribute(MADE_FOCUSABLE)) return false;
        var inner = el.querySelector(CANDIDATE_SELECTOR);
        return !!inner;
    }

    function enterContainer(container) {
        var list = candidates(container, container);
        if (!list.length) return false;
        var origin = lastRect && !(lastRect.left === container.getBoundingClientRect().left && lastRect.top === container.getBoundingClientRect().top)
            ? lastRect : { left: -1e4, top: -1e4, right: -1e4, bottom: -1e4 };
        var best = null, bestScore = Infinity;
        for (var i = 0; i < list.length; i++) {
            var r = list[i].rect;
            var score = r.top * 3 + r.left; // reading order, top-left first
            if (origin.left > -1e4) {
                var dx = (r.left + r.right) / 2 - (origin.left + origin.right) / 2;
                var dy = (r.top + r.bottom) / 2 - (origin.top + origin.bottom) / 2;
                score = dx * dx + dy * dy;
            }
            if (score < bestScore) {
                bestScore = score;
                best = list[i];
            }
        }
        setFocus(best.el);
        return true;
    }

    /**
     * The entry to land on when entering the list that holds `el` from outside it: the selected
     * one, else the first. A list is the nearest ancestor (not holding `from`) with several
     * elements of `el`'s tag and first class; anything else keeps `el`.
     */
    function listEntry(el, from) {
        var token = el.classList && el.classList[0];
        if (!token || !window.CSS || !CSS.escape) return el;
        var sel = el.tagName.toLowerCase() + '.' + CSS.escape(token);
        for (var box = el.parentElement; box && box !== document.body; box = box.parentElement) {
            if (box.contains(from)) return el;
            var items = box.querySelectorAll(sel);
            if (items.length < 2) continue;
            // Only a stacked list: a toolbar (a player header's Back, Favorite, ... row) keeps the
            // nearest button, or Right would jump to its first one.
            var a = items[0].getBoundingClientRect(), b = items[1].getBoundingClientRect();
            if (b.top < a.bottom - 1) return el;
            var chosen = box.querySelector(sel + '.selected,' + sel + '.active,' + sel + '[aria-selected="true"],' +
                sel + '[aria-current]:not([aria-current="false"])');
            // The mark can sit on the entry's row instead (channel rows mark .active on the wrapper).
            for (var i = 0; !chosen && i < items.length; i++) {
                var mark = items[i].closest('.selected,.active,[aria-selected="true"]');
                if (mark && box.contains(mark) && mark !== box) chosen = items[i];
            }
            chosen = chosen || items[0];
            return chosen.isConnected && qualifies(chosen) ? chosen : el;
        }
        return el;
    }

    var SHELL_BAR_SELECTOR = 'header,aside,[role="banner"],[role="navigation"]';
    var CONTENT_SELECTOR = '.workspace-body,main,[role="main"]';

    /** The app's top bar or side rail that holds el, if it is outside the page content. */
    function shellBar(el) {
        var bar = el && el.closest ? el.closest(SHELL_BAR_SELECTOR) : null;
        if (!bar) return null;
        var content = bar.closest(CONTENT_SELECTOR);
        return content ? null : bar;
    }

    function contentScope(scope) {
        var base = scope === document ? document : scope;
        var content = base.querySelector(CONTENT_SELECTOR);
        return content && isVisible(content) ? content : null;
    }

    // The workspace body splits into a context sidebar (categories, with its own search/filter
    // header toolbar) and the content pane (the list or detail). Both live inside .workspace-body,
    // so neither is a shellBar; the sidebar's toolbar sits just to the right of the category list.
    /** 'sidebar' or 'content' for an element inside the workspace body, else null. */
    function workspacePane(el) {
        if (!el || !el.closest || !el.closest('.workspace-body')) return null;
        if (el.closest('main,[role="main"]')) return 'content';
        if (el.closest('aside')) return 'sidebar';
        return null;
    }

    /** The content pane of the workspace body that holds el, when shown. */
    function workspaceContent(el) {
        var body = el && el.closest ? el.closest('.workspace-body') : null;
        var content = body && body.querySelector('main,[role="main"]');
        return content && isVisible(content) ? content : null;
    }

    /** The sidebar or content element of el's workspace pane (the column to stay inside). */
    function paneScope(el, pane) {
        if (pane === 'content') return workspaceContent(el);
        return el && el.closest ? el.closest('aside') : null;
    }

    /** The outer left rail as a vertical column, when el sits inside it. */
    function railColumn(el) {
        return el && el.closest ? el.closest('aside.app-rail') : null;
    }

    /** The closest qualifying element of scope straight ahead of src (overlapping its beam). */
    function nearestInBeam(dir, src, scope, exclude) {
        var list = candidates(scope, exclude, true);
        var best = null, bestMajor = Infinity, bestMinor = Infinity;
        for (var i = 0; i < list.length; i++) {
            var c = list[i];
            if (exclude && (exclude.contains(c.el) || c.el.contains(exclude))) continue;
            if (!isCandidate(src, c.rect, dir) || !beamsOverlap(dir, src, c.rect)) continue;
            var major = majorAxisDistance(dir, src, c.rect), minor = minorAxisDistance(dir, src, c.rect);
            if (major > bestMajor || (major === bestMajor && minor >= bestMinor)) continue;
            if (!qualifies(c.el)) continue;
            best = c.el; bestMajor = major; bestMinor = minor;
        }
        return best;
    }

    // ---- live TV: channel zap, category hand-off, last category -----------------

    /** The playing row and its neighbours in the same list (the fullscreen panel can hold a second list). */
    function playingRows() {
        var active = document.querySelector('.channel-list-item.active');
        if (!active) return null;
        var list = active.parentElement;
        while (list && list.querySelectorAll('.channel-list-item').length < 2) list = list.parentElement;
        if (!list) return null;
        var rows = list.querySelectorAll('.channel-list-item');
        for (var i = 0; i < rows.length; i++) if (rows[i] === active) return { rows: rows, index: i };
        return null;
    }

    var zapCount = 0;

    /** Up/Down on a full-screen live picture: the previous/next channel of the list it was started from. */
    function zapChannel(dir) {
        var at = playingRows();
        // The M3U player zaps from its own state, so its virtualised list need not
        // show the playing row; the row click below is only the fallback.
        if (!at && !document.querySelector('app-video-player')) return false;
        var wasFull = !!document.fullscreenElement;
        var before = activeVideo();
        // The M3U player zaps on PageUp/PageDown itself and skips entries that would leave the
        // fullscreen player (radio, movies): use its path whenever it takes the key.
        var key = dir === 'down' ? 'PageDown' : 'PageUp';
        var ev = new KeyboardEvent('keydown', { key: key, code: key, bubbles: true, cancelable: true });
        ev.__tvshell = true;
        (document.activeElement || document.body).dispatchEvent(ev);
        if (!ev.defaultPrevented) {
            if (!at) return false;
            var next = at.rows[at.index + (dir === 'down' ? 1 : -1)];
            if (!next) return false;
            next.click();
            try { next.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ }
        }
        log('zap ' + dir + (ev.defaultPrevented ? ' (app)' : ''));
        // The app may swap the video element on a channel change, which drops fullscreen.
        // Still within the key's user activation, put the new picture back in fullscreen.
        var zap = ++zapCount, keysAtZap = keyPresses, tries = 0;
        (function settle() {
            // The user took over: another zap, Back or OK, or focus moved to another control.
            if (zap !== zapCount || keyPresses !== keysAtZap) return;
            var v = activeVideo(), now = document.activeElement;
            if (now && now !== document.body && now !== before && now !== v && now !== document.fullscreenElement) return;
            if (wasFull && !document.fullscreenElement && v && v.isConnected && v !== before) {
                // Re-enter while the key's user activation (about 5 s) still holds.
                log('zap: player replaced, back to fullscreen');
                toggleFullscreen(v);
                return;
            }
            if (v && document.fullscreenElement && document.fullscreenElement.contains(v) && now !== v &&
                (v !== before || now === document.body)) {
                ensureFocusable(v);
                setFocus(v, { silent: true });
                return; // focus is back on the picture: nothing left to settle
            }
            if (++tries < 48) setTimeout(settle, 100);
            else if (wasFull && !document.fullscreenElement && v && v.isConnected) {
                // A slow channel rebuilt the player after the key's activation ran out:
                // leave focus on the picture so one OK puts it back in fullscreen.
                if (ensureFocusable(v)) setFocus(v, { silent: true });
                log('zap: fullscreen lost on a slow channel, OK restores it');
            }
        })();
        return true;
    }

    /** OK on a live category: once its channels render, focus moves into the list. */
    function focusChannelsAfterCategory(catItem) {
        var first0 = document.querySelector('.channel-list-item');
        var started = performance.now();
        (function wait() {
            if (performance.now() - started > 6000) return; // a cold start can still be syncing the account
            var first = document.querySelector('.channel-list-item');
            var ready = first && isVisible(first) && (first !== first0 || performance.now() - started > 900);
            if (!ready || document.activeElement !== catItem) {
                if (document.activeElement !== catItem && document.activeElement !== document.body) return; // the user moved on
                setTimeout(wait, 120);
                return;
            }
            var playing = document.querySelector('.channel-list-item.active');
            var target = rowMain(playing && isVisible(playing) ? playing : first);
            ensureFocusable(target);
            setFocus(target);
            log('category -> channel list');
        })();
    }

    var LAST_LIVE_KEY = 'tvshell.lastLiveCategory:';
    var lastPath = location.pathname;
    function liveRoute(path) {
        var m = /^(.*\/live)(?:\/([^\/]+))?\/?$/.exec(path);
        return m ? { base: m[1], category: m[2] ? decodeURIComponent(m[2]) : '' } : null;
    }
    function storageGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
    function storageSet(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) { /* ignore */ } }
    // A category the user picks (mouse, touch or OK) ends a pending restore; the
    // restore's own click is not the user's choice.
    var categoryClicks = 0, restoringCategory = false;
    /** Live TV opens on the category last chosen, instead of All items every time. */
    function onCategoryClick(event) {
        var item = event.target && event.target.closest && event.target.closest('.category-item');
        var route = item && liveRoute(location.pathname);
        if (!route) return;
        if (!restoringCategory) categoryClicks++;
        // OK on the selected category clears the filter (All items): forget it as well.
        var selected = /\bselected\b/.test(item.className) || item.getAttribute('aria-current') === 'true';
        storageSet(LAST_LIVE_KEY + route.base, selected ? '' : item.getAttribute('data-category-id') || '');
    }
    function onRouteChange() {
        var path = location.pathname;
        if (path === lastPath) return;
        var prev = liveRoute(lastPath);
        lastPath = path;
        var now = liveRoute(path);
        if (!now || now.category || (prev && prev.base === now.base)) return;
        var saved = storageGet(LAST_LIVE_KEY + now.base);
        if (!saved) return;
        var started = performance.now();
        var keysAtStart = keyPresses, clicksAtStart = categoryClicks, clicks = 0, heldSince = 0;
        (function restore() {
            // Stop once the user takes over, the page changes, or nothing settles.
            if (keyPresses !== keysAtStart || categoryClicks !== clicksAtStart || location.pathname !== path || performance.now() - started > 20000) return;
            var items = document.querySelectorAll('.category-item[data-category-id]');
            var target = null;
            for (var i = 0; i < items.length; i++) {
                if (items[i].getAttribute('data-category-id') === saved && items[i].getClientRects().length) { target = items[i]; break; }
            }
            if (target) {
                var selected = /\bselected\b/.test(target.className) || target.getAttribute('aria-current') === 'true';
                if (selected) {
                    // A cold start can reset the selection when the account sync lands: hold it a moment.
                    if (!heldSince) heldSince = performance.now();
                    if (performance.now() - heldSince > 2000) return;
                } else if (target.disabled || target.getAttribute('aria-disabled') === 'true') {
                    heldSince = 0; // categories stay disabled while the account syncs
                } else if (clicks < 3) {
                    heldSince = 0;
                    clicks++;
                    restoringCategory = true;
                    try { target.click(); } finally { restoringCategory = false; }
                    log('live: restored the saved category');
                }
            }
            setTimeout(restore, 200);
        })();
    }
    function installRouteTracking() {
        ['pushState', 'replaceState'].forEach(function (name) {
            var original = history[name];
            history[name] = function () {
                var result = original.apply(this, arguments);
                try { onRouteChange(); } catch (e) { /* ignore */ }
                return result;
            };
        });
        window.addEventListener('popstate', function () { try { onRouteChange(); } catch (e) { /* ignore */ } });
        document.addEventListener('click', onCategoryClick, true);
        // A cold start reopens straight on Live TV: restore there too.
        lastPath = '';
        onRouteChange();
    }

    function move(dir, retried) {
        var scope = navigationScope();
        var active = document.activeElement;
        if (!retried && isContainerFocus(active) && enterContainer(active)) return true;
        var exclude = active && active !== document.body ? active : null;
        var src = sourceRect();
        if (exclude && (exclude.tagName === 'VIDEO' || exclude.tagName === 'AUDIO')) {
            // The picture is huge and its controls sit inside it: navigate
            // from its centre so overlay buttons count as "above"/"below".
            var cx = (src.left + src.right) / 2, cy = (src.top + src.bottom) / 2;
            src = { left: cx - 1, top: cy - 1, right: cx + 1, bottom: cy + 1, width: 2, height: 2 };
        }
        // A row already rendered past the fold is the next stop: scrollIntoView brings it in
        // by one row, instead of a page scroll and a second look 60 ms later.
        reach[dir === 'up' ? 'top' : dir === 'down' ? 'bottom' : dir] = dir === 'up' || dir === 'down' ? window.innerHeight : window.innerWidth;
        var next;
        // The sticky Save bar floats over the page, so it is the nearest thing below almost
        // every control. Down skips it until nothing else is left (see the end of move), and
        // Down on the bar itself goes nowhere: it is the end of the page.
        var heldBar = dir === 'down' ? unsavedBar() : null;
        if (heldBar && exclude && heldBar.contains(exclude)) {
            reach.top = reach.right = reach.bottom = reach.left = 0;
            return true;
        }
        if (heldBar) heldBar.setAttribute('inert', '');
        try {
            next = findNext(dir, src, scope, exclude);
        } finally {
            reach.top = reach.right = reach.bottom = reach.left = 0;
            if (heldBar) heldBar.removeAttribute('inert');
        }
        // Down from the page's last control goes to Save, not across into the settings nav.
        var barPage = heldBar && heldBar.closest('main');
        if (barPage && next && exclude && barPage.contains(exclude) && !barPage.contains(next.el)) next = null;
        // A dialog's footer sits right under its scrolling body, so a control scrolled out of the
        // body's bottom edge ties with the footer buttons, and the one nearer the middle won.
        // Down finishes the body first (focusing its next control scrolls it in); the footer
        // comes once nothing is left below.
        if (next && exclude && dir === 'down') {
            var body = exclude.closest && exclude.closest('.mat-mdc-dialog-content');
            if (body && !body.contains(next.el)) {
                reach.bottom = window.innerHeight;
                try {
                    var inBody = findNext(dir, src, body, exclude);
                } finally {
                    reach.bottom = 0;
                }
                if (inBody) next = inBody;
            }
        }
        // A sideways step into another list (rail to categories, categories to channels) lands on
        // that list's selected entry, else its first, instead of whichever entry is level with the
        // source: the Live TV rail icon sits beside the 4th category.
        if (next && exclude && (dir === 'left' || dir === 'right')) next = { el: listEntry(next.el, exclude) };
        // The header and the rail sit beside each other at the top-left corner, so Down from the
        // header or Right from the rail reaches the other bar before content further away (the
        // dashboard's first button is far below the header). Leaving one bar for the other
        // prefers the page content when it has anything in that direction.
        if (next && exclude && (dir === 'down' || dir === 'right')) {
            var fromBar = shellBar(exclude), toBar = shellBar(next.el);
            if (fromBar && toBar && fromBar !== toBar) {
                var content = contentScope(scope);
                if (content) {
                    var inContent = findNext(dir, src, content, exclude);
                    if (inContent) next = { el: listEntry(inContent.el, exclude) };
                }
            }
        }
        // Leaving the page content for the header or the rail: a control of the content that lies
        // straight ahead (in the beam) wins over the bar. Up from a dashboard card reaches the
        // button above it, not a rail icon that happens to be closer to the card's centre.
        if (next && exclude && !shellBar(exclude) && shellBar(next.el)) {
            var page = contentScope(scope);
            if (page && page.contains(exclude)) {
                var ahead = nearestInBeam(dir, src, page, exclude);
                if (ahead) next = { el: ahead };
            }
        }
        // The workspace body is two columns: a context sidebar (categories, with its own
        // search/filter header toolbar) and the content pane. The D-pad treats them as columns —
        // Up/Down stays within a column, and only Left/Right crosses between them. Without this the
        // content is an island: Right from a category lands on the sidebar's toolbar (nearer than
        // the far content, and not a shellBar), and Up/Down out of the content falls back into the
        // category list when nothing in the content lies straight ahead.
        if (next && exclude) {
            var fromPane = workspacePane(exclude), toPane = workspacePane(next.el);
            if (fromPane && (dir === 'up' || dir === 'down') && toPane && toPane !== fromPane) {
                // Keep vertical movement inside the source column.
                var within = findNext(dir, src, paneScope(exclude, fromPane), exclude);
                next = within ? { el: within.el } : null;
            } else if (fromPane === 'sidebar' && dir === 'right') {
                // A sidebar control level with this one comes first: the next toolbar button
                // (search, then sort, then manage) or the search field's Clear. With none - the
                // last toolbar button, or a category entry - Right enters the content pane
                // instead of the toolbar above the list.
                var alongRow = nearestInBeam(dir, src, paneScope(exclude, 'sidebar'), exclude);
                if (alongRow) {
                    next = { el: alongRow };
                } else if (toPane !== 'content') {
                    var intoContent = workspaceContent(exclude);
                    if (intoContent) {
                        var intoNext = findNext(dir, src, intoContent, exclude);
                        if (intoNext) next = { el: listEntry(intoNext.el, exclude) };
                    }
                }
            }
        }
        // The outer left rail is a vertical column of shortcuts (sections, search, settings) with
        // large gaps between its groups. Up/Down must walk the rail itself: a content rail that sits
        // beside a gap is nearer by weighted distance, so without this Down from Search jumps right
        // into a content row (e.g. Continue watching) instead of down the rail to Settings.
        if (next && exclude && (dir === 'up' || dir === 'down')) {
            var fromRail = railColumn(exclude);
            if (fromRail && railColumn(next.el) !== fromRail) {
                // Keep the viewport edge open in the travel direction so a shortcut rendered just
                // past the fold still counts; otherwise the retry sees only on-screen rail items.
                reach[dir === 'up' ? 'top' : 'bottom'] = window.innerHeight;
                var withinRail;
                try {
                    withinRail = findNext(dir, src, fromRail, exclude);
                } finally {
                    reach.top = reach.bottom = 0;
                }
                // A rail target wins. With none in view, drop the content pick so move() scrolls
                // the rail and looks again, instead of jumping sideways into content.
                next = withinRail ? { el: withinRail.el } : null;
            }
        }
        // Channel list beside a preview player: keep the row's own actions reachable. When
        // Right leaves the row, prefer the picture over unrelated controls beside the list.
        // Left from that picture returns to the playing channel, not an overlay button in its
        // left half (the picture's centre is the source, so those count as "left" of it).
        if (dir === 'left' && exclude && exclude.tagName === 'VIDEO' && !document.fullscreenElement) {
            var playing = document.querySelector('.channel-list-item.active .channel-content');
            if (playing && qualifies(playing) && (scope === document || scope.contains(playing)) &&
                playing.getBoundingClientRect().right <= exclude.getBoundingClientRect().left + 1) {
                next = { el: playing };
            }
        }
        var row = dir === 'right' && exclude && exclude.closest && exclude.closest('.channel-list-item');
        if (row && (!next || !row.contains(next.el))) {
            var preview = activeVideo();
            if (preview && preview.isConnected && (scope === document || scope.contains(preview))) {
                var pr = preview.getBoundingClientRect();
                if (pr.width > 0 && pr.left >= row.getBoundingClientRect().right - 1 && qualifies(preview)) next = { el: preview };
            }
        }
        // The picture covers the whole player, so it never counts as "above" the controls dock and
        // Up would skip it for an overlay button in a corner. Leaving the dock upwards returns to
        // the picture instead (Down from the picture enters the dock, Up from it reaches the overlay).
        if (dir === 'up' && exclude && exclude.closest) {
            var dock = exclude.closest('.player-controls__bar');
            if (dock && (!next || !dock.contains(next.el))) {
                var shell = dock.closest('[class*="player-shell"]');
                var picture = shell && shell.querySelector('video');
                if (picture && picture.isConnected && (scope === document || scope.contains(picture)) && qualifies(picture)) next = { el: picture };
            }
        }
        // A channel row's own buttons (favourite, details) are side actions of that row: reached
        // by Right from the row, never by arriving from elsewhere. Up/Down from a heart, or Down
        // from the header, lands on the neighbouring channel instead of its heart.
        if (next) {
            var toRow = next.el.closest && next.el.closest('.channel-list-item');
            var toMain = toRow && rowMain(toRow);
            // Leaving the player keeps the plain geometry: the buttons beside the picture are its
            // way back to the overlay actions (Copy stream URL, Technical details).
            var fromPlayer = exclude && (exclude.tagName === 'VIDEO' || (exclude.closest && exclude.closest('web-player-view,[class*="player"]')));
            if (toMain && next.el !== toMain && exclude && !fromPlayer && !toRow.contains(exclude) && qualifies(toMain)) next = { el: toMain };
        }
        // Right from a row action with nothing beside the list stays in the row instead of
        // jumping to the header (the command palette sat up and to the right of the heart).
        // The player beside the list, its error overlay included, stays reachable.
        var fromRow = exclude && exclude.closest && exclude.closest('.channel-list-item');
        if (dir === 'right' && fromRow && exclude !== rowMain(fromRow) && next && shellBar(next.el)) return true;
        if (next) {
            setFocus(next.el);
            revealAboveUnsavedBar(next.el);
            return true;
        }
        if (!retried) {
            var scroller = scrollableAncestor(exclude || (scope === document ? document.body : scope), dir);
            var virtualList = exclude && /^cdk-virtual-scroll-viewport$/i.test(scroller && scroller.tagName);
            if (scroller && scrollInDirection(scroller, dir, virtualList ? exclude : null)) {
                // Virtual scroll renders rows asynchronously: look again shortly. A held key
                // waits for that second look as it waits for a drawn move.
                movePainted = false;
                setTimeout(function () {
                    if (!move(dir, true)) movePainted = true;
                }, 60);
                return true;
            }
        }
        // Settings with unsaved changes: the sticky Save bar is the end of the page. Down past
        // the last control reaches Save changes (Left then gives Discard). The rail is not the page.
        if (dir === 'down' && !railColumn(exclude)) {
            var save = unsavedBarAction(scope, exclude);
            if (save) {
                setFocus(save);
                return true;
            }
        }
        return false;
    }

    /** The row's main button (the channel itself), else the row. */
    function rowMain(row) {
        return row.querySelector('.channel-content') || row;
    }

    function unsavedBar() {
        var bar = document.querySelector('.unsaved-bar');
        return bar && isVisible(bar) ? bar : null;
    }

    function unsavedBarAction(scope, exclude) {
        var bar = unsavedBar();
        if (!bar || (exclude && bar.contains(exclude)) || (scope !== document && !scope.contains(bar))) return null;
        var buttons = bar.querySelectorAll('.unsaved-bar__actions button, button');
        for (var i = buttons.length - 1; i >= 0; i--) {
            if (qualifies(buttons[i])) return buttons[i];
        }
        return null;
    }

    /** A control scrolled to the page end can sit behind the sticky Save bar: lift it clear. */
    function revealAboveUnsavedBar(el) {
        var bar = unsavedBar();
        if (!bar || bar.contains(el)) return;
        var top = bar.getBoundingClientRect().top, r = el.getBoundingClientRect();
        if (r.bottom <= top - 8 || r.top >= bar.getBoundingClientRect().bottom) return;
        var scroller = scrollableAncestor(el, 'down');
        if (scroller) scroller.scrollTop += r.bottom - top + 16;
    }

    function focusFirst(scope, exclude) {
        scope = scope || navigationScope();
        var list = candidates(scope, exclude || null);
        if (!list.length) return false;
        // Prefer whatever is closest to where focus last was, else top-left.
        var origin = lastRect || { left: 0, top: 0, right: 0, bottom: 0 };
        var best = null, bestScore = Infinity;
        for (var i = 0; i < list.length; i++) {
            var r = list[i].rect;
            var dx = (r.left + r.right) / 2 - (origin.left + origin.right) / 2;
            var dy = (r.top + r.bottom) / 2 - (origin.top + origin.bottom) / 2;
            var score = dx * dx + dy * dy + 1;
            // Content beats chrome: rows, cards and links over icon buttons,
            // the main area over toolbars and rails.
            var el = list[i].el;
            if (/mat-mdc-icon-button/.test(el.className || '')) score *= 3;
            if (scope === document && !el.closest('main,[role="main"],.cdk-overlay-pane')) score *= 2;
            if (el.closest(TOAST_SELECTOR)) score *= 4;
            if (score < bestScore) {
                bestScore = score;
                best = list[i];
            }
        }
        setFocus(best.el, { silent: true });
        return true;
    }

    // -------------------------------------------------- app widget handling
    // The browser still needs the key while the caret can move that way; once it
    // cannot, the D-pad leaves the field (the Android EditText behaviour).
    function caretCanMove(el, dir) {
        var start = el.selectionStart, end = el.selectionEnd;
        if (typeof start !== 'number' || typeof end !== 'number') return el.value.length > 0; // email/number: null in Chrome
        if (start !== end) return true;
        if (dir === 'left' || dir === 'up') return start > 0;
        return end < el.value.length;
    }

    function passThroughArrow(el, dir) {
        if (!el || el === document.body) return false;
        // The desktop couch mode marks the picture it selected: its arrows seek and
        // change the volume, whatever element draws it.
        if (desktopLayout && el.closest('[data-tv-passthrough]')) return true;
        var horizontal = dir === 'left' || dir === 'right';
        var tag = el.tagName;
        // On the video: Left/Right stay with the app (seek); Up/Down navigate
        // to the player controls and the rest of the page (the TV remote owns
        // the volume anyway).
        // A live picture has nothing to seek: Left goes back to the list beside it (see move),
        // Right stays with the player and shows its controls.
        if (tag === 'VIDEO' || tag === 'AUDIO') return horizontal && (dir === 'right' || canSeek(el) || !!document.fullscreenElement);
        // Expanded comboboxes keep Up/Down for their active descendant; horizontal
        // arrows follow the input caret rule so the remote can reach other controls.
        var role = el.getAttribute('role');
        if (role === 'combobox' && el.getAttribute('aria-expanded') === 'true' && !horizontal) return true;
        if (tag === 'INPUT') {
            var type = (el.getAttribute('type') || 'text').toLowerCase();
            if (type === 'range') return horizontal;
            if (/^(text|search|url|email|password|tel|number)$/.test(type)) return horizontal && caretCanMove(el, dir);
            if (type === 'radio') return horizontal; // Up/Down can leave the group on a remote without Tab.
            return false;
        }
        if (tag === 'TEXTAREA') return caretCanMove(el, dir);
        if (el.isContentEditable) return true; // no value/selection to inspect
        if (role === 'slider') return horizontal;
        if (el.closest('[role="menu"],[role="menubar"],[role="listbox"],mat-option,.mat-mdc-autocomplete-panel')) return !horizontal || !!el.closest('[role="menubar"]');
        if (el.closest('.mat-mdc-slider,mat-slider')) return horizontal;
        if (el.closest('[data-tv-passthrough]')) return true;
        return false;
    }

    function canSeek(media) {
        // A shared timeline reflects the engine's seek capability, even for raw-TS VOD whose
        // video element duration is Infinity. It remains rendered during temporary buffering.
        var player = media.closest('[class*="player-shell"]');
        if (player && player.querySelector('.player-controls__slider--timeline')) return true;
        var d = media.duration;
        if (isFinite(d) && d > 0) return true;
        // Legacy Video.js keeps the corrected raw-TS duration on the player.
        var root = media.closest('.video-js');
        var engine = root && root.player;
        d = engine && typeof engine.duration === 'function' ? engine.duration() : NaN;
        return typeof d === 'number' && isFinite(d) && d > 0;
    }

    function revealPlayerControls(el) {
        var player = el.closest && el.closest('[class*="player"],[class*="controls"],video,.vjs-tech');
        if (!player) return;
        var target = player.tagName === 'VIDEO' ? player.parentElement || player : player;
        try {
            // The shared controls surface (libs/ui/playback player-controls) reveals on
            // pointermove only; a synthetic MouseEvent never reaches those listeners.
            // pointerType 'mouse': the surface ignores 'touch'.
            if (window.PointerEvent) {
                target.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', isPrimary: true, clientX: 10, clientY: 10 }));
            }
            target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 10, clientY: 10 })); // legacy video.js chrome
        } catch (e) {
            /* ignore */
        }
    }

    /** Tells the shell whether the screen must stay on (something plays in the document). */
    function syncKeepScreenOn(startedPlaying) {
        var playing = startedPlaying === true || anyMediaPlaying();
        if (playing === keepScreenOn) return;
        keepScreenOn = playing;
        native('setKeepScreenOn', playing);
    }

    function anyMediaPlaying() {
        var media = document.querySelectorAll('video,audio');
        for (var i = 0; i < media.length; i++) {
            if (!media[i].paused && !media[i].ended) return true;
        }
        return false;
    }

    function activeVideo() {
        // The element of a player page the user left keeps its source: playing it would be
        // ghost audio with no interface to stop it.
        if (currentVideo && !currentVideo.isConnected) currentVideo = null;
        var videos = document.querySelectorAll('video,audio');
        var best = null, bestArea = -1;
        for (var i = 0; i < videos.length; i++) {
            var v = videos[i];
            if (!v.isConnected) continue;
            var r = v.getBoundingClientRect();
            var area = r.width * r.height;
            if (!v.paused && v.readyState > 0) area += 1e9; // playing wins
            if (area > bestArea) {
                bestArea = area;
                best = v;
            }
        }
        return best || currentVideo;
    }

    // ------------------------------------------------------------ key input
    var keyPresses = 0;
    function onKeyDown(event) {
        if (!DIR[event.key]) keyPresses++; // arrows only move focus; OK/Back are choices
        if (event.defaultPrevented && !event.__tvshell) return;
        var dir = DIR[event.key];
        var active = document.activeElement;
        // Release before the browser performs the hardware keyboard's default editing action.
        if (active && active.hasAttribute(KEYBOARD_HELD) && isHardwareEdit(event)) {
            releaseKeyboard(active);
        }
        if (dir) {
            if (event.ctrlKey || event.altKey || event.metaKey) return;
            // A held key repeats every 50 ms, faster than a step through a long list: the
            // repeats that waited in the queue would keep moving focus after the key is released.
            var now = performance.now();
            if (heldArrow === event.key && now - lastArrowAt < 250 && now - event.timeStamp > 120) {
                event.preventDefault();
                event.stopImmediatePropagation();
                return;
            }
            if (heldArrow === event.key && !movePainted) {
                // A repeat before the previous move is drawn: input outranks rendering, so the
                // focus would run through the list unseen and jump on release. The key is
                // still down: the next repeat moves again, once this frame is out.
                event.preventDefault();
                event.stopImmediatePropagation();
                return;
            }
            heldArrow = event.key;
            lastArrowAt = now;
            // The desktop couch mode leaves Up/Down to the player's volume (see passThroughArrow):
            // only the TV shell zaps channels with them.
            if (!desktopLayout && (dir === 'up' || dir === 'down') && document.fullscreenElement) {
                var full = active && (active.tagName === 'VIDEO' || active === document.body || active === document.fullscreenElement);
                var pic = full && (active.tagName === 'VIDEO' ? active : activeVideo());
                if (pic && zapChannel(dir)) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    return;
                }
            }
            if (passThroughArrow(active, dir)) {
                // Focus can rest on a slider of the bar after it hid: the first arrow only brings
                // the bar back, like OK does, and must not seek or change the volume unseen.
                var hiddenBar = active.closest('.player-controls__bar:not(.player-controls__bar--visible)');
                revealPlayerControls(active);
                if (hiddenBar) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                }
                return;
            }
            event.preventDefault();
            event.stopImmediatePropagation();
            // The highlighted source keeps focus in the search input. At the end
            // of the text, Right substitutes for a missing remote Menu button.
            if (!desktopLayout && dir === 'right' && active &&
                active.matches('app-playlist-switcher-panel input[role="combobox"][aria-activedescendant]')) {
                api.menu();
                return;
            }
            if (active && (active.tagName === 'VIDEO' || active.tagName === 'AUDIO')) {
                revealPlayerControls(active);
                var player = active.closest('[class*="player-shell"]');
                var dock = dir === 'down' && player && player.querySelector('.player-controls__bar');
                if (dock && navigationScope().contains(dock)) {
                    // Let the shared dock render before spatial navigation can leave the player.
                    requestAnimationFrame(function () {
                        if (document.activeElement === active && !focusFirst(dock)) move(dir);
                    });
                    return;
                }
                if (!move(dir)) {
                    setTimeout(function () {
                        // Only if nothing moved meanwhile: a held key's later repeats are paced.
                        if (document.activeElement === active) move(dir);
                    }, 120);
                }
                return;
            }
            if (!move(dir)) {
                revealPlayerControls(active || document.body);
            }
            return;
        }
        if (event.key === 'Enter') {
            if (document.fullscreenElement && (!active || active === document.body || active === document.fullscreenElement)) {
                // A zap can replace the video element and drop its focus: OK still acts on the picture.
                var shown = activeVideo();
                if (shown && document.fullscreenElement.contains(shown)) {
                    ensureFocusable(shown);
                    active = shown;
                }
            }
            if (!active || active === document.body) {
                if (focusFirst()) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                }
                return;
            }
            if (active.tagName === 'VIDEO' || active.tagName === 'AUDIO') {
                event.preventDefault();
                event.stopImmediatePropagation();
                if (isUnplayable(active)) {
                    var recovery = active.closest('[data-tv-inline-recovery]');
                    if (!recovery) api.openExternal();
                    else {
                        var primary = recovery.querySelector('[data-tv-recovery-primary]');
                        if (primary) setFocus(primary);
                    }
                } else if (document.fullscreenElement && (!canSeek(active) || playingRows())) {
                    // Up/Down zap channels here, so OK brings up the controls instead of
                    // leaving fullscreen; Back still leaves it.
                    revealPlayerControls(active);
                    var shell = active.closest('[class*="player-shell"]');
                    var bar = shell && shell.querySelector('.player-controls__bar');
                    var self = active, waited = 0;
                    // A slower box draws the dock a few frames later: wait for it, never leave fullscreen here.
                    (function toDock() {
                        bar = bar && bar.isConnected ? bar : shell && shell.querySelector('.player-controls__bar');
                        if (document.activeElement !== self && document.activeElement !== document.body) return;
                        if (bar && navigationScope().contains(bar) && focusFirst(bar)) return;
                        if ((waited += 100) <= 600) setTimeout(toDock, 100);
                        else revealPlayerControls(self);
                    })();
                } else toggleFullscreen(active);
                return;
            }
            var catItem = active.closest && active.closest('.category-item');
            if (catItem && liveRoute(location.pathname)) {
                focusChannelsAfterCategory(active);
            }
            var playingRow = active.closest && active.closest('.channel-list-item.active');
            if (playingRow && active === rowMain(playingRow) && !document.fullscreenElement) {
                var picture = activeVideo();
                if (picture && picture.isConnected && !isUnplayable(picture) && picture.getBoundingClientRect().width > 0) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    setFocus(picture);
                    toggleFullscreen(picture);
                    return;
                }
            }
            if (active.tagName === 'TEXTAREA') {
                // The first OK on a textarea reached with the D-pad opens the keyboard instead of
                // typing a new line; after that Enter behaves natively.
                if (active.hasAttribute(KEYBOARD_HELD)) {
                    event.preventDefault();
                    event.stopImmediatePropagation();
                    openKeyboard(active);
                }
                return;
            }
            if (isTextField(active)) {
                if (active.hasAttribute(KEYBOARD_HELD)) {
                    // First OK on a field reached with the D-pad: open the keyboard, don't submit.
                    event.preventDefault();
                    event.stopImmediatePropagation();
                }
                openKeyboard(active);
                return; // otherwise let the app submit on Enter if it wants to
            }
            // Android's DPAD_CENTER maps to Enter. Native checkboxes/radios only activate
            // with Space in a browser, so handle OK explicitly and prevent form submission.
            if ((active.tagName === 'INPUT' && /^(checkbox|radio)$/.test(active.type)) || active.hasAttribute(MADE_FOCUSABLE)) {
                event.preventDefault();
                event.stopImmediatePropagation();
                active.click();
            }
            return;
        }
        if (!isAndroid) {
            // Browser emulation of the remote's special keys.
            if (event.key === 'F9') { event.preventDefault(); api.back(); }
            else if (event.key === 'F10') { event.preventDefault(); api.menu(); }
            else if (event.key === 'F8') { event.preventDefault(); api.media('playpause'); }
            else if (event.key === 'F7') { event.preventDefault(); api.openExternal(); }
        }
    }

    /** A format the engine cannot play (decode / not supported), unlike a dropped connection. */
    function isUnplayable(media) {
        return (media.error && media.error.code >= 3) || hasPlayerError(media);
    }

    function hasPlayerError(media) {
        var root = media.closest && media.closest('.video-js');
        if (root && root.player && typeof root.player.error === 'function') {
            try {
                return !!root.player.error();
            } catch (e) {
                return false;
            }
        }
        return false;
    }

    /** Select on the picture: go fullscreen (Back leaves it again). */
    function toggleFullscreen(media) {
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(function () { /* ignore */ });
            return;
        }
        // The app owns fullscreen: its F shortcut (player-controls ControlsShortcuts) puts
        // the right surface in fullscreen for every player, dock, title and channel panel
        // included, and calls preventDefault when it handled the key. Still inside the
        // trusted Enter keydown, so requestFullscreen keeps its user activation.
        var shortcut = new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', keyCode: 70, which: 70, bubbles: true, cancelable: true });
        shortcut.__tvshell = true;
        media.dispatchEvent(shortcut);
        if (shortcut.defaultPrevented) {
            setTimeout(function () { setFocus(media, { silent: true }); }, 300);
            return;
        }
        // Fallback (no shortcut owner attached): the player shell first, then vendor roots.
        var root = media.closest('[class*="player-shell"],.video-js,.art-video-player,[class*="player-container"],[class*="player__"]') || media.parentElement || media;
        var request = root.requestFullscreen || root.webkitRequestFullscreen;
        if (request) {
            try {
                var p = request.call(root);
                if (p && p.catch) p.catch(function () { /* ignore */ });
            } catch (e) {
                /* ignore */
            }
            setTimeout(function () { setFocus(media, { silent: true }); }, 300);
        } else {
            toggleMedia(media);
        }
    }

    function toggleMedia(media) {
        if (!media) return;
        if (media.paused) {
            var p = media.play();
            if (p && p.catch) p.catch(function () { /* ignore */ });
        } else {
            media.pause();
        }
    }

    // --------------------------------------------------------- public API
    api.move = function (dir) {
        return move(dir);
    };

    api.focusFirst = function () {
        return focusFirst();
    };

    /** Back button. Returns true when consumed by the page. */
    api.back = function () {
        zapCount++;
        keyPresses++;
        var active = document.activeElement;
        // Open overlay (dialog, menu, select panel, bottom sheet, popover): Escape closes it.
        var pane = document.querySelector('.cdk-overlay-pane [role="dialog"],.cdk-overlay-pane [role="menu"],.cdk-overlay-pane [role="listbox"],.cdk-overlay-pane mat-bottom-sheet-container,.cdk-overlay-pane .mat-mdc-autocomplete-panel');
        if (pane) {
            var target = active && pane.contains(active) ? active : pane;
            var ev = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true });
            ev.__tvshell = true;
            target.dispatchEvent(ev);
            document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
            setTimeout(function () {
                if (!touchLayout && (!document.activeElement || document.activeElement === document.body)) focusFirst();
            }, 120);
            return true;
        }
        var details = active && active.closest('[data-tv-inline-recovery] app-playback-diagnostic-panel details[open]');
        if (details) {
            details.open = false;
            setFocus(details.querySelector('summary'));
            return true;
        }
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(function () { /* ignore */ });
            return true;
        }
        // Focus parked on the video: leave "player mode" first. The video is
        // itself a candidate, so it is excluded here; with nothing else to land
        // on (a bare player page) Back falls through to the page-level Back.
        if (active && (active.tagName === 'VIDEO' || active.tagName === 'AUDIO')) {
            active.blur();
            lastRect = rectOf(active);
            if (!touchLayout && focusFirst(null, active)) return true;
        }
        // The app's own page-level Back lives in the workspace header. Match it by its
        // stable hooks (component class and the test id upstream relies on), not by the
        // aria-label, which is translated and overridden on detail pages.
        var headerBack = document.querySelector('[data-tv-back],.header-back,[data-test-id="workspace-header-back"]');
        if (headerBack && isVisible(headerBack) && !isDisabled(headerBack)) {
            headerBack.click();
            scheduleRefocus();
            return true;
        }
        if (canGoBackInApp()) {
            history.back(); // popstate decrements the fallback counter
            scheduleRefocus();
            return true;
        }
        var now = Date.now();
        if (now < exitArmedUntil) {
            native('exitApp');
            return true;
        }
        exitArmedUntil = now + 2500;
        native('showExitHint');
        return false;
    };

    /** Menu button: open the context menu of the focused element. */
    api.menu = function () {
        var active = document.activeElement;
        if (!active || active === document.body) {
            if (!focusFirst()) return false;
            active = document.activeElement;
        }
        if (active.tagName === 'VIDEO' || active.tagName === 'AUDIO') {
            var player = active.closest('[data-tv-inline-recovery]');
            var menu = player && player.querySelector('[data-tv-player-menu]');
            if (menu) {
                revealPlayerControls(active);
                // Shared chrome reveals on Angular's next render. Do not send
                // a hidden menu's stream straight to the preferred external app.
                requestAnimationFrame(function () {
                    if (!menu.isConnected || !isVisible(menu)) return;
                    setFocus(menu);
                    menu.click();
                });
                return true;
            }
            return api.openExternal();
        }
        var keyboard = new KeyboardEvent('keydown', { key: 'ContextMenu', code: 'ContextMenu', bubbles: true, cancelable: true });
        if (active.dispatchEvent(keyboard)) {
            var r = active.getBoundingClientRect();
            var ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 2 });
            active.dispatchEvent(ev);
        }
        setTimeout(function () {
            var pane = document.querySelector('.cdk-overlay-pane [role="menu"]');
            if (pane) {
                var first = pane.querySelector('[role="menuitem"]:not([disabled])');
                if (first) setFocus(first, { silent: true });
            }
        }, 150);
        return true;
    };

    api.setForeground = function (on) {
        foreground = !!on;
        if (foreground) return;
        document.querySelectorAll('video,audio').forEach(function (media) { media.pause(); });
        // Unload cross-origin trailers immediately, before the dialog's closing animation.
        document.querySelectorAll('app-trailer-dialog iframe').forEach(function (frame) { frame.removeAttribute('src'); });
        document.querySelectorAll('app-trailer-dialog [data-test-id="trailer-dialog-close"]').forEach(function (button) { button.click(); });
    };

    /** Media keys from the remote. */
    api.media = function (action) {
        var media = activeVideo();
        if (!media || !media.isConnected) return false;
        switch (action) {
            case 'playpause': toggleMedia(media); break;
            case 'play': toggleMedia(media.paused ? media : null); break;
            case 'pause': if (!media.paused) media.pause(); break;
            case 'stop': media.pause(); try { media.currentTime = 0; } catch (e) { /* live */ } break;
            case 'rewind': try { media.currentTime = Math.max(0, media.currentTime - 15); } catch (e) { /* live */ } break;
            case 'fastforward': try { media.currentTime = media.currentTime + 30; } catch (e) { /* live */ } break;
            default: return false;
        }
        revealPlayerControls(media);
        return true;
    };

    var KEY_CODES = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Enter: 13 };

    function stepForwardedRange(slider, key) {
        var before = slider.value;
        var increase = (key === 'ArrowRight') !== (getComputedStyle(slider).direction === 'rtl');
        if (slider.step.toLowerCase() === 'any') {
            // Chromium uses 1% of the range for an arrow press on step="any".
            var min = Number(slider.min || '0');
            var max = Number(slider.max || '100');
            var span = (isFinite(max) ? max : 100) - (isFinite(min) ? min : 0);
            slider.valueAsNumber += (increase ? 1 : -1) * Math.max(0, span) / 100;
        } else if (increase) {
            slider.stepUp();
        } else {
            slider.stepDown();
        }
        if (slider.value !== before) {
            slider.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
            slider.dispatchEvent(new Event('change', { bubbles: true }));
        }
    }

    /**
     * D-pad and OK forwarded by the shell while a video is fullscreen: Chromium's fullscreen view
     * holds native focus then, so the keys never reach the page on their own. Replayed on the
     * focused element so the same handlers (this layer's, then the app's shortcuts) see them.
     */
    api.key = function (type, key) {
        var code = KEY_CODES[key];
        if (!code || (type !== 'keydown' && type !== 'keyup')) return false;
        var active = document.activeElement;
        var target = active && active !== document.body ? active : document;
        var fullscreen = document.fullscreenElement;
        var dir = DIR[key];
        if (type === 'keyup' && dir) heldArrow = null;
        // The fullscreen Android view can deliver trusted input to frames and text editors.
        if ((fullscreen && fullscreen.tagName === 'IFRAME') || target.tagName === 'IFRAME' ||
            (dir && isTextField(target) && (type === 'keyup' || passThroughArrow(target, dir)))) return false;
        var ev = new KeyboardEvent(type, { key: key, code: key, bubbles: true, cancelable: true });
        // The constructor ignores keyCode/which; players that still read them need the values.
        try {
            Object.defineProperty(ev, 'keyCode', { get: function () { return code; } });
            Object.defineProperty(ev, 'which', { get: function () { return code; } });
        } catch (e) {
            /* ignore */
        }
        var notHandled = target.dispatchEvent(ev);
        if (type !== 'keydown' || !notHandled || target === document) return true;
        // Synthetic keys do not perform the browser's native click or range action.
        if (key === 'Enter' &&
            (/^(BUTTON|A|SUMMARY)$/.test(target.tagName) || target.getAttribute('role') === 'button')) {
            target.click();
        } else if ((key === 'ArrowLeft' || key === 'ArrowRight') && target === document.activeElement &&
            target.matches('input[type="range"]:enabled') && !isDisabled(target)) {
            stepForwardedRange(target, key);
        }
        return true;
    };

    api.openDeviceSettings = function () {
        if (!api.handheld) return false;
        native('openSettings');
        return true;
    };

    api.openSettingsSection = function (section) {
        if (!api.handheld || (section !== 'server' && section !== 'playback' && section !== 'device')) return false;
        native('openSettings', section);
        return true;
    };

    var libraryConnection = isAndroid && window.__tvShellLibraryConnection;
    var pairedHostedPage = isAndroid && (window.HostedPairing || window.HostedAccessApi);
    var inspection = libraryConnection && window.HostedServerInspection;
    if (inspection) {
        var inspectionId = 0, waiting = null;
        function finishInspection(kind) {
            if (!waiting) return;
            clearTimeout(waiting.timer);
            waiting.resolve(kind);
            waiting = null;
        }
        inspection.onmessage = function (event) {
            var result = JSON.parse(event.data);
            if (waiting && result.id === waiting.id)
                finishInspection(['sources', 'token', 'pair', 'reconnect', 'access'].indexOf(result.kind) >= 0 ? result.kind : 'unknown');
        };
        api.inspectServer = function (apiUrl) {
            finishInspection('unknown');
            if (typeof apiUrl !== 'string' || !apiUrl || apiUrl.length > 2048) return Promise.resolve('unknown');
            return new Promise(function (resolve) {
                var id = String(++inspectionId);
                waiting = { id: id, resolve: resolve, timer: setTimeout(function () { finishInspection('unknown'); }, libraryConnection.origin ? 70000 : 10000) };
                try { inspection.postMessage(JSON.stringify({ id: id, apiUrl: apiUrl })); }
                catch (e) { finishInspection('unknown'); }
            });
        };
    }
    if (libraryConnection || pairedHostedPage) {
        api.disconnectLibrary = function () {
            if (!pairedHostedPage && !libraryConnection.origin && !libraryConnection.offline) return false;
            native('disconnectLibrary');
            return true;
        };
    }
    if (libraryConnection) {
        api.libraryConnection = function () {
            return {
                origin: libraryConnection.origin,
                savedOrigin: libraryConnection.savedOrigin,
                approvalOrigin: libraryConnection.approvalOrigin,
                offline: libraryConnection.offline,
                paired: libraryConnection.paired,
                canScanQr: libraryConnection.canScanQr
            };
        };
        api.scanLibraryQr = function () {
            if (!libraryConnection.canScanQr) return false;
            native('scanLibraryQr');
            return true;
        };
        if (window.HostedAccessApi && !libraryConnection.nas) {
            api.inviteAccessDevice = function () { native('inviteAccessDevice'); };
        }
        api.removeLibraryPairing = function () {
            if (!libraryConnection.paired) return false;
            native('removeLibraryPairing');
            return true;
        };
        api.pairLibrary = function (address, approvalAddress) {
            if (typeof address !== 'string' || !address.trim() || typeof approvalAddress !== 'string') return false;
            native('pairLibrary', address, approvalAddress);
            return true;
        };
        api.connectNasLibrary = function (apiUrl, needsToken) {
            native('connectNasLibrary', apiUrl, needsToken);
        };
        api.connectLibrary = function (address) {
            if (typeof address !== 'string' || !address.trim()) return false;
            native('connectLibrary', address);
            return true;
        };
    }

    /** Hand the current stream to an external Android player (VLC, ...). */
    api.openExternal = function () {
        var url = api.currentStreamUrl();
        if (!url) {
            native('toast', 'No stream to open');
            return false;
        }
        var title = lastMediaTitle || document.title || '';
        // The web app publishes resume metadata for a resumable VOD/episode so a position-reporting
        // player (VLC, MX Player, Just Player) can resume and report its final position back.
        var resume = window.iptvnatorAndroidExternalPlayback;
        if (resume && typeof resume.id === 'string' && resume.checkpoint
            && typeof resume.checkpoint === 'object') {
            var position = typeof resume.position === 'number' && resume.position > 0
                ? Math.floor(resume.position * 1000) : 0;
            native('openExternal', url, title, resume.id, { checkpoint: resume.checkpoint }, position);
        } else {
            native('openExternal', url, title);
        }
        return true;
    };

    /** The stream the app is (trying to) play: video.js keeps the original
     *  source on its player object even when no tech could play it. */
    function videoJsSource() {
        var roots = document.querySelectorAll('.video-js');
        for (var i = 0; i < roots.length; i++) {
            var player = roots[i].player;
            if (!player) continue;
            try {
                var src = typeof player.currentSrc === 'function' ? player.currentSrc() : '';
                if (!src && player.cache_ && player.cache_.sources && player.cache_.sources.length) src = player.cache_.sources[0].src;
                if (src && /^(https?|rtsp|rtmp):/i.test(src)) return src;
            } catch (e) {
                /* ignore */
            }
        }
        return null;
    }

    api.currentStreamUrl = function () {
        var fromVjs = videoJsSource();
        if (fromVjs) return fromVjs;
        var media = activeVideo();
        if (media) {
            var src = media.currentSrc || media.getAttribute('src') || '';
            if (/^(https?|rtsp|rtmp):/i.test(src)) return src;
        }
        return lastMediaUrl;
    };

    api.state = function () {
        var active = document.activeElement;
        return {
            active: active && active !== document.body ? describe(active) : null,
            lastMediaUrl: lastMediaUrl,
            navDepth: navDepth,
            canGoBack: canGoBackInApp(),
            scope: navigationScope() === document ? 'document' : 'overlay'
        };
    };

    function describe(el) {
        var label = el.getAttribute('aria-label') || el.getAttribute('placeholder') || '';
        if (!label && el.labels && el.labels.length) label = el.labels[0].textContent.trim();
        if (!label && el.getAttribute('aria-labelledby')) {
            var byId = document.getElementById(el.getAttribute('aria-labelledby'));
            if (byId) label = byId.textContent.trim();
        }
        return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : '') +
            (label ? '[' + label.slice(0, 40) + ']' : '') + (el.textContent ? ' "' + el.textContent.trim().slice(0, 40) + '"' : '');
    }

    // ------------------------------------------------ media URL tracking
    // Never a stream: provider APIs, metadata, artwork, subtitles, page assets,
    // and the API hosts the page itself calls (TMDB metadata, the update check).
    var NOT_STREAM_RE = /\/(player_api|portal|get)\.php|\.(json|xml|png|jpe?g|webp|gif|svg|ico|css|js|woff2?|ttf|vtt|srt)(\?|#|$)/i;
    var NOT_STREAM_HOST_RE = /^https?:\/\/(api\.themoviedb\.org|image\.tmdb\.org|api\.github\.com)(:\d+)?([\/?#]|$)/i;
    // Schemes a stream can have; only http(s) can be one of our own files.
    var STREAM_SCHEME_RE = /^(https?|rtmps?|rtsps?|mms|udp|rtp):/i;
    // What only ever follows a playlist or manifest inside an MSE session: fMP4 /
    // CMAF / WebM segments (an .mp4 or .webm file itself plays from the element's src).
    var SEGMENT_RE = /\.(m4s|m4v|m4a|m4f|cmfv|cmfa|cmft|mp4|webm)(\?|#|$)/i;

    function remember(set, url) {
        set.delete(url);
        set.add(url);
        if (set.size > 300) set.delete(set.values().next().value);
    }

    /**
     * Records a request the page made. `authoritative`: the media element's own
     * http(s) source, which is the stream by definition.
     */
    function noteMediaUrl(url, title, authoritative) {
        if (!url || typeof url !== 'string') return;
        if (/^blob:|^data:/i.test(url)) return;
        var absolute;
        var trimmed = url.trim();
        if (STREAM_SCHEME_RE.test(trimmed) && !/^https?:/i.test(trimmed)) {
            absolute = trimmed; // as written: URL() would drop the '@' of udp://@239.0.0.1:1234
        } else {
            try {
                absolute = new URL(url, location.href).href;
            } catch (e) {
                return;
            }
        }
        if (!STREAM_SCHEME_RE.test(absolute)) return;
        if (/^https?:/i.test(absolute) && absolute.indexOf(location.origin) === 0) return; // our own files/API
        if (!authoritative && (NOT_STREAM_RE.test(absolute) || NOT_STREAM_HOST_RE.test(absolute))) return;
        var recognised = MEDIA_URL_RE.test(absolute);
        if (authoritative) {
            session = null; // a native source replaces any MediaSource session
            prevSession = null;
            setStream(absolute, title);
            return;
        }
        if (!session) {
            if (recognised) setStream(absolute, title); // no MSE engine attached: latest wins
            return;
        }
        if (session.pinned) {
            if (recognised) remember(session.seen, absolute);
            return; // a segment, a variant or a refresh of the current stream
        }
        // First request of the session. An engine that re-attached for the same
        // stream (hls.js recoverMediaError, a shaka MediaSource reset) asks for a
        // variant or a segment it already fetched: keep the stream it had.
        if (prevSession && prevSession.pin && prevSession.seen.has(absolute)) {
            session.pinned = true;
            session.seen = prevSession.seen;
            remember(session.seen, absolute);
            setStream(prevSession.pin, null);
            return;
        }
        // A segment never starts a stream: wait for the playlist, manifest or raw stream.
        if (SEGMENT_RE.test(absolute)) return;
        // Anything else is the source the engine was given, whatever its shape
        // (extension-less or .php streams included).
        session.pinned = true;
        remember(session.seen, absolute);
        setStream(absolute, title);
    }

    function setStream(url, title) {
        lastMediaUrl = url;
        if (title) lastMediaTitle = title;
    }

    function isMediaSource(obj) {
        return !!obj && ((typeof MediaSource !== 'undefined' && obj instanceof MediaSource) ||
            (typeof ManagedMediaSource !== 'undefined' && obj instanceof ManagedMediaSource));
    }

    /**
     * Every MSE engine the app uses (hls.js, video.js VHS, shaka, mpegts.js)
     * attaches a new MediaSource through URL.createObjectURL before it requests
     * the source it was given: the playlist, the DASH manifest or the raw TS
     * stream. That first request is what an external player needs; the requests
     * after it are variants, segments and refreshes. Until the new session's
     * first request, the previous stream stays available (an engine recovering
     * from an error re-attaches without asking for its source again). The
     * session ends when its MediaSource closes, i.e. when the engine detaches
     * it from the element. Revoking the object URL means nothing: shaka does
     * that as soon as the source opens, while it plays. Installed before the
     * bundle runs: shaka keeps the createObjectURL it finds when its module
     * is evaluated.
     */
    function installMediaSourceTracking() {
        var urlApi = window.URL;
        if (!urlApi || typeof urlApi.createObjectURL !== 'function') return;
        var create = urlApi.createObjectURL;
        urlApi.createObjectURL = function (obj) {
            var objectUrl = create.apply(urlApi, arguments);
            try {
                if (isMediaSource(obj)) {
                    endSession();
                    var current = session = { pinned: false, seen: new Set() };
                    obj.addEventListener('sourceclose', function () {
                        if (session === current) endSession();
                    });
                }
            } catch (e) {
                /* ignore */
            }
            return objectUrl;
        };
    }

    /** Closes the current session, keeping its stream for a recovery match. */
    function endSession() {
        if (session && session.pinned) prevSession = { pin: lastMediaUrl, seen: session.seen };
        session = null;
    }

    /** A copied stream URL: the user's pick, unless an engine is playing a stream it already has. */
    function noteCopiedUrl(url) {
        if (session && session.pinned) return; // e.g. a catch-up URL copied while live TV plays
        lastMediaUrl = url;
        if (session) {
            session.pinned = true;
            remember(session.seen, url);
        }
    }

    function installNetworkTracking() {
        installMediaSourceTracking();
        var open = XMLHttpRequest.prototype.open;
        var send = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function (method, url) {
            try {
                this.__tvGetUrl = String(method).toUpperCase() === 'GET' ? String(url) : null;
            } catch (e) {
                /* ignore */
            }
            return open.apply(this, arguments);
        };
        // The URL is noted at send(), once the response type is known: HLS/DASH
        // engines (hls.js, video.js VHS) request playlists as text and media
        // segments as arraybuffer, and a segment is not "the stream" an external
        // player should get. (mpegts.js streams raw TS through fetch, below.)
        XMLHttpRequest.prototype.send = function () {
            try {
                var url = this.__tvGetUrl;
                var type = this.responseType;
                if (url && type !== 'arraybuffer' && type !== 'blob' && type !== 'json' && type !== 'document') noteMediaUrl(url);
            } catch (e) {
                /* ignore */
            }
            return send.apply(this, arguments);
        };
        if (window.fetch) {
            var fetchFn = window.fetch;
            window.fetch = function (input, init) {
                try {
                    var url = typeof input === 'string' ? input : input instanceof URL ? input.href : input && input.url;
                    if (!init || !init.method || String(init.method).toUpperCase() === 'GET') noteMediaUrl(url);
                } catch (e) {
                    /* ignore */
                }
                return fetchFn.apply(this, arguments);
            };
        }
        document.addEventListener('play', function (e) {
            var t = e.target;
            if (t && (t.tagName === 'VIDEO' || t.tagName === 'AUDIO')) {
                if (!foreground) { t.pause(); return; }
                currentVideo = t;
                noteMediaUrl(t.currentSrc || t.getAttribute('src'), null, true);
                lastMediaTitle = document.title;
            }
        }, true);
        var promptedFor = null, promptedRoot = null;
        /** One prompt per load attempt of a URL (the error event and the vjs-error mutation form one attempt). */
        function armPrompt(url, root) {
            if (url === promptedFor && root === promptedRoot) return false;
            promptedFor = url;
            promptedRoot = root;
            return true;
        }
        function offerAfterWebError(url, title, code, promptRoot) {
            if (url && armPrompt(url, promptRoot)) native('onPlaybackError', url, title, String(code));
        }
        document.addEventListener('error', function (e) {
            var t = e.target;
            if (!t || !(t.tagName === 'VIDEO' || t.tagName === 'AUDIO')) return;
            var failedSource = t.currentSrc || t.getAttribute('src');
            var failedAttempt = t.__tvLoadAttempt || 0;
            // Let the player settle (video.js reports its own error afterwards).
            setTimeout(function () {
                if (!t.isConnected || t.closest('[data-tv-inline-recovery]') || activeVideo() !== t ||
                    (t.__tvLoadAttempt || 0) !== failedAttempt ||
                    (t.currentSrc || t.getAttribute('src')) !== failedSource) return;
                var url = api.currentStreamUrl();
                var code = (t.error && t.error.code) || (hasPlayerError(t) ? 4 : 0);
                // 1 = aborted, 2 = network: the connection failed, not the format; an external
                // player would fail the same way.
                if (code < 3) return;
                lastMediaTitle = document.title;
                offerAfterWebError(url, lastMediaTitle || '', code, t.closest('.video-js'));
            }, 400);
        }, true);
        // The screen stays on only while something plays (the shell holds no wake lock otherwise).
        ['playing', 'pause', 'ended', 'emptied'].forEach(function (type) {
            document.addEventListener(type, function (e) {
                var t = e.target;
                if (!t || !(t.tagName === 'VIDEO' || t.tagName === 'AUDIO')) return;
                if (type === 'playing' && !t.__tvKeepWatch) {
                    // Leaving a player removes its element before it pauses or empties, and the
                    // events of a detached element never reach the document: listen on it too.
                    t.__tvKeepWatch = true;
                    ['pause', 'ended', 'emptied'].forEach(function (other) {
                        t.addEventListener(other, function () { syncKeepScreenOn(false); });
                    });
                }
                if (type === 'playing' && t.tagName === 'VIDEO') dropVjsSeekBar(t);
                syncKeepScreenOn(type === 'playing');
            }, true);
        });
        document.addEventListener('iptvnator:playback-issue', function (event) {
            var code = event.detail && event.detail.code;
            if (code !== 'unsupported-codec' && code !== 'unsupported-container' &&
                code !== 'media-decode-error') return;
            if (event.target instanceof Element && event.target.closest('[data-tv-inline-recovery]')) return;
            var url = api.currentStreamUrl();
            var root = currentVideo && currentVideo.closest ? currentVideo.closest('.video-js') : null;
            offerAfterWebError(url, document.title || '', 4, root);
        });
        // video.js never sets the <video> src when no tech accepts the source
        // (raw .ts streams): it flags its root with `vjs-error` instead.
        var vjsObserver = new MutationObserver(function (mutations) {
            for (var i = 0; i < mutations.length; i++) {
                var el = mutations[i].target;
                if (el.nodeType !== 1 || !el.classList || !el.classList.contains('video-js') || !el.classList.contains('vjs-error')) continue;
                // No error-code filter here: video.js reports a manifest the page may not read
                // (no CORS headers, the common case on a TV) as a network error, and an external
                // player, which has no CORS, is exactly what plays it.
                if (el.closest('[data-tv-inline-recovery]')) continue;
                var url = videoJsSource();
                lastMediaTitle = document.title;
                offerAfterWebError(url, lastMediaTitle || '', 4, el);
            }
        });
        vjsObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'], subtree: true });
        document.addEventListener('loadstart', function (e) {
            var t = e.target;
            if (t && (t.tagName === 'VIDEO' || t.tagName === 'AUDIO')) {
                t.__tvLoadAttempt = (t.__tvLoadAttempt || 0) + 1;
                currentVideo = t;
                noteMediaUrl(t.currentSrc || t.getAttribute('src'), null, true);
                promptedFor = null; // a new load attempt may prompt once more
                promptedRoot = null;
                if (t.tagName === 'VIDEO') setTimeout(function () { dropVjsSeekBar(t); }, 0);
            }
        }, true);
    }

    /** The app runs video.js with `controls: false` (it draws its own controls), yet video.js
     *  still updates the hidden seek bar every 30 ms while a stream plays (two animation frames,
     *  a layout read, a time tooltip): about a third of the main thread at Stick speed. Drop that
     *  one component once the player is ready (plugins add their buttons to the bar then); the rest
     *  of the bar stays, so Player#reset() and the control-bar plugins keep working. A player that
     *  shows its own chrome (shared controls switched off) keeps everything. */
    function dropVjsSeekBar(video) {
        var root = video.closest && video.closest('.video-js');
        var p = root && root.player;
        if (!p || p.__tvSeekBarDropped || typeof p.ready !== 'function') return;
        p.__tvSeekBarDropped = true;
        p.ready(function () {
            try {
                if (p.controls()) return;
                var bar = p.getChild('ControlBar');
                var pc = bar && bar.getChild('ProgressControl');
                if (!pc) return;
                bar.removeChild(pc);
                pc.dispose();
                bar.progressControl = undefined; // Player#resetProgressBar_ reads it
            } catch (e) {
                log('vjs seek bar: ' + e);
            }
        });
    }

    /** "Copy stream URL" is the app's documented fallback for streams the
     *  browser cannot play — on a TV that becomes "open in an external player". */
    function installClipboardHook() {
        var clip = navigator.clipboard;
        var original = clip && typeof clip.writeText === 'function' ? clip.writeText.bind(clip) : null;
        var writeText = function (text) {
            try {
                if (typeof text === 'string' && /^(https?|rtsp|rtmp|udp|rtp|mms):\/\//i.test(text.trim())) {
                    noteCopiedUrl(text.trim());
                    native('onUrlCopied', text.trim(), lastMediaTitle || document.title || '');
                }
            } catch (e) {
                /* ignore */
            }
            if (original) return original(text).catch(function () { /* clipboard may be unavailable on TV */ });
            return Promise.resolve();
        };
        try {
            if (clip) {
                Object.defineProperty(clip, 'writeText', { value: writeText, configurable: true });
            } else {
                Object.defineProperty(navigator, 'clipboard', { value: { writeText: writeText, readText: function () { return Promise.resolve(''); } }, configurable: true });
            }
        } catch (e) {
            log('clipboard hook failed: ' + e);
        }
        // Angular CDK's clipboard copies through a hidden textarea and
        // document.execCommand('copy'): that path raises a `copy` event.
        document.addEventListener('copy', function (e) {
            try {
                var t = e.target;
                var text = (t && typeof t.value === 'string' && t.value) || (window.getSelection ? window.getSelection().toString() : '');
                text = (text || '').trim();
                if (/^(https?|rtsp|rtmp|udp|rtp|mms):\/\/\S+$/i.test(text)) {
                    noteCopiedUrl(text);
                    native('onUrlCopied', text, lastMediaTitle || document.title || '');
                }
            } catch (err) {
                /* ignore */
            }
        }, true);
    }

    // ------------------------------------------------------- navigation
    /** True when the previous history entry belongs to this document (the test the
     *  workspace header uses); navDepth is the fallback without the Navigation API. */
    function canGoBackInApp() {
        var nav = window.navigation;
        if (nav && nav.currentEntry && typeof nav.entries === 'function') {
            var index = nav.currentEntry.index;
            var prev = index > 0 ? nav.entries()[index - 1] : null;
            return !!(prev && prev.sameDocument);
        }
        return navDepth > 0;
    }

    function installHistoryTracking() {
        var pushState = history.pushState;
        history.pushState = function () {
            navDepth += 1;
            var result = pushState.apply(this, arguments);
            scheduleRefocus();
            return result;
        };
        window.addEventListener('popstate', function () {
            if (navDepth > 0) navDepth -= 1;
            scheduleRefocus();
        });
    }

    var refocusTimer = null;
    function scheduleRefocus() {
        if (touchLayout) return;
        if (refocusTimer) clearTimeout(refocusTimer);
        refocusTimer = setTimeout(function () {
            refocusTimer = null;
            var active = document.activeElement;
            if (!active || active === document.body || !active.isConnected || !isVisible(active)) {
                var scope = navigationScope();
                var picture = scope === document.fullscreenElement && scope.querySelector('video');
                // A tap releases button focus. Recover on the picture so the dock can still hide.
                if (picture && isVisible(picture) && ensureFocusable(picture)) setFocus(picture, { silent: true });
                else focusFirst(scope);
            } else if (!active.classList.contains(FOCUS_CLASS)) {
                paintFocus(active);
                lastRect = rectOf(active);
            }
        }, 350);
    }

    function installFocusMirror() {
        // Keep the ring on whatever the app focuses itself (dialog autofocus...).
        document.addEventListener('focusin', function (e) {
            var t = e.target;
            if (!t || t === document.body || t.nodeType !== 1) return;
            var previous = document.querySelectorAll('.' + FOCUS_CLASS);
            for (var i = 0; i < previous.length; i++) if (previous[i] !== t) previous[i].classList.remove(FOCUS_CLASS);
            paintFocus(t);
            lastRect = rectOf(t);
        }, true);
        // When the focused element disappears (virtual scroll recycling, route
        // change), re-establish focus near the previous position.
        var observer = new MutationObserver(function () {
            var active = document.activeElement;
            if (!active || active === document.body) scheduleRefocus();
        });
        observer.observe(document.documentElement, { childList: true, subtree: true });
    }

    // ------------------------------------------------------------- init
    function init() {
        if (isAndroid) document.documentElement.classList.add('android-tv-shell');
        // Both only serve the shell's external player.
        if (!desktopLayout) {
            installNetworkTracking();
            installClipboardHook();
        }
        installHistoryTracking();
        if (!touchLayout) installRouteTracking();
        if (!touchLayout) installTvNavigation();
        watchReadiness();
    }

    function installTvNavigation() {
        document.documentElement.classList.add('tv-shell');
        document.body.classList.add('tv-shell');
        installStyle();
        installFocusMirror();
        document.addEventListener('keydown', onKeyDown, true);
        // Keyups arrive in queue order: a keydown after one is a new press, however late it runs.
        document.addEventListener('keyup', function (e) {
            if (DIR[e.key]) heldArrow = null;
        }, true);
        window.addEventListener('blur', function () {
            heldArrow = null;
        });
        // Initial focus once Angular has rendered something.
        // Angular can draw the header before the rail: wait until the page stops growing,
        // or the header's first button wins over the rail's current link.
        var attempts = 0, lastCount = -1;
        var timer = setInterval(function () {
            attempts += 1;
            var active = document.activeElement;
            if (active && active !== document.body) return clearInterval(timer);
            var count = candidates(navigationScope(), null).length;
            var settled = count > 0 && count === lastCount;
            lastCount = count;
            if ((settled && focusFirst()) || attempts > 60) clearInterval(timer);
        }, 250);
    }

    function watchReadiness() {
        log('ready (' + (isAndroid ? 'android' : 'browser emulation: F9=Back F10=Menu F8=Play/Pause F7=External') + ')');
        // Report ready only once Angular has rendered (main.ts removes
        // #initial-splash after the first paint). A bundle this engine cannot
        // parse never gets there, so the shell's watchdog shows the diagnostics
        // instead of this call hiding the splash. No cap: the shell is the cap.
        var readyTimer = setInterval(function () {
            var root = document.querySelector('app-root');
            var rendered = !document.getElementById('initial-splash') && (!root || root.childElementCount > 0);
            if (!rendered) return;
            clearInterval(readyTimer);
            native('onReady', location.href);
            // The shell kept the screen on through the splash and stops at onReady: a player
            // that started before (a restored route) says so right after.
            keepScreenOn = anyMediaPlaying();
            if (keepScreenOn) native('setKeepScreenOn', true);
        }, 250);
    }

    window.__tvShell = api;
    if (document.body) init();
    else document.addEventListener('DOMContentLoaded', init);
})();
