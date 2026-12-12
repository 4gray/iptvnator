/**
 * mpv Lua script that re-times an external subtitle against a subtitle track
 * built into the file, usually another language of the same release.
 *
 * Downloaded subtitles are often timed for a different cut or frame rate.
 * The built-in track always matches the video, so its cue start times are
 * a reference: the script shows it as a hidden secondary subtitle, collects
 * its start times while the video plays, finds the offset (and, for frame
 * rate conversions, the speed factor) that makes most of them coincide with
 * external cue starts, then loads a corrected copy of the external file.
 *
 * It runs inside libmpv, so it needs no extra stream connection: providers
 * often allow a single one per account.
 */
export const EMBEDDED_MPV_AUTOSYNC_SCRIPT = String.raw`
local mp = require 'mp'
local msg = require 'mp.msg'

local TEXT_CODECS = { subrip = true, ass = true, ssa = true, mov_text = true,
    webvtt = true, text = true }
local NTSC = 24000 / 1001
-- External time e maps to k * e + d. Frame rate conversions change k.
local RATIOS = { 1, NTSC / 24, 24 / NTSC, NTSC / 25, 25 / NTSC, 24 / 25, 25 / 24 }
local MIN_REFS = 8
local GIVE_UP_REFS = 60
local MAX_SHIFT = 120
local MATCH_TOLERANCE = 0.5
local BIN = 0.2

local processed = {}
local state = nil

local function parse_time(h, m, s, frac)
    return tonumber(h) * 3600 + tonumber(m) * 60 + tonumber(s)
        + tonumber(frac) / (10 ^ #frac)
end

local function parse_srt(path)
    local file = io.open(path, 'rb')
    if not file then return nil end
    local data = file:read('*a')
    file:close()
    data = data:gsub('^\239\187\191', ''):gsub('\r\n', '\n'):gsub('\r', '\n')
    local cues = {}
    for block in (data .. '\n\n'):gmatch('(.-)\n[ \t]*\n') do
        local h1, m1, s1, f1, h2, m2, s2, f2, rest = block:match(
            '(%d+):(%d+):(%d+)[,.](%d+)%s*%-%->%s*(%d+):(%d+):(%d+)[,.](%d+)[^\n]*\n?(.*)')
        if h1 then
            cues[#cues + 1] = { s = parse_time(h1, m1, s1, f1),
                e = parse_time(h2, m2, s2, f2), text = rest }
        end
    end
    table.sort(cues, function(a, b) return a.s < b.s end)
    return cues
end

local function lower_bound(arr, x)
    local lo, hi = 1, #arr + 1
    while lo < hi do
        local mid = math.floor((lo + hi) / 2)
        if arr[mid] < x then lo = mid + 1 else hi = mid end
    end
    return lo
end

-- Distance from x to the closest value of the sorted array.
local function nearest(arr, x)
    local i = lower_bound(arr, x)
    local best = math.huge
    if arr[i] then best = math.abs(arr[i] - x) end
    if arr[i - 1] then best = math.min(best, math.abs(arr[i - 1] - x)) end
    return best, i
end

local function evaluate(k, d)
    local scaled, residuals = state.scaled[k], {}
    for _, r in ipairs(state.refs) do
        local i = lower_bound(scaled, r - d)
        local diff = math.huge
        for _, j in ipairs({ i - 1, i }) do
            local v = scaled[j]
            if v and math.abs(r - (v + d)) < math.abs(diff) then
                diff = r - (v + d)
            end
        end
        if math.abs(diff) < MATCH_TOLERANCE then
            residuals[#residuals + 1] = diff
        end
    end
    table.sort(residuals)
    local median = residuals[math.floor((#residuals + 1) / 2)] or 0
    return #residuals, d + median
end

-- Picks the best (k, d). Near-ties go to the smaller shift: a frame rate
-- conversion looks like a plain offset over the few minutes watched.
local function solve()
    local best = { score = 0 }
    for _, k in ipairs(state.ratios) do
        local scaled = state.scaled[k]
        local bins = {}
        for _, r in ipairs(state.refs) do
            local i = lower_bound(scaled, r - MAX_SHIFT)
            while scaled[i] and scaled[i] <= r + MAX_SHIFT do
                local key = math.floor((r - scaled[i]) / BIN)
                bins[key] = (bins[key] or 0) + 1
                i = i + 1
            end
        end
        local tops = {}
        for key, count in pairs(bins) do
            local total = count + (bins[key - 1] or 0) + (bins[key + 1] or 0)
            tops[#tops + 1] = { key = key, total = total }
        end
        table.sort(tops, function(a, b) return a.total > b.total end)
        for t = 1, math.min(4, #tops) do
            local score, d = evaluate(k, (tops[t].key + 0.5) * BIN)
            score, d = evaluate(k, d)
            local better = score > best.score + 1
                or (score >= best.score - 1
                    and math.abs(d) < math.abs(best.d or math.huge))
            if better then
                best = { score = score, k = k, d = d }
            end
        end
    end
    return best
end

local function format_time(t)
    if t < 0 then t = 0 end
    local ms = math.floor(t * 1000 + 0.5)
    return string.format('%02d:%02d:%02d,%03d', math.floor(ms / 3600000),
        math.floor(ms / 60000) % 60, math.floor(ms / 1000) % 60, ms % 1000)
end

local function synced_path(path)
    local out, n = path:gsub('(%.%a%a%a?%.[sS][rR][tT])$', '.synced%1')
    if n == 0 then out = path:gsub('%.[sS][rR][tT]$', '') .. '.synced.srt' end
    return out
end

local function write_synced(k, d)
    local candidates = { synced_path(state.path) }
    local temp = os.getenv('TEMP') or os.getenv('TMPDIR') or '/tmp'
    local name = state.path:match('([^/\\]+)$') or 'subtitle.srt'
    candidates[2] = temp .. '/' .. synced_path(name)
    for _, out in ipairs(candidates) do
        local file = io.open(out, 'wb')
        if file then
            file:write('\239\187\191')
            for i, cue in ipairs(state.cues) do
                file:write(i, '\n', format_time(k * cue.s + d), ' --> ',
                    format_time(k * cue.e + d), '\n', cue.text, '\n\n')
            end
            file:close()
            return out
        end
    end
    return nil
end

local function finish(text)
    if state then
        mp.set_property('secondary-sid', 'no')
        state.done = true
    end
    if text then mp.osd_message(text, 4) end
end

local function apply(best)
    local seconds = string.format('%+.1f s', best.d)
    if math.abs(best.k - 1) < 1e-6 and math.abs(best.d) < 0.2 then
        finish('Subtitles already match the built-in track')
        return
    end
    local out = write_synced(best.k, best.d)
    if not out then
        finish('Subtitle sync failed: could not write the file')
        return
    end
    processed[out] = true
    local old = state.trackId
    msg.info(string.format('synced %s: k=%.5f d=%.3f (%d/%d)', state.path,
        best.k, best.d, best.score, #state.refs))
    finish(nil)
    mp.commandv('sub-add', out, 'select')
    mp.commandv('sub-remove', tostring(old))
    local speed = math.abs(best.k - 1) < 1e-6 and '' or string.format(', speed x%.4f', best.k)
    mp.osd_message('Subtitles synced to the built-in track (' .. seconds
        .. speed .. ')', 5)
end

local function on_reference(_, value)
    if not state or state.done or type(value) ~= 'number' then return end
    for _, r in ipairs(state.refs) do
        if math.abs(r - value) < 0.05 then return end
    end
    state.refs[#state.refs + 1] = value
    local n = #state.refs
    if n < MIN_REFS then return end
    local best = solve()
    if best.score >= math.max(6, math.ceil(0.6 * n)) then
        apply(best)
    elseif n >= GIVE_UP_REFS then
        finish('Subtitle sync: no reliable match with the built-in track')
    end
end

-- The subtitle's frame rate, from the sidecar the app writes beside downloads.
local function subtitle_fps(path)
    local file = io.open(path .. '.json', 'rb')
    if not file then return nil end
    local data = file:read('*a')
    file:close()
    return tonumber(data:match('"fps"%s*:%s*([%d.]+)'))
end

-- Known subtitle and video frame rates fix the speed factor; otherwise try
-- the common conversions.
local function candidate_ratios(path)
    local sf = subtitle_fps(path)
    local vf = mp.get_property_number('container-fps')
    if sf and sf > 0 and vf and vf > 0 then
        if math.abs(sf - vf) < 0.01 then return { 1 } end
        return { sf / vf }
    end
    return RATIOS
end

local function find_reference(tracks)
    for _, track in ipairs(tracks) do
        if track.type == 'sub' and not track.external
            and TEXT_CODECS[track.codec or ''] then
            return track.id
        end
    end
    return nil
end

local function check_selection()
    local sid = mp.get_property_number('sid')
    local tracks = mp.get_property_native('track-list') or {}
    local current = nil
    for _, track in ipairs(tracks) do
        if track.type == 'sub' and track.id == sid then current = track end
    end
    if state and not state.done and (not current or current.id ~= state.trackId) then
        finish(nil)
        state = nil
    end
    if not current or not current.external then return end
    local path = current['external-filename']
    if not path or processed[path] or not path:lower():match('%.srt$') then
        return
    end
    processed[path] = true
    local refId = find_reference(tracks)
    if not refId then return end
    local cues = parse_srt(path)
    if not cues or #cues < 20 then return end
    local starts = {}
    for i, cue in ipairs(cues) do starts[i] = cue.s end
    local ratios = candidate_ratios(path)
    local scaled = {}
    for _, k in ipairs(ratios) do
        local list = {}
        for i, s in ipairs(starts) do list[i] = k * s end
        scaled[k] = list
    end
    state = { path = path, trackId = current.id, cues = cues, scaled = scaled,
        ratios = ratios,
        refs = {}, done = false }
    mp.set_property_bool('secondary-sub-visibility', false)
    mp.set_property('secondary-sid', tostring(refId))
    mp.osd_message('Syncing subtitles with the built-in track…', 3)
    msg.info('autosync started for ' .. path .. ' against track ' .. refId)
end

mp.observe_property('secondary-sub-start', 'number', on_reference)
mp.observe_property('sid', 'native', check_selection)
mp.observe_property('track-list/count', 'number', check_selection)
`;
