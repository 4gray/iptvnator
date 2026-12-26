# Live subtitles with translation

Live subtitles is a lab (Settings → Labs → Live subtitles with translation,
off by default, see [labs.md](labs.md)). With it on, the subtitle list of the
web players gets one more entry, "Live translation". Choosing it writes
subtitles from the speech of what is playing and translates them into the
viewer's language while it plays.

Recognition and translation do not run inside the app. They run in a separate
local program, the engine, that the viewer starts. The app sends it the audio
of the playing stream and draws the lines it answers with. Nothing leaves the
machine unless the viewer points the lab at an engine on another machine.

## Parts

| Part | Where | Job |
| --- | --- | --- |
| Lab definition, options, language list | `libs/shared/interfaces/src/lib/labs-live-subtitles.ts` | `liveSubtitles` + `liveSubtitlesOptions` (`engineUrl`, `targetLanguage`, `sourceLanguage`, `holdLivePicture`, `voiceOver`) |
| Requirement checks | `libs/workspace/shell/util/src/lib/lab-requirements-live-subtitles.ts` | Audio decoding available, engine answers, player is a web player |
| Options page | `libs/workspace/settings/feature/src/lib/settings-live-subtitles-section.component.*` | Engine address with a live status line, the two languages, the hold switch, the voice-over switch |
| fMP4 reading, resampling, protocol, cue store | `libs/playback/util/src/lib/live-subtitles/` | Pure code without DOM access |
| Tap, audio pipeline, element capture, engine client, session, hold, overlay, track | `libs/ui/playback/src/lib/live-subtitles/` | Everything bound to the media element |
| Reload of a film with CORS | `libs/ui/playback/src/lib/web-player-view/web-player-cross-origin-retry.ts` | Provided to the track as `LIVE_SUBTITLE_HOST` |
| Voice-over | `live-subtitle-voice-queue.ts` (util), `live-subtitle-voice.ts` (UI) | Which spoken line is due, playing it, lowering the programme |
| Engine | `tools/live-subtitles-engine/` | Phrase cutting, speech recognition, translation, speech for the voice-over |

`WebVideoControlsAdapter` owns one `LiveSubtitleTrack` per player.
`connectWebVideoPicture` hands it `LiveSubtitlesService` as its port, so the
adapter itself has no Angular dependency on the lab.

## From the stream to a line on screen

1. **Tap.** While the lab is on, `MediaSourceTap` wraps
   `MediaSource.prototype.addSourceBuffer`,
   `SourceBuffer.prototype.appendBuffer` / `changeType` and
   `URL.createObjectURL`. Video.js, hls.js and mpegts.js all feed the media
   element through Media Source buffers with fragmented MP4, whatever the
   stream's own container is, so one tap covers the three engines. The tap
   never changes what a player appends; it hands listeners a copy.
2. **Replay window.** Audio is appended ahead of the playhead, for a film
   often minutes ahead. A listener that subscribes later (subtitles turned on
   in the middle, a seek, the engine coming back) would hear nothing. The tap
   therefore keeps, per buffer, the last init segment and the most recent
   appends: 6 MB for an audio-only buffer, 32 MB for a buffer that may carry
   audio next to the picture, nothing for a picture-only buffer. A new
   listener gets them in order before live appends.
3. **Audio pipeline.** `Fmp4AudioDemuxer` picks the audio track out of the
   appended bytes and yields encoded frames with their media time.
   `LiveSubtitleAudioPipeline` decodes them with WebCodecs `AudioDecoder`,
   mixes to mono and resamples to 16 kHz (`PcmResampler`).
4. **Session.** `LiveSubtitleSession` ticks every 100 ms. It forwards PCM to
   the engine with the media time of its first sample, skips audio that is
   more than a second behind the playhead, stores the cues that come back and
   reports a status (`connecting`, `waiting`, `holding`, `listening`,
   `running`, `problem`). On `seeking` and when the engine returns it starts
   a fresh pipeline and subscribes again, which replays the window. Cues it
   already has are kept; a phrase heard again replaces its old cue.
5. **Overlay.** `LiveSubtitleOverlay` is a `div` over the video with the
   current cue or a status notice. It lifts itself above the shared controls
   bar while that is visible. During a hold the notice wins over a cue.
6. **Track.** `LiveSubtitleTrack` adds the pseudo track (id `900000`) to the
   adapter's subtitle list and starts or stops the session when it is chosen.
   The entry has no language, so picking it leaves the remembered subtitle
   language alone. It has a fixed title, so the per-series track choice of
   the [controls contract](player-controls-contract.md) finds it again in
   the next episode.

## A film that plays as a plain file

A movie or an episode that the media element loads by itself (a direct link
to an MP4 or MKV file) never passes a Media Source buffer, so the tap has
nothing to hand out. The session notices that (`currentSrc` is not a `blob:`
address, or no buffer shows up within four seconds) and listens to the
element instead: `startLiveSubtitleCapture` reads the sound of
`video.captureStream()` through `MediaStreamTrackProcessor` and feeds the
same PCM stage as the decoder (`LiveSubtitlePcmStage`).

- **Late lines.** The element is heard only as it plays, so a phrase comes
  back after it was spoken. `LiveSubtitleLateLines` shows such a line when it
  arrives, one after another, for as long as it takes to read. The status
  notice says so (`listening` with `late`). There is no hold: nothing can be
  heard ahead.
- **Going back.** Every phrase is also kept at its true time. After a seek
  back the lines appear with the speech, and a phrase heard a second time is
  not queued as a late line again.
- **Media time.** A captured block is placed at `currentTime` minus its own
  length. A gap of 0.4 s (pause, seek) or a drift of more than a second
  starts a new run, which the engine treats like a seek.
- **Permission to read.** Chromium hands out an element's sound only for
  media it may read. The packaged desktop window may; a window served over
  HTTP (development) may not, and `captureStream()` throws a
  `SecurityError`. The session then asks its host once to load the media
  again with `crossorigin="anonymous"`
  (`WebPlayerCrossOriginRetry.reloadReadable`, the same reload the player
  uses for redirected range requests, with the same conditions). The service
  remembers for 20 seconds that the reload was for the subtitles, so the
  track of the reloaded player turns itself on again. If the reload is
  refused or does not come within 15 seconds, the track reports that the
  sound cannot be read. If the reloaded media fails to play (a provider
  that breaks off a range request with CORS), the retry starts it once more
  without CORS instead of showing the failure, never asks for that video
  again, and the track comes back once to report that the sound cannot be
  read (`takeReadableLost`).

## Holding a live stream

A line can only appear in time if its phrase was heard before it is shown.
Films are buffered far ahead, so this is free. A live stream is buffered a few
seconds ahead, and a phrase of up to eight seconds has to end before it can be
translated.

With "Hold back live picture" on (the default), a live stream that has less
than 12 seconds of audio ahead is paused once until it has. The decision waits
one second so the replayed window is read first. The hold ends when the lead
is reached, when the audio stops growing for four seconds, when the viewer
presses play, or after 22 seconds at the latest. With the option off, lines of
a live stream arrive after the words.

## Engine protocol, version 1

One WebSocket per viewer session. Text messages are JSON.

| Direction | Message |
| --- | --- |
| engine → app | `{"type":"hello","protocol":1,"engine":"<display name>","voice":<bool>}` right after connect |
| app → engine | `{"type":"start","protocol":1,"sampleRate":16000,"sourceLanguage":"auto"` or a code`,"targetLanguage":"<code>"}`, with `"voice":true` when the viewer wants the lines spoken |
| engine → app | `{"type":"ready","engine":"<display name>","voice":<bool>}` or `{"type":"error","code":"<reason>"}` |
| app → engine | binary: float64 little-endian media time of the first sample, then int16 little-endian mono PCM |
| engine → app | `{"type":"cue","start":<s>,"end":<s>,"text":"…","sourceText":"…","language":"<code>"}` |
| engine → app | binary, only after `"voice":true`: float64 start and float64 end of the phrase, uint32 sample rate, uint32 zero, then int16 mono PCM of the spoken line, all little-endian |

Times are seconds on the media element's timeline. A jump of more than 0.3 s
between two audio messages tells the engine that the viewer seeked or changed
the channel: it drops the phrases still waiting and forgets the translation
context. The options page and the requirement check use the `hello` message
alone (`probeLiveSubtitleEngine`) and never send audio.

The `voice` fields are optional additions to version 1: an engine without
them never sends a spoken line, and an app without them never asks for one.
`hello.voice` says that the engine can speak at all, `ready.voice` that it
has a voice for the target language of this session.

The app reconnects after 2, 5, 10 and then every 20 seconds.

## The engine

`tools/live-subtitles-engine/engine.py` is a Python program, not part of the
packaged app. It cuts the audio into phrases (Silero VAD, a forced cut at
eight seconds), recognizes each phrase and translates it with the two
previous phrases as context. One worker serves all viewers in turn; when more
than twelve phrases wait, the oldest are dropped.

| Backend | Models | Runs on |
| --- | --- | --- |
| `mlx` (default) | Whisper large-v3-turbo, TranslateGemma 12B or 4B (4-bit) | Apple Silicon only |
| `captions` | a sherpa-onnx transducer model | any CPU, recognition without translation; used for tests |

Running it is described in the
[engine README](../../tools/live-subtitles-engine/README.md). The engine
listens on `127.0.0.1` unless told otherwise and has no authentication, so
`--host 0.0.0.0` is for a trusted home network only.

## Embedded MPV

mpv plays through its own process, so nothing goes through Media Source. The
frame-copy helper reads the sound ahead instead
(`native/helper/frame_helper_audio_ahead.h`):

1. `dump-cache` copies the next seconds that mpv has already cached into a
   FIFO, as NUT. The provider sees no second connection and no media is
   written to disk; the FIFOs live in a private temporary folder that is
   removed with the session.
2. A second libmpv handle without a picture decodes those bytes to 16 kHz mono
   PCM. Only the end of a dumped range is known exactly, so the samples are
   placed on the media timeline from the end backwards.
3. The samples and the playback clock (five times a second) go to the renderer
   as `EMBEDDED_MPV_AUDIO_AHEAD_EVENT`.

`EmbeddedMpvLiveSubtitleFeed` turns those events into a `LiveSubtitleFeed`,
which `LiveSubtitleSession` takes in place of a `<video>` and the tap; cues,
the live hold and late lines are the same code. `EmbeddedMpvLiveSubtitles`
adds the entry to the subtitle list and draws over the frame canvas. The sound
starts over when the audio track changes and when the engine comes back.

Live MPEG-TS plays with half a second of cache. While the subtitles are on the
helper raises `cache-secs` and `demuxer-max-back-bytes`, and puts both back
afterwards. It checks them on every tick, because a reload of the stream (a
reconnect) applies the short cache again.

What the helper does when there is nothing ahead:

- A live stream without a lead (the hold is off or used up, or the stream was
  reloaded) is read right behind its playhead, in pieces of about two seconds.
  The lines then come after the words, through the same late lines as a plain
  file in the web players. Only when the reading falls more than four seconds
  behind does it skip to the playhead.
- A range can only start at a keyframe that is in the cache. A live stream
  that has just been joined has none until the next one arrives, so its first
  ranges fail. A failed range is asked for again a second later.
- A stream that plays but has no sound in the cache for five seconds (no audio
  track, or no audio output on the machine, which makes mpv drop the track)
  and ranges that keep failing for fifteen seconds both end in the
  `unavailable` event, and the track reports that the sound cannot be read.
- When mpv starts the stream once more (a reconnect) the helper sends
  `reloaded` and reads from the new playhead. The stream may count its time
  from zero again, so the session drops the lines it kept, and a reported
  "cannot read the sound" is taken back. The engine still answers the phrase
  that the break cut off, with its time on the old clock: from then on the
  session takes no line that starts after the sound it has sent. The hold is not repeated: after a
  reconnect the lines of a live stream come late.
- mpv before 0.39 reports no cache end per stream. The helper then takes the
  end of the whole cache, which puts a line up to about 0.2 s off. The
  seekable range is of no use for this: it stops at the last keyframe of the
  picture.

The capability `audioAhead` says whether the running engine can do this.

## Voice-over

With "Speak the translation" on (off by default) every translated line is
also spoken, and the programme's own sound is lowered under it. It is the
same session and the same engine connection as the subtitles; the lines stay
on screen.

**Engine.** After a cue is sent, the line goes to a second worker
(`voice.py`) that speaks it with a Piper voice through sherpa-onnx on the
CPU, so the translator never waits for speech. `VOICES` holds one or two
voices per language. With two, the lower or the higher one is taken by the
median pitch of the heard phrase (split at 175 Hz); a phrase with too little
voiced sound keeps the previous choice. A line that runs longer than its
phrase is spoken again faster, up to 1.4 times. A voice is downloaded on
first use into the engine's cache. Nothing is spoken when the speech is
already in the target language, and at most six lines wait for the voice: the
oldest are dropped, so the voice falls silent rather than behind.

**App.** `LiveSubtitleVoiceQueue` keeps the spoken lines by media time and
hands out one when the playhead reaches its phrase. A line that arrives late
is spoken at once, a line more than four seconds overdue is skipped, and a
line never starts while another is spoken. `LiveSubtitleVoice` plays it
through one shared `AudioContext` at the player's volume, pauses and resumes
with the picture, stops on a seek and drops everything when the stream is
loaded again.

**Lowering the programme** goes through `LiveSubtitleVoiceOutput.duck(level)`
(0.18 while a line is spoken, back to 1 about 0.35 s after the last word):

- Web players: `duckVideo` in `web-video-controls.media-helpers.ts` keeps the
  viewer's volume in a registry and sets `video.volume` to the lowered value.
  `readVideoVolume` and `applyVideoVolume` answer with the viewer's volume, so
  the slider does not move, and the three places that save the volume skip a
  lowered one (`isVideoDucked`). The element is not routed through Web Audio:
  that cannot be undone for an element and silences cross-origin media
  without CORS.
- Embedded MPV: the helper command `duck` adds the labelled filter
  `@iptvnator-duck:lavfi=[volume=volume=1]` once and then changes it with
  `af-command`, so mpv's own `volume` and what the app shows stay as they
  are. The command is repeated for a moment after the filter is added,
  because a new filter graph does not take commands at once.

## Limits

- External players decode on their own, the app cannot hear them. Embedded
  MPV has the entry only with the frame-copy engine on macOS and Linux: the
  native view cannot have lines drawn over it, and Windows has no FIFO that
  the helper could read through.
- A film that plays as a plain file gets its lines a few seconds after the
  speech (see above). In the PWA such a file is heard only when it comes
  from the app's own origin; otherwise the track shows that the sound cannot
  be read.
- Through Media Source buffers: AAC and MP3 audio; AC-3, E-AC-3 and Opus
  report "format not supported". A plain file is heard in whatever format
  the browser itself plays, so a file whose sound the browser cannot decode
  stays silent for the subtitles too.
- The engine with translation needs an Apple Silicon Mac, about 8 GB of
  downloads and about 10 GB of memory with the 12B translator.
- After a seek into the middle of a phrase the phrase starts cut off.
- Subtitles are not saved and are not available to the mini player window or
  multiview tiles unless the track is chosen there.
- The voice-over speaks after the translation, so on a film that plays as a
  plain file and on a live channel without the hold it comes as late as the
  lines do. The player does not say when the engine has no voice for the
  language. The legacy keyboard shortcuts of Video.js and ArtPlayer read the
  lowered volume while a line is spoken. Which of two voices is the lower
  one was measured for Russian and English only.
- Each Piper voice has its own licence, some of them non-commercial. The
  engine downloads a voice to the viewer's machine; the app ships none.

## Rules that must hold

- The tap is installed only while the lab is on and never alters, delays or
  drops an append.
- The bytes the tap shares are read-only for every listener.
- No audio and no recognized text is logged or stored by the app.
- The app never starts the engine and never downloads models.
- A protocol change that an older engine cannot read bumps
  `LIVE_SUBTITLE_PROTOCOL_VERSION` and `PROTOCOL` in `engine.py` together.
  The engine answers a `start` of another version with the error
  `protocol-mismatch` instead of guessing.

## Tests

- Unit specs sit next to the code in both `live-subtitles` folders, with the
  synthetic fMP4 builder `libs/shared/testing/src/lib/fmp4-audio-fixture.ts`.
- `apps/electron-backend-e2e/src/live-subtitles-lab.e2e.ts` plays a local
  stream in Video.js against a stand-in engine (`page.routeWebSocket`) and
  checks the lab switch, the status line, the track, the audio that reaches
  the engine and the line on screen.
  A second test plays a plain MP4 file and checks that the element's sound
  reaches the engine. The E2E window is the packaged one, which may read the
  element as it is; the reload with CORS is covered by the unit specs of the
  session, the track and `WebPlayerCrossOriginRetry`.
  A third test plays a film in Embedded MPV with the frame-copy engine and
  checks that more sound reaches the engine than was played. It is skipped
  where the engine cannot read ahead. It gives mpv the silent output
  `ao=null`: on a runner without a sound device mpv would otherwise play the
  film without its audio track, and the track would report that the sound
  cannot be read.
  The first test also turns the voice-over on: the stand-in engine sends a
  spoken line, and the test checks that the element's volume drops under it,
  comes back and that the lowered value is never saved. Lowering Embedded
  MPV is covered by the specs of the feed and the adapter; the helper
  command itself was measured by hand (`ao=pcm`, level 0.18 of a steady
  tone).
- A check with the real models is manual: start the engine and play any
  stream with speech.
