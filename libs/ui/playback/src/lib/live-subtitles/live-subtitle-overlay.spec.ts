import { LiveSubtitleOverlay } from './live-subtitle-overlay';

function setup() {
    const player = document.createElement('div');
    const stage = document.createElement('div');
    const video = document.createElement('video');
    const bar = document.createElement('div');
    bar.className = 'player-controls__bar';
    stage.appendChild(video);
    player.append(stage, bar);
    document.body.appendChild(player);
    const overlay = new LiveSubtitleOverlay(video);
    const root = stage.querySelector<HTMLElement>(
        '[data-test-id="live-subtitles"]'
    );
    if (!root) throw new Error('no overlay');
    const line = root.firstElementChild as HTMLElement;
    const block = line.firstElementChild as HTMLElement;
    return { overlay, root, line, block, bar, stage };
}

describe('LiveSubtitleOverlay', () => {
    afterEach(() => {
        localStorage.clear();
        document.body.replaceChildren();
    });

    it('sits beside the video and lets clicks through', () => {
        const { root, block } = setup();
        expect(root.style.pointerEvents).toBe('none');
        expect(block.style.display).toBe('none');
    });

    it('shows a cue as plain text and a notice in a quieter style', () => {
        const { overlay, block } = setup();
        overlay.show('Tom & <i>Anna</i>');
        expect(block.textContent).toBe('Tom & <i>Anna</i>');
        expect(block.children).toHaveLength(0);
        expect(block.dataset['kind']).toBe('cue');
        expect(block.style.display).toBe('inline');

        overlay.show('Listening', 'notice');
        expect(block.dataset['kind']).toBe('notice');
        expect(block.style.fontStyle).toBe('italic');

        overlay.show(null);
        expect(block.style.display).toBe('none');
        expect(block.textContent).toBe('');
    });

    it('moves above the control bar while that is on screen', async () => {
        const { root, line, bar } = setup();
        expect(line.style.bottom).toBe('9%');
        root.getBoundingClientRect = () => ({ bottom: 500 }) as DOMRect;
        bar.getBoundingClientRect = () => ({ top: 420 }) as DOMRect;
        bar.classList.add('player-controls__bar--visible');
        await Promise.resolve();
        expect(line.style.bottom).toBe('max(9%, 90px)');
        bar.classList.remove('player-controls__bar--visible');
        await Promise.resolve();
        expect(line.style.bottom).toBe('9%');
    });

    it('removes itself', () => {
        const { overlay, stage } = setup();
        overlay.destroy();
        expect(
            stage.querySelector('[data-test-id="live-subtitles"]')
        ).toBeNull();
    });
});
