import { SecondStreamSplit } from './second-stream-split';

function stage(): { handle: HTMLElement; stage: HTMLElement } {
    const stage = document.createElement('div');
    stage.setAttribute('data-multiview-stage', '');
    stage.getBoundingClientRect = () =>
        ({ left: 100, width: 1000 }) as DOMRect;
    const handle = document.createElement('div');
    stage.append(handle);
    document.body.append(stage);
    return { handle, stage };
}

function pointer(type: string, target: HTMLElement, clientX = 0) {
    const event = new MouseEvent(type, { clientX, button: 0 });
    Object.defineProperty(event, 'currentTarget', { value: target });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    return event as unknown as PointerEvent;
}

describe('SecondStreamSplit', () => {
    let frames: FrameRequestCallback[] = [];
    const flush = () => {
        const queued = frames;
        frames = [];
        queued.forEach((callback) => callback(0));
    };

    beforeEach(() => {
        frames = [];
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation(
            (callback) => frames.push(callback)
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
        document.body.innerHTML = '';
    });

    it('starts centred and follows the pointer within 30–70%', () => {
        const split = new SecondStreamSplit();
        const { handle } = stage();
        expect(split.value()).toBe(50);

        split.down(pointer('pointerdown', handle, 600));
        expect(split.dragging()).toBe(true);
        split.move(pointer('pointermove', handle, 650));
        split.move(pointer('pointermove', handle, 700));
        expect(split.value()).toBe(50);
        flush();
        expect(split.value()).toBe(60);
        split.move(pointer('pointermove', handle, 1050));
        flush();
        expect(split.value()).toBe(70);
        split.move(pointer('pointermove', handle, 120));
        flush();
        expect(split.value()).toBe(30);

        split.up();
        split.move(pointer('pointermove', handle, 600));
        flush();
        expect(split.value()).toBe(30);
    });

    it('steps with the arrow keys and resets with Home or reset()', () => {
        const split = new SecondStreamSplit();
        const key = (key: string) => {
            const event = new KeyboardEvent('keydown', {
                key,
                cancelable: true,
            });
            split.key(event);
            return event;
        };

        expect(key('ArrowRight').defaultPrevented).toBe(true);
        expect(split.value()).toBe(52);
        key('ArrowLeft');
        key('ArrowLeft');
        expect(split.value()).toBe(48);
        key('Home');
        expect(split.value()).toBe(50);
        expect(key('Enter').defaultPrevented).toBe(false);

        split.value.set(66);
        split.reset();
        expect(split.value()).toBe(50);
    });
});
