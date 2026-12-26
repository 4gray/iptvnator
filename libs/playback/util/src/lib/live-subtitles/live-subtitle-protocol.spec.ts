import {
    LIVE_SUBTITLE_PROTOCOL_VERSION,
    createLiveSubtitleStartMessage,
    decodeLiveSubtitleVoice,
    encodeLiveSubtitleAudio,
    normalizeLiveSubtitleEngineUrl,
    parseLiveSubtitleServerMessage,
    probeLiveSubtitleEngine,
} from './live-subtitle-protocol';

describe('live subtitle protocol', () => {
    it('builds the start message', () => {
        expect(createLiveSubtitleStartMessage(16000, 'auto', 'en')).toEqual({
            type: 'start',
            protocol: LIVE_SUBTITLE_PROTOCOL_VERSION,
            sampleRate: 16000,
            sourceLanguage: 'auto',
            targetLanguage: 'en',
        });
    });

    it('asks for the voice-over only when it is wanted', () => {
        expect(
            createLiveSubtitleStartMessage(16000, 'auto', 'en', true)
        ).toMatchObject({ voice: true });
        expect(
            createLiveSubtitleStartMessage(16000, 'auto', 'en', false)
        ).not.toHaveProperty('voice');
    });

    it('reads a spoken line: phrase times, sample rate, then PCM', () => {
        const buffer = new ArrayBuffer(24 + 6);
        const view = new DataView(buffer);
        view.setFloat64(0, 100.5, true);
        view.setFloat64(8, 103.25, true);
        view.setUint32(16, 22050, true);
        view.setInt16(24, 7, true);
        view.setInt16(26, -8, true);
        view.setInt16(28, 32767, true);

        expect(decodeLiveSubtitleVoice(buffer)).toEqual({
            start: 100.5,
            end: 103.25,
            sampleRate: 22050,
            pcm: new Int16Array([7, -8, 32767]),
        });
    });

    it.each([
        ['text', '{"type":"cue"}'],
        ['a header alone', new ArrayBuffer(24)],
        ['an impossible sample rate', voiceMessage(1, 2, 100)],
        ['a phrase that ends before it starts', voiceMessage(5, 2, 22050)],
        ['a time that is not a number', voiceMessage(NaN, 2, 22050)],
    ])('drops a voice message with %s', (_name, raw) => {
        expect(decodeLiveSubtitleVoice(raw)).toBeNull();
    });

    it('packs the media time in front of little-endian PCM', () => {
        const view = new DataView(
            encodeLiveSubtitleAudio(12.5, new Int16Array([1, -2, 32767]))
        );
        expect(view.byteLength).toBe(8 + 6);
        expect(view.getFloat64(0, true)).toBe(12.5);
        expect(view.getInt16(8, true)).toBe(1);
        expect(view.getInt16(10, true)).toBe(-2);
        expect(view.getInt16(12, true)).toBe(32767);
    });

    it('parses the messages of an engine', () => {
        expect(
            parseLiveSubtitleServerMessage(
                '{"type":"hello","protocol":1,"engine":"Stand-in"}'
            )
        ).toEqual({
            type: 'hello',
            protocol: 1,
            engine: 'Stand-in',
            voice: false,
        });
        expect(
            parseLiveSubtitleServerMessage('{"type":"ready","engine":"x"}')
        ).toEqual({ type: 'ready', engine: 'x', voice: false });
        expect(
            parseLiveSubtitleServerMessage(
                '{"type":"ready","engine":"x","voice":true}'
            )
        ).toMatchObject({ voice: true });
        expect(
            parseLiveSubtitleServerMessage(
                '{"type":"cue","start":1,"end":2.5,"text":" A line ","language":"de"}'
            )
        ).toMatchObject({ type: 'cue', start: 1, end: 2.5, text: 'A line' });
        expect(
            parseLiveSubtitleServerMessage('{"type":"error","code":"busy"}')
        ).toMatchObject({ type: 'error', code: 'busy' });
    });

    it.each([
        ['not json', 'nope'],
        ['a binary message', new ArrayBuffer(4)],
        ['an unknown type', '{"type":"other"}'],
        ['a cue without text', '{"type":"cue","start":1,"end":2,"text":" "}'],
        [
            'a cue that ends before it starts',
            '{"type":"cue","start":3,"end":2,"text":"a"}',
        ],
        [
            'a cue without numbers',
            '{"type":"cue","start":"1","end":2,"text":"a"}',
        ],
        ['a list', '[1]'],
    ])('drops %s', (_name, raw) => {
        expect(parseLiveSubtitleServerMessage(raw)).toBeNull();
    });

    it('caps the length of a cue', () => {
        const message = parseLiveSubtitleServerMessage(
            JSON.stringify({
                type: 'cue',
                start: 0,
                end: 1,
                text: 'a'.repeat(5000),
            })
        );
        expect(message?.type === 'cue' && message.text.length).toBe(2000);
    });
});

describe('normalizeLiveSubtitleEngineUrl', () => {
    it.each([
        ['ws://127.0.0.1:8765', 'ws://127.0.0.1:8765'],
        [' 127.0.0.1:8765 ', 'ws://127.0.0.1:8765'],
        ['localhost:9000/', 'ws://localhost:9000'],
        ['http://engine.example.test:8765', 'ws://engine.example.test:8765'],
        ['https://engine.example.test/subs', 'wss://engine.example.test/subs'],
        ['wss://engine.example.test#part', 'wss://engine.example.test'],
    ])('reads %s', (typed, url) => {
        expect(normalizeLiveSubtitleEngineUrl(typed)).toBe(url);
    });

    it.each(['', '   ', 'ftp://engine.example.test', 'ws://user:pass@host', 5])(
        'refuses %s',
        (typed) => {
            expect(normalizeLiveSubtitleEngineUrl(typed)).toBeNull();
        }
    );
});

describe('probeLiveSubtitleEngine', () => {
    class FakeSocket {
        static last: FakeSocket | null = null;
        closed = false;
        private readonly handlers = new Map<string, (event: unknown) => void>();
        constructor(readonly url: string) {
            FakeSocket.last = this;
        }
        addEventListener(type: string, handler: (event: unknown) => void) {
            this.handlers.set(type, handler);
        }
        close() {
            this.closed = true;
        }
        emit(type: string, event: unknown = {}) {
            this.handlers.get(type)?.(event);
        }
    }
    const Socket = FakeSocket as unknown as typeof WebSocket;

    it('resolves with the hello of an engine and closes the socket', async () => {
        const probe = probeLiveSubtitleEngine('ws://127.0.0.1:1', 50, Socket);
        FakeSocket.last?.emit('message', {
            data: '{"type":"hello","protocol":1,"engine":"Stand-in"}',
        });
        await expect(probe).resolves.toMatchObject({ engine: 'Stand-in' });
        expect(FakeSocket.last?.closed).toBe(true);
    });

    it('resolves with null for a refused connection, a stranger and silence', async () => {
        const refused = probeLiveSubtitleEngine('ws://127.0.0.1:1', 50, Socket);
        FakeSocket.last?.emit('error');
        await expect(refused).resolves.toBeNull();

        const stranger = probeLiveSubtitleEngine(
            'ws://127.0.0.1:1',
            50,
            Socket
        );
        FakeSocket.last?.emit('message', { data: 'hello there' });
        await expect(stranger).resolves.toBeNull();

        await expect(
            probeLiveSubtitleEngine('ws://127.0.0.1:1', 10, Socket)
        ).resolves.toBeNull();
        await expect(
            probeLiveSubtitleEngine('ws://127.0.0.1:1', 10, undefined)
        ).resolves.toBeDefined();
    });
});

function voiceMessage(start: number, end: number, rate: number): ArrayBuffer {
    const buffer = new ArrayBuffer(24 + 4);
    const view = new DataView(buffer);
    view.setFloat64(0, start, true);
    view.setFloat64(8, end, true);
    view.setUint32(16, rate, true);
    return buffer;
}
