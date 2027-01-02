import { execFileSync } from 'node:child_process';
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmdirSync,
    unlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    MPV_NAVIGATION_SCRIPT,
    withMpvNavigationScript,
} from './mpv-navigation-script';

describe('standalone MPV navigation surface', () => {
    it('materializes independent app-owned scripts and disposes only their own files', () => {
        const first = withMpvNavigationScript({
            path: 'first',
            dispose: jest.fn(),
        })!;
        const second = withMpvNavigationScript({
            path: 'second',
            dispose: jest.fn(),
        })!;
        try {
            expect(first.path).toBe('first');
            expect(first.navigationScript).toBeTruthy();
            expect(second.navigationScript).toBeTruthy();
            expect(first.navigationScript).not.toBe(second.navigationScript);
            expect(readFileSync(first.navigationScript!, 'utf8')).toBe(
                MPV_NAVIGATION_SCRIPT
            );
            first.dispose();
            expect(existsSync(first.navigationScript!)).toBe(false);
            expect(existsSync(second.navigationScript!)).toBe(true);
        } finally {
            first.dispose();
            second.dispose();
        }
        expect(existsSync(second.navigationScript!)).toBe(false);
    });

    it('has no unowned socketless player control', () => {
        expect(withMpvNavigationScript(undefined)).toBeUndefined();
    });
});

// Opt in with an existing MPV executable. The real Lua interpreter runs
// a fake clock, player properties and overlay, with no media or window.
const mpvExecutable = process.env.IPTVNATOR_TEST_MPV_EXECUTABLE;
const nativeTest = mpvExecutable ? it : it.skip;
nativeTest(
    'restarts countdown after seeking out and back, fences stale ticks and preserves explicit Cancel',
    () => {
        const endpoint = withMpvNavigationScript({
            path: 'modal-test',
            dispose: jest.fn(),
        })!;
        const directory = mkdtempSync(
            join(tmpdir(), 'iptvnator-mpv-modal-test-')
        );
        const script = join(directory, 'modal-seek.lua');
        const fixture = String.raw`
local real = mp
local p = {playlist={{id=42}}, ["keep-open"]="no", ["loop-file"]="no",
    ["loop-playlist"]="no", ["options/script-opts"]={}, duration=600, ["time-pos"]=571}
local messages, observers, events, buttons, keys, calls = {}, {}, {}, {}, {}, {}
local now, tick = 0, nil
local surface = {drawn=false, update=function(self) self.drawn=true end,
    remove=function(self) self.drawn=false end}
mp = {
    create_osd_overlay=function() return surface end,
    get_property_native=function(k,d) if p[k]~=nil then return p[k] end return d end,
    get_property=function(k) return p[k] end,
    get_property_number=function(k) return p[k] end,
    set_property=function(k,v) p[k]=v; return true end,
    set_property_native=function(k,v) p[k]=v; return true end,
    get_osd_size=function() return 1280,720 end,
    disable_key_bindings=function() end,
    enable_key_bindings=function() end,
    set_mouse_area=function() end,
    set_key_bindings=function(k,section) buttons[section]=k[1][2] end,
    add_key_binding=function(_,name,cb) keys[name]=cb end,
    register_script_message=function(k,fn) messages[k]=fn end,
    observe_property=function(k,_,fn) observers[k]=fn end,
    register_event=function(k,fn) events[k]=fn end,
    add_hook=function() end,
    get_time=function() return now end,
    add_periodic_timer=function(_,fn) tick=fn; return {kill=function() tick=nil end} end,
    commandv=function(...) calls[#calls+1]={...} end,
    command_native=function(x) return x[2] end,
    osd_message=function() end
}
dofile(SCRIPT_PATH)
local function position(value)
    p["time-pos"]=value; observers["time-pos"]()
end
local function arm(id)
    messages["set-entry"](tostring(id))
    messages["set-state"](tostring(id),"true","true","Synthetic next","true")
end
local function count_autoplay()
    local count=0
    for _,call in ipairs(calls) do if call[2]=="iptvnator-autoplay" then count=count+1 end end
    return count
end
arm(42)
assert(surface.drawn and surface.data:find("Next episode in 10"))
local stale = tick
now=4; position(540)
assert(not surface.drawn and tick==nil and count_autoplay()==0)
now=20; position(570)
assert(surface.drawn and surface.data:find("Next episode in 10"))
local fresh=tick
now=29; stale()
assert(surface.drawn and tick==fresh and count_autoplay()==0)
fresh()
assert(surface.data:find("Next episode in 1"))
now=30; fresh()
assert(not surface.drawn and tick==nil and count_autoplay()==1)
fresh(); assert(count_autoplay()==1)

-- Timer itself must check the threshold, even if no property update arrived.
p.playlist={{id=43}}; events["start-file"](); p.duration=100; p["time-pos"]=87
arm(43); assert(not surface.drawn)
position(88); assert(surface.drawn)
local stale2=tick
p["time-pos"]=50; now=50; stale2()
assert(not surface.drawn and tick==nil and count_autoplay()==1)
position(88); assert(surface.drawn)
local cancelled_tick=tick
buttons["iptvnator-modal-cancel"]()
assert(not surface.drawn and tick==nil)
now=80; cancelled_tick(); position(80); position(88)
assert(not surface.drawn and tick==nil and count_autoplay()==1)
assert(calls[#calls][2]=="iptvnator-cancel-autoplay" and calls[#calls][3]=="43")
keys["previous-episode"]()
assert(calls[#calls][2]=="iptvnator-previous" and calls[#calls][3]=="43")
-- User pause must stop the clock, including when the timer keeps firing.
p.playlist={{id=44}}; events["start-file"](); p.duration=100; p["time-pos"]=88
p.pause=false; now=100; arm(44); local paused_tick=tick
now=104; paused_tick(); assert(surface.data:find("Next episode in 6"))
p.pause=true; now=105; paused_tick()
now=300; paused_tick(); assert(surface.drawn and count_autoplay()==1 and surface.data:find("Next episode in 6"))
p.pause=false; now=301; paused_tick(); assert(count_autoplay()==1)
now=306; paused_tick(); assert(surface.data:find("Next episode in 1"))
now=307; paused_tick(); assert(count_autoplay()==2 and not surface.drawn)
-- MPV's held-EOF pause does not block genuine completed episode semantics.
p.playlist={{id=45}}; events["start-file"](); p["time-pos"]=100; p.pause=true; p["eof-reached"]=true
now=400; arm(45); local eof_tick=tick
now=410; eof_tick(); assert(count_autoplay()==3 and not surface.drawn)
mp=real
real.msg.info("PASS_MODAL_SEEK_BACK")
real.commandv("quit")
`;
        try {
            expect(endpoint.navigationScript).toBeTruthy();
            writeFileSync(
                script,
                fixture.replace(
                    'SCRIPT_PATH',
                    JSON.stringify(
                        endpoint.navigationScript!.replace(/\\/g, '/')
                    )
                )
            );
            const output = execFileSync(
                mpvExecutable!,
                [
                    '--no-config',
                    '--load-scripts=no',
                    '--script=' + script,
                    '--vo=null',
                    '--ao=null',
                    '--force-window=no',
                    '--idle=yes',
                    '--terminal=yes',
                ],
                { encoding: 'utf8', timeout: 8000, windowsHide: true }
            );
            expect(output).toContain('PASS_MODAL_SEEK_BACK');
        } finally {
            endpoint.dispose();
            if (existsSync(script)) unlinkSync(script);
            rmdirSync(directory);
        }
    }
);
