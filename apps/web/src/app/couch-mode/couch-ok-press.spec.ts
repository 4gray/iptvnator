import { CouchOkPress } from './couch-ok-press';

describe('CouchOkPress', () => {
    let long: jest.Mock;
    let clicked: jest.Mock;
    let keyed: jest.Mock;
    let press: CouchOkPress;
    let button: HTMLButtonElement;

    beforeEach(() => {
        jest.useFakeTimers();
        long = jest.fn();
        clicked = jest.fn();
        keyed = jest.fn();
        document.body.innerHTML = '<button>row</button><div></div>';
        button = document.querySelector('button') as HTMLButtonElement;
        button.addEventListener('click', clicked);
        document.body.addEventListener('keydown', keyed);
        press = new CouchOkPress(450, long);
    });

    afterEach(() => {
        document.body.removeEventListener('keydown', keyed);
        press.cancel();
        jest.useRealTimers();
    });

    it('acts on release when short', () => {
        press.start(button);
        jest.advanceTimersByTime(449);
        expect(clicked).not.toHaveBeenCalled();

        press.release();
        jest.advanceTimersByTime(1000);

        expect(keyed).toHaveBeenCalledTimes(1);
        expect(clicked).toHaveBeenCalledTimes(1);
        expect(long).not.toHaveBeenCalled();
        expect(press.pending).toBe(false);
    });

    it('does only the long action when held', () => {
        press.start(button);
        jest.advanceTimersByTime(450);
        expect(press.pending).toBe(true);

        press.release();

        expect(long).toHaveBeenCalledTimes(1);
        expect(clicked).not.toHaveBeenCalled();
        expect(keyed).not.toHaveBeenCalled();
    });

    it('marks the key press it gives to the page', () => {
        const replays: boolean[] = [];
        button.addEventListener('keydown', (event) =>
            replays.push(press.isReplay(event))
        );

        press.start(button);
        press.release();

        expect(replays).toEqual([true]);
    });

    it('does not click when the page handles the key itself', () => {
        button.addEventListener('keydown', (event) => event.preventDefault());

        press.start(button);
        press.release();

        expect(clicked).not.toHaveBeenCalled();
    });

    it('only sends the key to an element a browser would not click', () => {
        const area = document.querySelector('div') as HTMLDivElement;
        area.addEventListener('click', clicked);

        press.start(area);
        press.release();

        expect(keyed).toHaveBeenCalledTimes(1);
        expect(clicked).not.toHaveBeenCalled();
    });

    it('does nothing once cancelled or when its element is gone', () => {
        press.start(button);
        press.cancel();
        press.release();
        press.start(button);
        button.remove();
        press.release();
        jest.advanceTimersByTime(1000);

        expect(clicked).not.toHaveBeenCalled();
        expect(long).not.toHaveBeenCalled();
    });
});
