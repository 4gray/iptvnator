import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { CouchResume, RESUME_TIMINGS } from './couch-resume';

const KEY = 'iptvnator:couch-last-live';
const PROFILE = 'profile:11111111-1111-4111-8111-111111111111' as const;

describe('CouchResume', () => {
    let resume: CouchResume;
    let info: jest.SpyInstance;
    let played: string[];

    const saved = (channel = 'Two') =>
        localStorage.setItem(
            KEY,
            JSON.stringify({
                url: '/live',
                link: '#live',
                category: '7',
                channel,
            })
        );
    const row = (name: string) =>
        `<div class="channel-list-item"><button class="channel-content">
            <span class="channel-name">${name}</span></button></div>`;

    /** The live page: choosing the category lists its channels. */
    function livePage({ playsOnClick = true } = {}) {
        document.body.insertAdjacentHTML(
            'beforeend',
            `<app-live-stream-layout>
                <button class="category-item" data-category-id="7">News</button>
                <div id="live-channels"></div>
            </app-live-stream-layout>`
        );
        const category = document.querySelector('.category-item') as Element;
        category.addEventListener('click', () => {
            category.setAttribute('aria-current', 'true');
            const list = document.getElementById('live-channels') as Element;
            list.innerHTML = row('One') + row('Two');
            list.querySelectorAll('.channel-list-item').forEach((item) => {
                const start = () => {
                    played.push(item.textContent?.trim() ?? '');
                    item.classList.add('active');
                    document.body.appendChild(
                        document.createElement('app-web-player-view')
                    );
                };
                item.querySelector('button')?.addEventListener('click', () => {
                    if (playsOnClick) start();
                });
                item.addEventListener('dblclick', start);
            });
        });
    }

    const run = (ms = 120_000) => jest.advanceTimersByTimeAsync(ms);

    beforeEach(() => {
        jest.useFakeTimers();
        localStorage.clear();
        sessionStorage.clear();
        document.body.innerHTML =
            '<nav class="app-rail"><a href="#live" aria-current="page">Live</a></nav>';
        played = [];
        info = jest.spyOn(console, 'info').mockImplementation(() => undefined);
        resume = new CouchResume(document);
    });

    afterEach(() => {
        setActivePersonalScope('shared');
        resume.stop();
        info.mockRestore();
        jest.useRealTimers();
    });

    it('remembers the channel playing', async () => {
        livePage();
        (document.querySelector('.category-item') as HTMLElement).click();
        resume.start();
        await run(RESUME_TIMINGS.saveMs);
        expect(localStorage.getItem(KEY)).toBeNull();

        (
            document.querySelectorAll(
                'button.channel-content'
            )[1] as HTMLElement
        ).click();
        await run(RESUME_TIMINGS.saveMs);

        expect(JSON.parse(localStorage.getItem(KEY) ?? '{}')).toMatchObject({
            link: '#live',
            category: '7',
            channel: 'Two',
        });
    });

    it('plays the saved channel at start', async () => {
        saved();
        livePage();

        resume.start();
        await run();

        expect(played).toEqual(['Two']);
        expect(info).not.toHaveBeenCalled();
    });

    it('opens the live page from the rail first', async () => {
        saved();
        document.querySelector('a')?.addEventListener('click', (event) => {
            event.preventDefault();
            livePage();
        });

        resume.start();
        await run();

        expect(played).toEqual(['Two']);
    });

    it('leaves the live page of another source for the saved one', async () => {
        const url = window.location.href;
        const channel = { category: '7', channel: 'Two', link: '#live' };
        localStorage.setItem(
            KEY,
            JSON.stringify({ ...channel, url: '/workspace/xtreams/a/live' })
        );
        window.history.pushState(null, '', '/workspace/xtreams/b/live');
        livePage();
        document.querySelector('a')?.addEventListener('click', (event) => {
            event.preventDefault();
            expect(played).toEqual([]);
            window.history.pushState(null, '', '/workspace/xtreams/a/live');
        });

        resume.start();
        await run();

        expect(window.location.pathname).toBe('/workspace/xtreams/a/live');
        expect(played).toEqual(['Two']);
        window.history.pushState(null, '', url);
    });

    it('double-clicks when a click does not start playback', async () => {
        saved();
        livePage({ playsOnClick: false });

        resume.start();
        await run();

        expect(played).toEqual(['Two']);
    });

    it('plays the saved one of two channels with the same name', async () => {
        localStorage.setItem(
            KEY,
            JSON.stringify({
                url: '/live',
                link: '#live',
                category: '7',
                channel: 'Two',
                id: '22',
            })
        );
        livePage();
        document
            .querySelector('.category-item')
            ?.addEventListener('click', () => {
                const list = document.getElementById('live-channels');
                const [first, second] = list?.children ?? [];
                first.setAttribute('data-channel-id', '21');
                first.querySelector('.channel-name')!.textContent = 'Two';
                second.setAttribute('data-channel-id', '22');
                second.addEventListener('click', () => played.push('second'));
            });

        resume.start();
        await run();

        expect(played).toContain('second');
    });

    it.each([
        'keydown',
        'keyup',
        'pointerdown',
        'wheel',
        'iptvnator:back-request',
    ])('gives way to the user on %s', async (type) => {
        saved();
        livePage();

        resume.start();
        document.dispatchEvent(new Event(type, { bubbles: true }));
        await run();

        expect(played).toEqual([]);
    });

    it('says why it stopped without naming anything', async () => {
        saved('Missing');
        livePage();

        resume.start();
        await run();

        expect(info).toHaveBeenCalledWith(
            '[Couch mode]',
            'Did not resume: the channel is gone.'
        );
    });

    it('resumes once per window', async () => {
        saved();
        livePage();
        resume.start();
        await run();
        resume.stop();

        new CouchResume(document).start();
        await run();

        expect(played).toEqual(['Two']);
    });

    it('keeps one last channel per profile', async () => {
        saved('Two');
        setActivePersonalScope(PROFILE);
        livePage();

        resume.start();
        await run();

        // The Default's record is not played for a profile.
        expect(played).toEqual([]);

        (document.querySelector('.category-item') as HTMLElement).click();
        (
            document.querySelectorAll(
                'button.channel-content'
            )[0] as HTMLElement
        ).click();
        await run(RESUME_TIMINGS.saveMs);

        expect(
            JSON.parse(localStorage.getItem(`${KEY}:${PROFILE}`) ?? '{}')
        ).toMatchObject({ channel: 'One' });
        expect(JSON.parse(localStorage.getItem(KEY) ?? '{}')).toMatchObject({
            channel: 'Two',
        });
    });

    it('stops replaying when the profile changes', async () => {
        saved();
        livePage({ playsOnClick: true });
        resume.start();
        setActivePersonalScope(PROFILE);
        await run();

        expect(played).toEqual([]);
    });

    it('does nothing without a usable saved channel', async () => {
        localStorage.setItem(KEY, 'not json');
        livePage();

        resume.start();
        await run();

        expect(played).toEqual([]);
        expect(info).not.toHaveBeenCalled();
    });

    it('leaves the settings page alone', async () => {
        saved();
        livePage();
        const url = window.location.href;
        window.history.pushState(null, '', '/workspace/settings');

        resume.start();
        await run();

        expect(played).toEqual([]);
        window.history.pushState(null, '', url);
    });
});
