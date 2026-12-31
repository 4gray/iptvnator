import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Keep MPV's original OSC. A managed singleton episode is held at genuine
 * EOF, never looped or prequeued. Two stock OSC commands become app-owned
 * bindings; the only additional surface is the legacy Next episode modal. */
export const MPV_NAVIGATION_SCRIPT = String.raw`
local overlay = mp.create_osd_overlay("ass-events")
local play_area, cancel_area = "iptvnator-modal-play", "iptvnator-modal-cancel"
local owner, snapshot, hints, countdown = nil, nil, nil, nil
local cancelled, sent, last_second = false, false, nil
local modal_generation = 0
local overrides = {
    ["osc-playlist_prev_mbtn_left_command"] = "script-binding iptvnator_navigation/previous-episode",
    ["osc-playlist_next_mbtn_left_command"] = "script-binding iptvnator_navigation/next-episode"
}
local settings = {
    {"keep-open", "always"}, {"loop-file", "no"}, {"loop-playlist", "inf"}
}

local function owns_entry()
    local list = mp.get_property_native("playlist")
    return owner and list and #list == 1 and list[1].id == owner
end

local function emit(kind)
    if owns_entry() then
        mp.commandv("script-message", "iptvnator-" .. kind, tostring(owner))
    end
end

local function hide_modal()
    modal_generation = modal_generation + 1
    if countdown then countdown:kill(); countdown = nil end
    last_second = nil
    mp.disable_key_bindings(play_area)
    mp.disable_key_bindings(cancel_area)
    overlay:remove()
end

-- Restore only the properties/keys this exact lease changed. Deliberate
-- changes by the user/another script and unrelated script options survive.
local function restore()
    local prior = snapshot
    snapshot = nil
    if not prior then return end
    -- Disable the synthetic loop before unholding EOF.
    for i = #settings, 1, -1 do
        local name, value = settings[i][1], settings[i][2]
        if prior.properties[name] and mp.get_property(name) == value then
            mp.set_property(name, prior.properties[name])
        end
    end
    local opts = mp.get_property_native("options/script-opts", {})
    local changed = false
    for key, value in pairs(overrides) do
        if opts[key] == value then
            opts[key] = prior.opts[key]
            changed = true
        end
    end
    if changed then mp.set_property_native("options/script-opts", opts) end
end

local function retire(notify)
    if notify and owner then
        mp.commandv("script-message", "iptvnator-managed-retired", tostring(owner))
    end
    owner, hints = nil, nil
    hide_modal()
    restore()
end

local function activate()
    local opts = mp.get_property_native("options/script-opts")
    if type(opts) ~= "table" then return false end
    local prior = {properties = {}, opts = {}}
    for _, setting in ipairs(settings) do
        local name = setting[1]
        prior.properties[name] = mp.get_property(name)
        if not prior.properties[name] then return false end
    end
    for key in pairs(overrides) do prior.opts[key] = opts[key] end
    snapshot = prior
    for i = 1, 2 do
        if not mp.set_property(settings[i][1], settings[i][2]) then
            restore(); return false
        end
    end
    for key, value in pairs(overrides) do opts[key] = value end
    if not mp.set_property_native("options/script-opts", opts) then
        restore(); return false
    end
    if not mp.set_property("loop-playlist", "inf") then
        restore(); return false
    end
    return true
end

local function request(direction)
    if not owns_entry() then retire(true); return end
    if not hints then mp.osd_message("Episode navigation is preparing", 2); return end
    if not hints[direction] then
        mp.osd_message(direction == "previous" and "No previous episode" or "No next episode", 2)
        return
    end
    sent = true
    hide_modal()
    emit(direction)
end

local function cancel()
    if not owns_entry() then retire(true); return end
    cancelled = true
    hide_modal()
    emit("cancel-autoplay")
    mp.osd_message("Autoplay cancelled", 2)
end

local function draw(seconds)
    local w, h = mp.get_osd_size()
    if not w or not h or w < 180 or h < 100 then return end
    local scale = math.min(1.8, math.max(0.5, h / 1080), (w - 24) / 750, (h - 12) / 320)
    local function n(v) return math.max(1, math.floor(v * scale)) end
    local width, height, pad = n(700), n(230), n(30)
    local x, y = w - n(50) - width, h - n(90) - height
    local bw, bh = math.floor((width - pad * 2 - n(20)) / 2), n(64)
    local px, py, cx = x + pad, y + height - pad - bh, x + pad + bw + n(20)
    local function rect(left, top, rw, rh, color)
        return string.format("{\\an7\\pos(%d,%d)\\bord0\\shad0\\1c&H%s&\\alpha&H08&\\p1}m 0 0 l %d 0 l %d %d l 0 %d{\\p0}",
            left, top, color, rw, rw, rh, rh)
    end
    local function text(left, top, size, label, centered, color)
        local align = centered and 5 or 7
        return string.format("{\\an%d\\pos(%d,%d)\\fs%d\\b%d\\bord0\\shad0\\1c&H%s&\\clip(%d,%d,%d,%d)}%s",
            align, math.floor(left), math.floor(top), size, centered and 1 or 0, color,
            x+pad, y, x+width-pad, y+height, label)
    end
    local title = hints and hints.title or "Next episode"
    local escaped = mp.command_native({"escape-ass", title}) or "Next episode"
    overlay.res_x, overlay.res_y = w, h
    overlay.data = table.concat({
        rect(x,y,width,height,"161616"),
        text(x+pad,y+n(25),n(42),"Next episode in "..seconds,false,"FFFFFF"),
        text(x+pad,y+n(82),n(28),escaped,false,"D0D0D0"),
        rect(px,py,bw,bh,"555555"),
        text(px+bw/2,py+bh/2,n(27),"Next episode now",true,"FFFFFF"),
        rect(cx,py,bw,bh,"333333"),
        text(cx+bw/2,py+bh/2,n(27),"Cancel",true,"FFFFFF")
    }, "\n")
    overlay:update()
    mp.set_mouse_area(px,py,px+bw,py+bh,play_area)
    mp.set_mouse_area(cx,py,cx+bw,py+bh,cancel_area)
    mp.enable_key_bindings(play_area)
    mp.enable_key_bindings(cancel_area)
end

local function eligible()
    return owns_entry() and hints and hints.next and hints.autoplay and not cancelled and not sent
end

local function near_end()
    local duration = mp.get_property_number("duration")
    local position = mp.get_property_number("time-pos")
    if not duration or duration <= 0 or not position then return false end
    local remaining = duration - position
    local threshold = math.max(12, math.min(30, duration * 0.05))
    return remaining >= 0 and remaining <= threshold
end

local function maybe_modal()
    if not eligible() or not near_end() then
        if countdown then hide_modal() end
        return
    end
    if countdown then return end
    local elapsed, last_tick = 0, mp.get_time()
    local function running()
        return not mp.get_property_native("pause", false) or mp.get_property_native("eof-reached", false)
    end
    local was_running = running()
    local generation = modal_generation
    local function tick()
        -- A seek can invalidate a queued timer even after a new approach
        -- has started its own countdown on the same exact episode.
        if generation ~= modal_generation then return end
        if not eligible() or not near_end() then hide_modal(); return end
        local now, is_running = mp.get_time(), running()
        if was_running and is_running then elapsed = elapsed + (now - last_tick) end
        last_tick, was_running = now, is_running
        local seconds = math.max(0, math.ceil(10 - elapsed))
        if seconds == 0 then
            sent = true
            hide_modal()
            emit("autoplay")
        elseif last_second ~= seconds then
            last_second = seconds
            draw(seconds)
        end
    end
    countdown = mp.add_periodic_timer(0.25, tick)
    tick()
end

-- Scope only stock controller clicks; no top-bar overlay or keyboard overrides.
mp.add_key_binding(nil, "previous-episode", function() request("previous") end)
mp.add_key_binding(nil, "next-episode", function() request("next") end)
mp.set_key_bindings({{"MBTN_LEFT", function() request("next") end}}, play_area, "force")
mp.set_key_bindings({{"MBTN_LEFT", cancel}}, cancel_area, "force")
mp.register_script_message("set-entry", function(id)
    local next_owner = tonumber(id)
    if owner == next_owner and snapshot then return end
    retire(false)
    owner = next_owner
    cancelled, sent = false, false
    if not owns_entry() or not activate() then retire(true); return end
    emit("managed-ready")
end)
mp.register_script_message("clear-entry", function(id)
    if owner == tonumber(id) then retire(false) end
end)
mp.register_script_message("set-state", function(id, previous, next_value, title, autoplay)
    if owner ~= tonumber(id) or not owns_entry() then return end
    hints = {previous=previous=="true", next=next_value=="true",
        title=title ~= "" and title or "Next episode", autoplay=autoplay=="true"}
    if not hints.autoplay or not hints.next then hide_modal() else maybe_modal() end
end)
mp.observe_property("playlist", "native", function()
    if owner and not owns_entry() then retire(true) end
end)
for _, setting in ipairs(settings) do
    local name, expected = setting[1], setting[2]
    mp.observe_property(name, "string", function()
        if snapshot and mp.get_property(name) ~= expected then retire(true) end
    end)
end
mp.observe_property("options/script-opts", "native", function()
    if not snapshot then return end
    local opts = mp.get_property_native("options/script-opts", {})
    for key, expected in pairs(overrides) do
        if opts[key] ~= expected then retire(true); return end
    end
end)
mp.observe_property("time-pos", "number", maybe_modal)
mp.observe_property("osd-dimensions", "native", function()
    if countdown and last_second then draw(last_second) end
end)
mp.add_hook("on_load", 50, function()
    if owner and not owns_entry() then retire(true) end
end)
mp.register_event("start-file", function() if owner then retire(true) end end)
mp.register_event("end-file", function() retire(false) end)
mp.register_event("shutdown", function() retire(false) end)
hide_modal()
`;

interface IpcEndpoint {
    path: string;
    dispose(): void;
}

/** External MPV cannot read Electron ASAR members. Materialize immutable
 * bundled source in a newly allocated private temp directory, then release
 * it together with the exact child endpoint. Failure leaves the dock usable. */
export function withMpvNavigationScript<T extends IpcEndpoint>(
    endpoint: T | undefined
): (T & { navigationScript?: string }) | undefined {
    if (!endpoint) return undefined;
    let directory: string | undefined;
    let script: string | undefined;
    const cleanup = () => {
        try {
            if (script) unlinkSync(script);
        } catch {
            // Already absent or still being read by an exiting player.
        }
        try {
            if (directory) rmdirSync(directory);
        } catch {
            // Never remove an unexpected file or a nonempty directory.
        }
    };
    try {
        directory = mkdtempSync(join(tmpdir(), 'iptvnator-mpv-controls-'));
        script = join(directory, 'iptvnator_navigation.lua');
        writeFileSync(script, MPV_NAVIGATION_SCRIPT, {
            encoding: 'utf-8',
            flag: 'wx',
            mode: 0o600,
        });
        return {
            ...endpoint,
            navigationScript: script,
            dispose: () => {
                endpoint.dispose();
                cleanup();
            },
        };
    } catch {
        cleanup();
        return endpoint;
    }
}
