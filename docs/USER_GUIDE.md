# BeatSync User Guide

> Version 0.3.0 (development preview). This guide covers what works today:
> choosing and reading amplitude data, detecting beats and creating beat
> markers. Animation is **not implemented yet**. Its controls are visible
> but disabled.

## How BeatSync works

BeatSync does not open or decode audio files. After Effects can already
measure the loudness of a soundtrack frame by frame with **Convert Audio to
Keyframes**. BeatSync reads that data and finds the beats in it.

```
audio layer --(Convert Audio to Keyframes)--> "Audio Amplitude" layer
            --(BeatSync: Read Amplitude)-----> amplitude values per frame
            --(BeatSync: Detect Beats)-------> beat times
            --(BeatSync: Create Markers)------> composition markers
            --> pulse animation                                  [stage 5]
```

## 1. Create amplitude keyframes

1. Open your composition and add the music (or a video with sound).
2. Select the audio layer in the Timeline.
3. Choose **Animation > Keyframe Assistant > Convert Audio to Keyframes**.
4. After Effects adds a null layer named **Audio Amplitude** with three
   Slider Control effects: *Left Channel*, *Right Channel* and *Both
   Channels*. Each has one keyframe per frame.

If the keyframes don't cover the whole song, check the composition's work
area and the audio layer's in and out points, then run the command again.

The **How to...** button in the panel shows these steps too.

## 2. Choose the amplitude layer

When the panel opens or you click **Refresh**, BeatSync reads the active
composition:

- **Composition** shows its name, size, frame rate, duration and layer count.
- **Audio Amplitude** lists every layer that looks like a Convert Audio to
  Keyframes result.

You can also select the layer in the Timeline and click **Use Selected**.
This also works with a layer that has a single keyframed slider you made
yourself.

If you switch to another composition, BeatSync notices on your next click,
refreshes, and asks you to try again. It never acts on a composition you
can't see in the panel.

### Localized After Effects

In non-English versions of After Effects, the layer and slider names are
translated. BeatSync finds the effects by their internal (language-neutral)
type. When there is no slider called "Both Channels", it uses the third of
the three sliders, which is where After Effects stores the combined
channels, and shows a warning saying so. If BeatSync can't decide, rename
the right slider effect to `Both Channels`.

## 3. Read the amplitude

Click **Read Amplitude**. BeatSync reads every Both Channels keyframe and
shows:

- the number of keyframes and the time range they cover,
- the lowest and highest amplitude values,
- where the loudest moment is.

Reading never modifies your project.

### Messages you may see

| Message | Meaning |
|---------|---------|
| *... has no keyframes* | The slider exists but holds no data. Run Convert Audio to Keyframes. |
| *... contains audio but no amplitude keyframes yet* | You selected the audio layer itself. Convert it first, then use the new Audio Amplitude layer. |
| *All amplitude values are identical* | The audio is silent or muted in this range. There is nothing to detect. |
| *keyframe(s) outside the composition duration were ignored* | The amplitude layer extends beyond the comp. Only data inside the comp is used. |
| *Keyframes are spaced ... ms apart, but this comp's frames are ...* | The amplitude layer was made in a comp with another frame rate. Timing stays correct because it comes from the keyframes. |
| *gap(s) found between amplitude keyframes* | Some keyframes were deleted or moved. No beats can be found inside gaps. |
| *The slider has an expression* | BeatSync reads the keyframes and ignores the expression. |

Hover over the status line to see every warning in full.

## 4. Detect beats

Click **Detect Beats** after reading the amplitude. Detection works on the
data already read and never modifies your project.

Not every keyframe is a beat: each keyframe is just one loudness sample per
frame. BeatSync keeps only peaks that pass all of these tests:

| Control | What it does | Default |
|---------|--------------|---------|
| **Threshold** (%) | Peaks quieter than this share of the track's loudness range are ignored. Raise it to drop quiet passages and background sounds. | 30 |
| **Sensitivity** (%) | How small a sudden rise in loudness may be and still count. The rise must be large compared both to the track's loudness range and to the peak's own loudness, so steady loud music or noise doesn't produce beats. Raise it to catch softer hits (hi-hats, snares). | 50 |
| **Min spacing** (ms) | Two beats are never closer than this. When peaks compete, the louder one is kept. 500 ms = at most 120 beats per minute. | 250 |
| **Smoothing** (frames) | Averages each value with its neighbours before searching, which ignores frame-to-frame jitter. Beat times still come from the real loudest frame. High values merge beats that are close together. | 1 |

Afterwards the panel shows the number of beats, the first and last beat,
and an approximate tempo. The tempo comes from the typical gap between
beats; with syncopated music it can read double or half the real tempo.
Hover over the beat summary to see the list of beat times.

Changing any setting clears the previous result. Click **Detect Beats**
again to apply it. Your settings are remembered between sessions.

### Tips

- **Too many beats:** raise Threshold, lower Sensitivity, or raise Min spacing.
- **Missing beats:** lower Threshold or raise Sensitivity. Check that Min
  spacing isn't longer than the gap between beats.
- **Only the kick drum is wanted:** keep Sensitivity moderate and use a Min
  spacing slightly below the beat interval (e.g. 400 ms at 120 BPM).

## 5. Create beat markers

Click **Create Markers** after detecting beats. BeatSync adds one
composition marker per beat, on the nearest frame. Each marker's comment
reads, for example, `BeatSync beat 3/22 | strength 87%`. Strength is how
loud the beat is compared with the loudest beat.

- **Running it again** replaces the previous BeatSync markers, so you can
  change the detection settings and try again without piling up markers.
- **Your own markers are never removed or replaced.** If a beat falls on a
  frame that already has one of your markers, that beat is skipped and the
  status line says how many were skipped.
- One click is one undo step: **Edit > Undo** removes all the markers
  just created and restores the previous BeatSync markers.

**Clear Generated** removes every BeatSync marker from the composition and
keeps yours. It is one undo step too.

### How BeatSync recognises its markers

Each generated marker carries a hidden marker parameter
(`BeatSync = generated`). A marker whose comment starts with
`BeatSync beat <number>/<number>` also counts, as a fallback. So:

- You can edit the comment of a BeatSync marker. It is still recognised.
- Don't start the comment of your own markers with `BeatSync beat 1/...`,
  or Clear Generated will treat them as BeatSync markers.
- A marker you copy from a BeatSync marker counts as a BeatSync marker.

Composition markers can be created by scripts in After Effects CC 2017 and
later, according to Adobe's documentation. In older versions BeatSync says
so and changes nothing.

## 6. Animation (coming next)

**Scale / Opacity / Position**, **Intensity** and **Generate Animation**
are visible but disabled until stage 5 is implemented and tested.

## About box

The **?** button shows the BeatSync version, your After Effects version and
operating system, and the After Effects versions BeatSync has been verified
with. That list is empty for this preview.
