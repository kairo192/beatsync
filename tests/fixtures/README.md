# Real-music fixtures

Every `*.json` file here with a non-empty `expectedBeats` list becomes an
automated regression test (`tests/tools_tests.js`): BeatSync's detector must
find those beats within one frame, with an F1 score of at least `minF1`
(default 0.9).

To add one:

1. In After Effects, run Convert Audio to Keyframes on a short music clip
   (10-30 s is enough), select the Audio Amplitude layer and run
   `tools/export_amplitude.jsx` (File > Scripts > Run Script File).
2. Find good settings: `node tools/detect_file.js clip.json --list`.
3. Check the beat times **by ear** in After Effects. Put the correct times in
   `expectedBeats`. Don't just copy the detector's output; that would test
   nothing.
4. Optionally add `"settings": { "sensitivity": 60, ... }` (detector options)
   and `"minF1": 0.85`. Then save the file here.

Only use audio you have the rights to share. The file holds loudness values
only, not audio, but it still comes from the recording.
