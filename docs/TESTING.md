# Testing BeatSync

There are two layers of testing. Both are required.

## 1. Automated (no After Effects needed)

```
npm install
npm test
```

This runs the ES3 compatibility check and the tests against mocked
After Effects and ScriptUI APIs. It catches logic errors and syntax that
ExtendScript would reject. It **cannot** confirm real After Effects
behaviour, panel layout or performance.

## 2. Inside After Effects (manual)

Run this checklist on every After Effects version and OS you intend to
support, and record the results in the table at the end. After a version
passes, add it to `BeatSync.VERIFIED_AE_VERSIONS` in `src/main.jsx`. Only
then may it be listed as supported.

Prepare: a composition (e.g. 1920x1080, 30 fps) with a 1-3 minute music
track, and a second composition with no audio.

### Stage 1: panel and environment

- [ ] Installed per INSTALLATION.md, **Window > BeatSync.jsx** opens the panel.
- [ ] Panel docks into a frame; resizing narrow/wide/tall keeps controls usable (no clipped buttons, sliders stretch).
- [ ] Text is readable in the dark UI. Status colours (green/amber/red) are visible. Check the default theme and the brightness setting if changed.
- [ ] Undocked (floating) panel works too.
- [ ] **File > Scripts > Run Script File** on the repository's `BeatSync.jsx` opens a floating palette.
- [ ] **File > Scripts > Install ScriptUI Panel...** with `BeatSync.jsx`: record which folder it copies to (application or per-user). The "could not find its program files" alert shows that path. Following INSTALLATION.md's note then makes the panel open. Update INSTALLATION.md with the confirmed folder.
- [ ] With no project item open: the panel shows "No composition" and an amber message. No error dialogs.
- [ ] **?** shows version, AE version and OS.
- [ ] Every button, checkbox and slider shows a tooltip on hover.
- [ ] Move `BeatSync/src` away: launcher shows the "could not find its program files" alert. Restore it.

### Stage 2: amplitude reading

- [ ] Comp with audio but no amplitude layer: Refresh suggests Convert Audio to Keyframes and names the audio layer.
- [ ] Select the audio layer, **Use Selected**: explains Convert Audio to Keyframes.
- [ ] **How to...** text matches the real menu path in this AE version.
- [ ] Run Convert Audio to Keyframes. **Refresh** lists "#1  Audio Amplitude".
- [ ] **Read Amplitude** reports N keyframes. Confirm N equals the keyframe count on the *Both Channels* slider (select the property and check the keyframe navigator or count with the Graph Editor).
- [ ] The first/last times shown match the first/last keyframes of *Both Channels* in the Timeline.
- [ ] The "loudest at" time matches the highest keyframe in the Graph Editor.
- [ ] **Time base:** drag the Audio Amplitude layer 1 s later in the timeline, Read again. The first time moves by +1 s. This confirms `keyTime()` returns composition time for shifted layers.
- [ ] **Start timecode:** set the comp's Start Timecode to 01:00:00:00. Times display as 1:00:xx. Reading still succeeds.
- [ ] Slider with an expression (e.g. `value*2`): warning shown, values unchanged.
- [ ] Delete some keyframes in the middle: gap warning.
- [ ] Delete all *Both Channels* keyframes: "has no keyframes" error.
- [ ] Delete the Audio Amplitude layer after Refresh, then Read: error, list refreshes, no crash.
- [ ] Reorder layers after Refresh, then Read: still reads the right layer.
- [ ] Switch to the other comp, click Read: panel refreshes to the new comp with an amber message.
- [ ] Two Audio Amplitude layers: choosing the other one in the dropdown clears the read data.
- [ ] **Localized AE (if available):** Convert Audio to Keyframes still detected (position fallback warning shown). Confirm the third slider really is "Both Channels".
- [ ] **Mono audio:** check whether Convert Audio to Keyframes still creates three sliders, and that reading works.
- [ ] **Performance:** a 3-4 minute track at 30 fps (~6,000-7,000 keys) reads in an acceptable time (record seconds). The progress percentage updates.
- [ ] Undo history: Read Amplitude adds no undo steps (it doesn't modify the project).

### Stage 3: beat detection

- [ ] Changing slider/field values, closing and reopening the panel (and restarting AE) restores them.
- [ ] Typing `abc` in a field reverts it; typing `99999` clamps it.
- [ ] Detect Beats before Read Amplitude: red "Read the amplitude data first".
- [ ] **Accuracy by ear:** on a track with a clear kick drum, detect with defaults, hover the beat summary, and compare the listed times with the Timeline (scrub with audio, or preview around a few listed times). Note hits that are missed or extra.
- [ ] Repeat on 3-4 contrasting tracks (e.g. electronic 4/4, rock with live drums, acoustic/vocal, quiet intro then loud chorus). Record counts and the settings needed for a good result.
- [ ] The tempo shown matches the known BPM (or exactly half/double).
- [ ] Changing any setting clears the result with "Click Detect Beats again".
- [ ] A 3-4 minute track at 30 fps detects in under ~2 seconds (record time).
- [ ] Undo history: Detect Beats adds no undo steps.
- [ ] Optional: export real amplitude data for test fixtures (planned dev tool) so detection can be regression-tested on real music.

### Stage 4: markers

- [ ] Create Markers before Detect Beats: red "Detect beats first".
- [ ] After detection: one marker per beat. Spot-check 5 markers against the beat list (hover the beat summary): same times, on frame boundaries.
- [ ] Marker comments read `BeatSync beat n/N | strength s%`. Duration is 0.
- [ ] **Parameters persist:** after Create Markers, save the project, close and reopen it, then Clear Generated. All BeatSync markers go. (If parameters are dropped, the comment fallback should still remove them. Then edit one comment and check whether it is still removed: if not, parameters are not kept. Record the result.)
- [ ] Undo history shows one "BeatSync: Create Beat Markers" step. **Edit > Undo** removes all new markers at once and brings back the previous BeatSync markers.
- [ ] Add your own markers (at a beat frame, between beats, with and without comments). Create Markers: yours are unchanged and the skipped count matches the ones on beat frames. Clear Generated: only yours remain.
- [ ] Create Markers twice: the count doesn't double.
- [ ] Edit the comment of a BeatSync marker, Clear Generated: it is removed too.
- [ ] Comp with Start Timecode 01:00:00:00: markers sit on the beats (not shifted by an hour).
- [ ] Amplitude layer shifted in time, or a comp at a different frame rate than the amplitude data: markers land on frames and on the beats.
- [ ] Clear Generated with no BeatSync markers: info message, no undo step added.
- [ ] Performance: creating ~400 markers (3-4 minute track) takes acceptable time (record seconds).
- [ ] Markers appear on the composition marker track, not on a layer.

### Stage 5: animation

Use a solid or text layer plus a 3D layer, a shape layer, and a layer with
separated position dimensions.

- [ ] Nothing selected / only the Audio Amplitude layer selected: red message, no undo step.
- [ ] Scale only, Intensity 50: one pulse per beat (scrub to 3-4 beats: peak on the beat frame, back to 100% within 6 frames). The Graph Editor shows the shape.
- [ ] Opacity: the layer rests dimmer between beats and flashes on beats. The value never exceeds the layer's original opacity.
- [ ] Position: moves straight up and down (the motion path in the Comp panel is a straight vertical line, not curved loops). This confirms `setSpatialTangentsAtKey` works.
- [ ] Separated dimensions: only Y Position gets keys.
- [ ] 3D layer: scale Z pulses too; position X/Z unchanged.
- [ ] Undo history shows one "BeatSync: Generate Beat Animation" step. One **Edit > Undo** removes every key from every layer.
- [ ] Layer with existing Scale keyframes: the confirm dialog appears. **No** changes nothing and adds no undo step. **Yes** keeps every original keyframe (same times and values) and the original ramp continues under the pulses.
- [ ] Put one of your own keyframes between two beats: that beat is skipped and counted; your keyframe is unchanged.
- [ ] Generate twice: "No keyframes were added", no dialog, no undo step.
- [ ] Locked layer selected: skipped with "is locked", no error dialog from After Effects.
- [ ] Audio-only layer, camera and light selected: skipped or animated sensibly (cameras/lights have no Scale/Opacity), no error dialog.
- [ ] Layer trimmed (in point 2 s, out point 5 s): keys only between 2 and 5 s.
- [ ] Property with an expression (`wiggle(2,10)`): warning shown.
- [ ] Intensity 0: red message. Intensity 100: Scale peaks at +30% on the loudest beats.
- [ ] Performance: 4-minute track, 5 layers, all three properties: record the time. Also with one layer that already has keyframes (slower path).
- [ ] Comp with Start Timecode 01:00:00:00 and a comp at 23.976 / 29.97 fps: peaks on the beat frames.

### Workflow additions (0.6.0)

- [ ] **Convert Audio** with the song layer selected: After Effects' own command runs, the new Audio Amplitude layer is chosen and read. One undo step removes the layer.
- [ ] **Convert Audio** with no layer selected: record what After Effects does (converts all audio, or nothing). If it does nothing, the panel must say so.
- [ ] Convert twice: the second, newer layer is chosen (check its index in the dropdown).
- [ ] Click Convert Audio right after clicking in the panel (the Timeline isn't focused): does the command still run? Record it.
- [ ] Long song (3-4 min): the panel shows "Running Convert Audio..." and waits until the command finishes.
- [ ] Localized AE: the panel explains the menu path instead of failing silently.
- [ ] Detect Beats without Read Amplitude: reads, then detects.
- [ ] Pulse on: Every 2nd beat gives half the pulses; Strongest half pulses only on the louder hits.
- [ ] **Adapt to loudness changes:** on a song with a quiet intro or breakdown and a loud chorus, compare on vs off. On should find the quiet section's beats without adding beats in silence or on background sounds. Record cases where off is better.
- [ ] Graph Editor: each pulse rises in one frame and eases into the release key (curve flattens at the release). No "settle linearly" warning on 2D layers, 3D layers, shape and text layers.

### Stage 6: packaging and tools

- [ ] `npm run package`, unzip `dist/BeatSync-<version>.zip` on Windows and on macOS, copy its `ScriptUI Panels` contents as `INSTALL.txt` says: **Window > BeatSync.jsx** opens the panel.
- [ ] The zip extracts without warnings, and file names are intact on both systems.
- [ ] Open a project, read and detect, then **File > Open Project** another one (or **New Project**) and click Create Markers: the panel refreshes or reports that the amplitude layer is gone. It never writes into the new project with old beats.
- [ ] `tools/export_amplitude.jsx` with *Allow Scripts to Write Files* off: clear message. With it on: the JSON file opens in a text editor and `node tools/detect_file.js` reads it.
- [ ] Export 3-4 contrasting real tracks, check their beats by ear, and add them to `tests/fixtures/` (see its README).

### Results

| Date | Tester | AE version | OS | Stage | Result | Notes |
|------|--------|-----------|----|-------|--------|-------|
| | | | | | | |

## Known assumptions to confirm in After Effects

These are based on Adobe's scripting documentation and common practice, but
haven't been observed in the application yet:

1. `Property.keyTime()` returns composition time (0-based, ignoring Start
   Timecode) and already includes the layer's time offset.
2. Convert Audio to Keyframes creates the sliders in the order Left, Right,
   Both, in every language.
3. Setting `DropDownList.selection` from code fires `onChange` (the panel
   guards against this either way).
4. `$.evalFile` evaluates modules in the global scope (modules also use
   `$.global` explicitly, so they don't depend on it).
5. `Layer.id` exists only in recent AE versions. Older versions fall back to
   index + name matching.
6. `CompItem.markerProperty` exists from AE 14.0 (CC 2017). Its
   `setValueAtTime()` replaces a marker at the same time, and `removeKey()`
   removes one marker.
7. Marker parameters set with `MarkerValue.setParameters()` are kept on
   composition markers and saved with the project. The comment pattern is a
   fallback if not.
8. `Property.valueAtTime(t, true)` returns the keyframed value without the
   expression, and the static value when there are no keyframes.
9. `Property.setValuesAtTimes()` adds keys in one call. With separated
   dimensions, writing to Position fails and `ADBE Position_1` is Y.
10. `setSpatialTangentsAtKey(i, [0,0(,0)], [0,0(,0)])` makes the motion path
    straight. The array length matches the value's (2D layers may report
    three values).
11. `confirm(message, noAsDefault, title)` works from a docked panel.
12. `Layer.hasVideo` is false for audio-only layers. Cameras and lights may
    not have it, and they have no Scale or Opacity.
13. `app.findMenuCommandId("Convert Audio to Keyframes")` finds the command
    in English AE. `app.executeCommand()` runs it synchronously on the
    active comp, even when the click came from the panel.
14. Without `Layer.id`, the command's new layer is placed above existing
    layers of the same name (BeatSync picks the topmost).
15. `setTemporalEaseAtKey` takes one `KeyframeEase` per temporal dimension:
    1 for Opacity and spatial Position, 2 or 3 for Scale (BeatSync tries
    the documented count first, then the others).
