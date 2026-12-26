import { createLiveSubtitleStartMessage } from '@iptvnator/playback/util';
import { LiveSubtitleEngineClient } from './live-subtitle-engine-client';
import { FakeEngineSocket } from './live-subtitles.spec-helpers';

function setup(webSocket: typeof WebSocket = FakeEngineSocket.asWebSocket()) {
    const events: string[] = [];
    const client = new LiveSubtitleEngineClient({
        url: 'ws://127.0.0.1:8765',
        start: createLiveSubtitleStartMessage(16000, 'auto', 'en'),
        webSocket,
        onReady: (engine, voice) =>
            events.push(`ready:${engine}${voice ? ':voice' : ''}`),
        onCue: (cue) => events.push(`cue:${cue.text}`),
        onVoice: (clip) =>
            events.push(`voice:${clip.start}:${clip.pcm.length}`),
        onEngineError: (code) => events.push(`error:${code}`),
        onDisconnected: () => events.push('disconnected'),
    });
    return { client, events, socket: FakeEngineSocket.last };
}

const frame = (mediaTime: number, seconds = 0.25) => ({
    mediaTime,
    pcm: new Int16Array(16000 * seconds),
});

describe('LiveSubtitleEngineClient', () => {
    beforeEach(() => {
        FakeEngineSocket.instances = [];
    });

    it('sends start first, then the audio queued while connecting', () => {
        const { client, socket, events } = setup();
        client.sendAudio(frame(1));
        client.sendAudio(frame(1.25));
        expect(socket.sent).toEqual([]);
        socket.open();
        expect(JSON.parse(socket.sent[0] as string)).toMatchObject({
            type: 'start',
            targetLanguage: 'en',
        });
        expect(socket.audioTimes()).toEqual([1, 1.25]);
        client.sendAudio(frame(1.5));
        expect(socket.audioTimes()).toEqual([1, 1.25, 1.5]);
        expect(socket.binaryType).toBe('arraybuffer');
        expect(events).toEqual(['ready:Stand-in engine']);
    });

    it('keeps only the latest two minutes while the socket opens', () => {
        const { client, socket } = setup();
        for (let second = 0; second < 150; second += 1) {
            client.sendAudio(frame(second, 1));
        }
        socket.open();
        const times = socket.audioTimes();
        expect(times).toHaveLength(120);
        expect(times[0]).toBe(30);
    });

    it('passes cues and engine errors on and ignores noise', () => {
        const { socket, events } = setup();
        socket.open();
        socket.message({ type: 'cue', start: 1, end: 2, text: 'A line' });
        socket.emit('message', { data: 'noise' });
        socket.message({ type: 'error', code: 'busy' });
        expect(events).toEqual([
            'ready:Stand-in engine',
            'cue:A line',
            'error:busy',
        ]);
    });

    it('passes spoken lines on and says whether the engine will speak', () => {
        const { socket, events } = setup();
        socket.readyState = 1;
        socket.emit('open');
        socket.message({ type: 'ready', engine: 'Stand-in', voice: true });
        const line = new ArrayBuffer(24 + 8);
        const view = new DataView(line);
        view.setFloat64(0, 3, true);
        view.setFloat64(8, 5, true);
        view.setUint32(16, 22050, true);
        socket.emit('message', { data: line });
        socket.emit('message', { data: new ArrayBuffer(3) });

        expect(events).toEqual(['ready:Stand-in:voice', 'voice:3:4']);
    });

    it('reports a lost connection once', () => {
        const { socket, events, client } = setup();
        socket.emit('error');
        socket.emit('close');
        expect(events).toEqual(['disconnected']);
        client.sendAudio(frame(1));
        expect(socket.sent).toEqual([]);
    });

    it('stays silent after close', () => {
        const { socket, events, client } = setup();
        socket.open();
        client.close();
        socket.message({ type: 'cue', start: 1, end: 2, text: 'late' });
        socket.emit('close');
        expect(socket.closed).toBe(true);
        expect(events).toEqual(['ready:Stand-in engine']);
    });

    it('reports an address no socket can be made for', async () => {
        const Throwing = function () {
            throw new Error('bad address');
        } as unknown as typeof WebSocket;
        const events: string[] = [];
        new LiveSubtitleEngineClient({
            url: 'ws://',
            start: createLiveSubtitleStartMessage(16000, 'auto', 'en'),
            webSocket: Throwing,
            onReady: () => events.push('ready'),
            onCue: () => events.push('cue'),
            onEngineError: () => events.push('error'),
            onDisconnected: () => events.push('disconnected'),
        });
        await Promise.resolve();
        expect(events).toEqual(['disconnected']);
    });
});
