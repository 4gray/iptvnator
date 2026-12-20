export function matches(row, playlist) {
    return (row.matches ?? []).filter(
        (m) => !playlist || m.playlist === playlist
    );
}

export function isExact(match) {
    return match.via === 'id' || match.via === 'manual';
}

export const types = {
    live: 'LIVE в EPG',
    likelyLive: 'Вероятно LIVE',
    replay: 'Повтор в EPG',
    likelyReplay: 'Вероятно повтор',
    unknown: 'Неясно',
};

// A live option is enough to watch a group live. Only call the whole group
// a replay if all relevant broadcasts show evidence of a replay.
export function broadcastFor(event, playlist, mode, now = 0) {
    const rows = event.rows.filter((row) => {
        if (mode === 'all' || mode === 'missing') return true;
        const options = matches(row, playlist);
        if (mode === 'suggested') return options.length > 0;
        if (!options.some(isExact)) return false;
        if (mode === 'remaining') return row.stop > now;
        if (mode === 'now') return row.start <= now && now < row.stop;
        if (mode === 'later') return row.start > now;
        if (mode === 'past') return row.stop <= now;
        return true;
    });
    const priority = [
        'live',
        'likelyLive',
        'unknown',
        'likelyReplay',
        'replay',
    ];
    const states = rows.map((r) => r.broadcast?.state ?? 'unknown');
    const state = priority.find((s) => states.includes(s)) ?? 'unknown';
    const best = rows.find((r) => r.broadcast?.state === state);
    return { state, best, rows };
}

// One vote per event. A past exact match cannot make a later, unmatched
// airing look available. "LIVE" is editorial metadata, independent of time.
export function availability(event, playlist, now) {
    let state = 'missing';
    let count = 0;
    for (const row of event.rows) {
        const found = matches(row, playlist);
        if (found.some(isExact)) {
            count++;
            if (row.start <= now && now < row.stop) state = 'now';
            else if (state !== 'now' && row.start > now) state = 'later';
            else if (!['now', 'later'].includes(state)) state = 'past';
        } else if (found.length && state === 'missing') state = 'suggested';
    }
    return { state, count };
}

export function coverage(events, playlist, now) {
    const totals = {
        all: events.length,
        exact: 0,
        now: 0,
        later: 0,
        past: 0,
        suggested: 0,
        missing: 0,
    };
    const byPlaylist = new Map();
    for (const event of events) {
        const { state, count } = availability(event, playlist, now);
        totals[state]++;
        if (count) totals.exact++;
        const options = new Map();
        for (const row of event.rows) {
            for (const m of row.matches ?? []) {
                if (isExact(m) || !options.has(m.playlist))
                    options.set(m.playlist, isExact(m));
            }
        }
        for (const [key, exact] of options) {
            const bucket = byPlaylist.get(key) ?? { exact: 0, suggested: 0 };
            bucket[exact ? 'exact' : 'suggested']++;
            byPlaylist.set(key, bucket);
        }
    }
    return { totals, byPlaylist };
}
