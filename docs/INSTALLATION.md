# Installing BeatSync

> BeatSync 0.5.0 is a development preview. It has not yet been verified in
> any After Effects version. Please report what you find (see
> [TESTING.md](TESTING.md)).

BeatSync has two parts:

- `BeatSync.jsx`: a small launcher. This is the file After Effects lists
  in its **Window** menu.
- `src/`: the program modules. The launcher looks for them in a folder
  named `BeatSync/src` next to itself.

## 1. Find the ScriptUI Panels folder

| OS | Folder |
|----|--------|
| Windows | `C:\Program Files\Adobe\Adobe After Effects <version>\Support Files\Scripts\ScriptUI Panels\` |
| macOS | `/Applications/Adobe After Effects <version>/Scripts/ScriptUI Panels/` |

Writing there usually needs administrator rights.

## 2. Copy the files

**From a release zip** (`BeatSync-<version>.zip`): unzip it and copy
everything inside its `ScriptUI Panels` folder (`BeatSync.jsx` and the
`BeatSync` folder) into the folder from step 1. Then continue with step 3.

**From the repository:**

Create this layout inside `ScriptUI Panels`:

```
ScriptUI Panels/
  BeatSync.jsx            <- from the repository root
  BeatSync/
    src/                  <- the repository's src folder, unchanged
      main.jsx
      utils.jsx
      audio_reader.jsx
      beat_detector.jsx
      marker_manager.jsx
      animation_engine.jsx
      ui.jsx
```

Shortcut: copy the whole repository folder into `ScriptUI Panels`, name it
`BeatSync`, then copy `BeatSync/BeatSync.jsx` up one level.

Note: **File > Scripts > Install ScriptUI Panel...** copies only the
launcher, and recent After Effects versions may put it in a per-user
scripts folder instead of the application folder from step 1. Prefer the
manual layout above. If you used the menu command, open **Window >
BeatSync.jsx**: the "could not find its program files" alert shows the full
path of the installed launcher. Create a `BeatSync` folder next to that file
and copy `src/` into it.

## 3. Open the panel

1. Restart After Effects.
2. Choose **Window > BeatSync.jsx**.
3. Dock the panel wherever you like. After Effects remembers the position.

The preference *Allow Scripts to Write Files and Access Network* is **not**
required by the current version.

## Running without installing (development)

Choose **File > Scripts > Run Script File...** and select `BeatSync.jsx` in
the repository. BeatSync finds `src/` next to it and opens as a floating
window instead of a docked panel.

## Uninstalling

Delete `BeatSync.jsx` and the `BeatSync` folder from `ScriptUI Panels`.
If you installed with **Install ScriptUI Panel...**, also delete the
launcher and the `BeatSync` folder from the folder that command used (the
one where you placed `BeatSync/src` during installation). Otherwise the
panel stays in the Window menu.
Saved panel settings live in After Effects' preferences under the section
`BeatSync` and are harmless if left behind.

## Troubleshooting

| Message | Cause / fix |
|---------|-------------|
| "BeatSync could not find its program files" | `BeatSync/src/main.jsx` is not next to `BeatSync.jsx`. Check the layout above. |
| "Missing module ... in ..." | A file in `src/` is missing. Copy the whole `src` folder again. |
| "BeatSync cannot start: ... must be run from Adobe After Effects" | The script was opened in another Adobe application or in the ExtendScript Toolkit. Run it from After Effects. |
| BeatSync is not in the Window menu | The launcher is not directly inside `ScriptUI Panels` (subfolders are not scanned), or After Effects was not restarted. |
