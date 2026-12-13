# Audio layer inventory — /home/cmy/miaunoteblock

Facts only, cited. All paths relative to `src/static/js/` unless noted.

## 1. AudioEngine public API (`audio_engine.js`, global `window.AudioEngine`, L1238-1284)

| Member | Signature | Semantics (as coded) |
|---|---|---|
| `init` | `initAudioEngine()` L151 | Lazy-creates singleton `AudioContext`; builds compressor + dry/wet reverb chain; then `preloadAllSounds()` (L489) and `ensureClipStreamWorklet()` (L628). No-op if ctx exists. |
| `playNote` | `playMinecraftNote(instrument, key, velocity=100, pan=50, pitch=0, layer, when)` L883 | Fire-and-forget; **returns undefined**. `instrument` = NBS id (0-19 default, ≥20 custom registry); `key` 0-87 NBS key; `velocity` 0-100 *already pre-multiplied by track volume by caller*; `pan` 0-100 (50 = center, mapped `(pan-50)/50` L1000); `pitch` = **cents detune** folded into playbackRate `rate *= 2^(pitch/1200)` (L948); `layer` = layer id used only for per-lane level metering + `stopLayer`; `when` = **absolute `AudioContext.currentTime` seconds**, clamped up to now if past/non-finite (L998). Emits `addNoteStartedListener` callbacks even when sample missing (L931). |
| `addNoteStartedListener` | `(fn) -> unsubscribe()` L1227 | Copy-on-iterate notify `(instrument, key)` per audible note; duplicate registration returns noop. |
| `setInstrumentFilter` | `(number|null)` L1222 | Solo-audition gate: non-matching notes return before any sound/notify (L888). |
| `playNotes` | `(notes[])` L1108 | Loop over `playMinecraftNote` with per-note fields, **drops layer + when**. |
| `getPitch` / `getRate` | `getMinecraftPitch(key)` L472 / `getNotePlaybackRate` L1121 | `0.5 * 2^((key-33)/12)`. |
| `isReady` | `audioReady()` L1128 | True only after *all* 20 OGGs decoded (L517). |
| `setEnhance` / `isEnhanceEnabled` | L231/L236 | `true` (default) = NBS mode: raw sample, constant gain, no envelope, no reverb, masterGain → destination (L296). `false` = ADSR envelope + convolver reverb + compressor. |
| `setStyle` / `getStyle` | L450/L456 | `'dry'` or key of `AudioRender.STYLES`; swaps live chain after masterGain (L280). |
| `stopAll` | L1170 | Stops+disconnects every tracked source, clears `_layerLevels`, rebuilds routing. |
| `stopLayer` | `(layer)` L1136 | Stops sources whose `.layer` matches (used for `'audio:<laneId>'` clips). |
| `decodeAudio` | `(ArrayBuffer) -> Promise<AudioBuffer>` L541 | Also bootstraps ctx + `resume`. |
| `playClip` | `(buffer, whenSec, offsetSec, gain, pan, layerKey)` L560 | Imported-audio playback; >10 s buffers go through an inline AudioWorklet PCM streamer (L687). **Returns bool**. |
| `setClipGain` | `(layerKey, gain)` L1156 | `setTargetAtTime` on live clip gain. |
| `registerCustomInstrument` / `unregister` / `clear` | L1195/1202/1209 | `index >= 20 -> {buffer: AudioBuffer, baseKey, gain}`; rate = `rate(key)/rate(baseKey)`. |
| `getMasterLevel`, `getTrackLevels` | L309/L394 | RMS from a 0-gain analyser tap; per-lane levels are *estimated* from `_recordLayerActivity` (L368), not real per-lane analysers. |
| `getContext`, `getSoundBuffer`, `getSoundArrayBuffer`, `getActiveVoiceCount`, `prewarmClipStreaming`, `isClipStreamReady`, `isClipStreaming`, `getAnalyser` | L1240-1284 | Accessors. |

Aux globals not exported: `AudioEngine` is the only public handle; there is no note-off (samples always play to natural end, L1020).

## 2. Instrument model

- NBS id → OGG name table, 20 entries, `audio_engine.js` L8-27: `0 harp, 1 dbass, 2 bdrum, 3 sdrum, 4 click, 5 guitar, 6 flute, 7 bell, 8 icechime, 9 xylobone, 10 iron_xylophone, 11 cow_bell, 12 didgeridoo, 13 bit, 14 banjo, 15 pling, 16-19 copper{,_exposed,_weathered,_oxidized}`. Unknown/negative → `'harp'` (L920).
- Pitch model = Minecraft note block: one sample per instrument, transposed by playbackRate. No keyzones/velocity layers/banks for default instruments.
- Per-instrument loudness normalization `INSTRUMENT_GAIN` (L125-146, 0.65-0.85) duplicated verbatim in `audio_render.js` `DEFAULT_GAIN` (L233-245) — two tables must stay in sync.
- Duplicate id→name map `SOUND_NAMES` in `audio_render.js` L248-253 (third copy of the mapping).
- Custom instruments: `instrument >= 20`; NBS v6 slot semantics `instrument = 20 + slot` (`modules/33-export.js` L431-456). Sample is a user-supplied file decoded to AudioBuffer, tuned relative to `baseKey` (default 33), gain 0-100 × 0.7 (L900-910, L960-968).
- SoundFont (GM) instruments are a **separate universe**: only used by the MIDI import/timbre tools, never by NBS note playback. `modules/28-midi-dialog.js` L1275-1310: prefers `SoundfontLoader.getPlayer()`, else CDN `WebAudioTinySynth` (`src/index.html` L1874), else Web MIDI.
- SoundFont source: server config `soundfont.url` + `soundfont.name` (`config.yaml` L78-83; served `/api/config` via `server/app.py` L574-577). Currently a Lanzou mirror link for an SF3 pack. Downloaded on demand only, cached in IndexedDB `webnbs_soundfont/files` (`soundfont_loader.js` L13-85); mode from `localStorage['midi_sf_mode']` = `ask|auto|off` (`modules/19-soundfont.js` L46-53, L62-88).

## 3. Transport / clock (`modules/14-playback.js`)

| Concern | Implementation |
|---|---|
| Clock shape | `_clock = {audioTime, tick}` anchor (L68). `tickTime(t) = audioTime + (t-tick)/ticksPerSecond` (L126); inverse `tickForAudioTime` (L134). `ticksPerSecond = tempo × _playbackRate` (L118). |
| Authority | Audio time is master; `rAF` only derives the playhead, `setInterval(scheduleNotes, 20)` (L886) fires the sound. Separated `_schedTick` (scheduler cursor) from `state.currentTick` (visual). |
| Lookahead | `LOOKAHEAD_SEC = 0.12` (L499); `scheduleNotes` (L678) schedules every tick with `tickTime(tick) < currentTime + 0.12`, giving each note an absolute `when`. |
| Late-frame policy | If `tickTime(_schedTick) < now - 0.02`, scheduler **skips** ahead (`skipTo = ceil(tickForAudioTime(now))`, L690-693) rather than bursting notes into one instant. |
| Seek | `seekToTick` (L332): stop clip layers, `AudioEngine.stopAll`, clamp to `getSongLengthTicks()` (L192: `maxTick+4`, extended by audio clips, min 64), `resetPlaybackClock(tick)` (L143) clears `_schedClips` + `_visualTick`. |
| Tempo/rate change | `syncPlaybackClockTempo` (L184-ish) → `rebasePlaybackClock` (L164) re-anchors at `state.currentTick` so the new slope continues after the already-scheduled window; `restartPlayback` (L~900) keeps the loop alive instead of restarting it. |
| Rate | `state._playbackRate` (1 or 2 via right-arrow while playing, L~1030); reverse via `state._playbackReverse` (left-arrow). |
| Loop | Auto-wrap at `tick > totalTicks` → `wrapPlayback` (L661): `wrapTime = max(tickTime(total+1), currentTime)`, stop clips, `resetPlaybackClock(0, wrapTime)`. **Always loops to 0, forever**; NBS `loop/loop_start/max_loop_count` are parsed and re-exported (`07-tabs.js` L172-174, `33-export.js` L486-488) but never used by playback. |
| Region | `regionStartPlay` / `regionStopAfter` from `localStorage` (L189-192); region end clamps both the visual tick and the scheduler `limit` (L686-689). |
| Fallbacks | If ctx missing or `state !== 'running'` (`isAudioClockRunning` L96) or reverse, playback falls back to a `performance.now()` accumulator (L~735-800) that plays notes immediately per tick. Arrow-scrub (L943) is a third rAF loop for frame-stepping with audio while paused. |
| Paused/stopped | `stopAllAudio` + `stopAllAudioClipLayers` (L~1080) on pause/stop; stop resets tick to 0. |
| Song length | `getSongLengthTicks` (L192) — also drives progress bar and MTD UI. |

## 4. Synthesis paths actually in use

| Path | File | Runtime requirement | Used for |
|---|---|---|---|
| Sampler (Web Audio `AudioBufferSourceNode`) | `audio_engine.js` L937-1041 | 20 decoded OGG buffers (or embedded base64), `StereoPannerNode` (optional fallback), `createBufferSource.playbackRate` | **All NBS song/note playback** (the real engine). 96-voice cap L838, oldest-first stealing L853. |
| Oscillator fallback | L1065 | nothing | Only when a sample fails to load (L1057). Square wave, 46.25 Hz × rate. |
| AudioWorklet PCM streamer | L628-807 (`nbw-clip-streamer`) | `ctx.audioWorklet` + Blob URL; falls back to `AudioBufferSource` if worklet missing | Long imported audio clips (>10 s), chunked 0.5 s, 1 s lead. |
| SpessaSynth (`WorkletSynthesizer`) | `spessa_player.js` | `vendor/spessasynth_lib.js` (426 KB) dynamic `import()`, `vendor/spessasynth_processor.min.js` (389 KB) added via `audioWorklet.addModule`, SF3/SF2 ArrayBuffer, ~`BasicSoundBank.isSF3DecoderReady` | MIDI preview / timbre-fitting only (`28-midi-dialog.js`). Adapter API: `noteOn/noteOff/setProgram/send(msg,time)/allSoundOff/noteOffAll/reset/getPresetList/isReady/_ready` (L96-150); connects straight to `ctx.destination`. |
| SF3Player (hand-written RIFF/SF2 parser) | `sf3_player.js` (570 L) | Raw SF2/SF3 bytes; scans `OggS` to detect SF3; SF3 samples decoded lazily (`decodeNext` L251) | Fallback when SpessaSynth fails (`soundfont_loader.js` L212-235). Supports generators SUSTAIN/RELEASE_VOL_ENV, PAN, KEY_RANGE, VEL_RANGE, COARSE/FINE_TUNE, SAMPLE_ID, SCALE_TUNING, EXCLUSIVE_CLASS, OVERRIDING_ROOT_KEY, INITIAL_ATTENUATION (L9-22). No MIDI-clock/sequencer, no real-time effects. |
| WebAudioTinySynth | CDN `https://cdn.jsdelivr.net/npm/webaudio-tinysynth` (`src/index.html` L1874) | network | Last-resort GM synth for MIDI audition when no soundfont. |

Sample delivery: `getSoundArrayBuffer` (L97) prefers `window.SOUNDS_BASE64[name]` (inlined by the `file://` build) and falls back to `fetch(STATIC_BASE + '/sounds/<name>.ogg')`. `assetToArrayBuffer`/WAV prewarm for audio assets live in `modules/22-audio.js` L638-700.

## 5. Export / render-to-file pipeline

| Piece | Location | Facts |
|---|---|---|
| Entry point | `modules/33-export.js` L554 `renderSongToBlob({format:'wav'|'mp3', kbps, styleId, onProgress})` | Builds export song via `buildExportSongData` (L431), collects decoded custom-instrument buffers (L~525-548), calls `AudioRender.renderSong` with `useJsMix: true` (L577). |
| Offline render | `audio_render.js` L287-450 | `OfflineAudioContext(2, len, sampleRate)`; `sampleRate = opts.sampleRate || 44100`, length `(maxTick+1)/tempo + tail` where tail = reverb seconds + 0.8 or 0.5 (L305-309). Per-note gain = `DEFAULT_GAIN × velocity/100 × layerVolume/100` (L379); 5 ms exponential attack; pan `(pan-50)/50`; mute = `layers[i].lock` truthy; solo map. |
| Fast path (default) | `render_jsmix.js` + `audio_render.js` L~470-520 | All notes mixed in plain JS into one Float32 stereo buffer (Catmull-Rom 4-tap resampling, equal-power pan), then one source through `buildChain` — avoids thousands of OfflineAudioContext nodes. Fixed 44100 Hz. Cancellation check every 16 events. |
| Style chain (shared live+offline) | `audio_render.js` L163-283 `buildChain` | 8 presets `dry/ktv/live/hall/club/rock/retro/clear` (L28-125): peaking/shelf EQ → optional waveshaper drive → convolver reverb (seeded mulberry32 IR, deterministic) → postGain → optional compressor. |
| Encoders | `encodeWav` L~520 (16-bit PCM RIFF, stereo, self-written, synchronous) and `encodeMp3(buffer, kbps)` L~560 (lamejs `vendor/lame.min.js`, CBR, default 192 kbps, 1152×4 sample chunks). Ogg Vorbis available only for the separate MGSong export: `modules/37-mgsong-export.js` L~278-334 via `WasmMediaEncoder.min.js` + `ogg_wasm_b64.js` (VBR q4). |
| Size facts | WAV @44.1k/16-bit/stereo = 176.4 KB/s of song; MP3 192 kbps ≈ 24 KB/s. No size caps or streaming-to-disk in code — whole song is held as `AudioBuffer` then a single Blob in memory. |
| Gap | — | `renderSong` takes **notes only**; imported audio clips (`state.audioClips` / `state.audioBuffers`) are **not** included in WAV/MP3 export (no reference in `audio_render.js` or `33-export.js`). |

`compress_est.js` is **not audio**: it is a Web-Worker wrapper around the NBS compression estimator (`nbs_client.js`), models `heuristic|perceptual|presence`, levels `[0.99,0.60,0.40,0.20,0.05]` (L18-19). No audio responsibility.

`audio_fix_utils.js` (not in the brief) supplies pitch detection (autocorrelation), resample, WAV encode, waveform drawing for the custom-instrument tuning UI.

## 6. Minimum viable engine vs optional fidelity

Required to hear a note / play a song (must survive):
1. 20 OGG assets (or base64 inline) + `decodeAudioData`, one shared `AudioContext`.
2. `playNote(instrument, key, velocity, pan, pitchCents, layer, when)` with absolute-time scheduling — `when` is what makes audio time the master clock.
3. PlaybackRate pitch law `0.5·2^((key-33)/12)` and cents detune; per-instrument gain table.
4. Master gain node (0.9, L165) + track volume/mute/solo + channel-audible filtering applied by the caller (`14-playback.js` L539-556).
5. Scheduler: setInterval lookahead over `tickTime`, skip-stale policy, `resetPlaybackClock` on seek/stop/wrap.
6. `stopAll` (pause/stop must kill already-scheduled notes), voice cap.
7. Song length / progress derived from tick + audio clips; region clamp.
8. `addNoteStartedListener` — UI key/track flash is driven from audio (used by piano roll highlights).

Optional / fidelity:
- Reverb+compressor "legacy" chain and the 8 style presets + live chain swap.
- Master/lane level meters (approximate, activity-estimated).
- AudioWorklet streaming for >10 s clips, gain automation per clip.
- Custom instruments (≥20) with pitch-detect tuning.
- WAV/MP3/Ogg export and JS premix fast path.
- SpessaSynth / SF3Player / TinySynth + IndexedDB soundfont cache — only MIDI import preview & timbre fitting, ~1.25 MB of vendor JS + a multi-MB downloaded SF3.
- Reverse playback, arrow scrub, metronome click (`modules/12-keyboard.js` L469: raw oscillator straight to `ctx.destination`, bypassing master gain).

## 7. Bundled assets under `src/static/sounds` (188 KB total, 20 files, Ogg Vorbis, ~44.1 kHz mono)

| file | bytes | ~dur (s) | file | bytes | ~dur (s) |
|---|---|---|---|---|---|
| harp.ogg | 6137 | 0.56 | bell.ogg | 5827 | 0.47 |
| dbass.ogg | 5574 | 0.47 | icechime.ogg | 13271 | 1.18 |
| bdrum.ogg | 3850 | 0.13 | xylobone.ogg | 4551 | 0.13 |
| sdrum.ogg | 3969 | 0.06 | iron_xylophone.ogg | 9559 | 0.64 |
| click.ogg | 3880 | 0.06 | cow_bell.ogg | 8428 | 0.19 |
| guitar.ogg | 7563 | 0.56 | didgeridoo.ogg | 12012 | 0.47 |
| flute.ogg | 8781 | 0.66 | bit.ogg | 11872 | 0.41 |
| banjo.ogg | 12499 | 0.50 | pling.ogg | 6274 | 0.63 |
| copper.ogg | 6075 | 0.30 | copper_exposed.ogg | 6436 | 0.36 |
| copper_weathered.ogg | 5917 | 0.30 | copper_oxidized.ogg | 6088 | 0.34 |

Durations derived from the Ogg granule position of the last page (÷44100); treat as ±small.

Other audio-capable assets: `vendor/lame.min.js` 156 KB (MP3), `vendor/spessasynth_lib.js` 426 KB + `vendor/spessasynth_processor.min.js` 389 KB + `vendor/spessasynth_lib.d.ts` 43 KB, `vendor/WasmMediaEncoder.min.js` 5.9 KB + `vendor/ogg_wasm_b64.js` 601 KB (Ogg), `vendor/jszip.min.js` 98 KB (packaging). No `.sf2/.sf3` file ships with the app.

## Risks / open questions observed in code

- Three copies of instrument→sound and gain tables (`audio_engine.js` L8/L125, `audio_render.js` L233/L248) — silent drift risk on rewrite.
- `playNote` takes velocity already multiplied by track volume and `pan` in 0-100 — an easy contract to get wrong; layer `stereo` field is parsed/stored but never used in playback (only `note.pan` is, `nbs_client.js` L997-1008).
- `isReady()` requires all 20 samples; a single 404 keeps it false forever (L517-521).
- Export ignores imported audio clips, so an exported WAV/MP3 will not match what the user hears if they added audio lanes.
- `when` is in the *raw* `AudioContext.currentTime` domain; any change of context (or a suspended context) invalidates outstanding schedules — handled only via `resetPlaybackClock`.
- Lane level meters are activity estimates, not measurements; a different UI (Blender-like) that wants real meters needs per-lane analysers.
