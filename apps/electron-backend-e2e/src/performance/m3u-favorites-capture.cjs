/* Test-only observer installed before Electron registers its IPC handlers. */
const { performance } = require('node:perf_hooks');
const now = () => performance.timeOrigin + performance.now();
const KEY = '__m3uFavoritesCapture';
const writeMethods = {
    dbUpsertAppPlaylist: 'DB_UPSERT_APP_PLAYLIST',
    dbMutateM3uFavorites: 'DB_MUTATE_M3U_FAVORITES',
};
const isFavoriteWrite = (channel) =>
    Object.values(writeMethods).includes(channel);

function fullPlaylists(value) {
    if (!value || typeof value !== 'object') return [];
    if (Array.isArray(value)) return value.flatMap(fullPlaylists);
    // A playlist read in two parts or saved as text: the channels cross as
    // text, with their count beside it. A save carries its id itself.
    if (typeof value.document === 'string') {
        return [
            { id: value.playlist?._id ?? value._id, items: value.channels },
        ];
    }
    const items = value.playlist?.items ?? value.items;
    if (Array.isArray(items)) {
        return [{ id: value._id ?? value.id, items: items.length }];
    }
    return [];
}

function validateCapture(state, playlistId) {
    if (!state || state.errors.length)
        throw new Error('favorite-capture-error');
    const writes = state.calls.filter((call) => isFavoriteWrite(call.channel));
    if (
        writes.length !== 1 ||
        writes[0].playlistId !== playlistId ||
        !writes[0].end
    ) {
        throw new Error('favorite-write-not-confirmed');
    }
    if (!state.ack || state.ack < writes[0].end)
        throw new Error('favorite-ack-missing');
    if (state.calls.some((call) => !call.end))
        throw new Error('favorite-in-flight');
    return state.transfers.filter((item) => item.id === playlistId);
}

function installCapture(ipcMain, target = globalThis) {
    let state = null;
    let lastActivity = now();
    let inFlight = 0;
    let timer;
    let previousTick;
    function stopTimer() {
        clearInterval(timer);
    }
    const original = ipcMain.handle.bind(ipcMain);
    ipcMain.handle = (channel, handler) =>
        original(channel, async (event, ...args) => {
            if (!channel.startsWith('DB_')) return handler(event, ...args);
            lastActivity = now();
            inFlight++;
            const active = state;
            const call = {
                channel,
                start: now(),
                end: null,
                senderId: event?.sender?.id,
                playlistId:
                    typeof args[0] === 'string' ? args[0] : args[0]?._id,
            };
            if (active) {
                active.calls.push(call);
                active.transfers.push(
                    ...fullPlaylists(args).map((item) => ({
                        ...item,
                        direction: 'renderer-to-main',
                    }))
                );
            }
            try {
                const result = await handler(event, ...args);
                if (active) {
                    active.transfers.push(
                        ...fullPlaylists(result).map((item) => ({
                            ...item,
                            direction: 'main-to-renderer',
                        }))
                    );
                    call.end = now();
                    if (isFavoriteWrite(channel)) {
                        active.cpu = process.cpuUsage(active.cpuStart);
                        active.rssAfterCommit = process.memoryUsage().rss;
                        active.sampledPeakRss = Math.max(
                            active.sampledPeakRss,
                            active.rssAfterCommit
                        );
                    }
                }
                return result;
            } catch (error) {
                if (active) active.errors.push(channel);
                throw error;
            } finally {
                inFlight--;
                lastActivity = now();
            }
        });
    ipcMain.on('IPTVNATOR_DEBUG_TRACE_EVENT', (event, payload) => {
        if (!state || !Object.hasOwn(writeMethods, payload?.method ?? ''))
            return;
        if (payload.phase === 'success') {
            const writes = state.calls.filter((call) =>
                isFavoriteWrite(call.channel)
            );
            if (
                writes.length !== 1 ||
                writes[0].senderId !== event.sender.id ||
                writes[0].channel !== writeMethods[payload.method] ||
                state.ack !== null
            ) {
                state.errors.push('ambiguous-write-ack');
                return;
            }
            state.ack = now();
            state.maxTimerDelayMs = Math.max(
                state.maxTimerDelayMs,
                now() - previousTick - 10
            );
            stopTimer();
        }
        if (payload.phase === 'error')
            state.errors.push('renderer-write-error');
    });
    const api = {
        idle: () => inFlight === 0 && now() - lastActivity > 500,
        arm() {
            if (inFlight) throw new Error('favorite-arm-in-flight');
            state = {
                calls: [],
                transfers: [],
                errors: [],
                ack: null,
                cpuStart: process.cpuUsage(),
                rssBefore: process.memoryUsage().rss,
                sampledPeakRss: process.memoryUsage().rss,
                maxTimerDelayMs: 0,
            };
            previousTick = now();
            timer = setInterval(() => {
                if (!state) return;
                const tick = now();
                state.maxTimerDelayMs = Math.max(
                    state.maxTimerDelayMs,
                    tick - previousTick - 10
                );
                state.sampledPeakRss = Math.max(
                    state.sampledPeakRss,
                    process.memoryUsage().rss
                );
                previousTick = tick;
            }, 10);
            timer.unref();
        },
        read: () => state,
        stop() {
            stopTimer();
            const result = state;
            state = null;
            return result;
        },
    };
    target[KEY] = api;
    return api;
}
module.exports = {
    KEY,
    fullPlaylists,
    installCapture,
    validateCapture,
    isFavoriteWrite,
};
if (process.versions.electron) installCapture(require('electron').ipcMain);
