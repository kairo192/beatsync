# Installing BeatSync

> BeatSync 0.1.0 is a development preview. It has not yet been verified in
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

Create this layout inside `ScriptUI Panels`:

```
ScriptUI Panels/
  BeatSync.jsx            <- from the repository root
  BeatSync/
    src/                  <- the repository's src folder, unchanged
      main.jsx
      utils.jsx
      audio_reader.jsx
      ui.jsx
```

Shortcut: copy the whole repository folder into `ScriptUI Panels`, name it
`BeatSync`, then copy `BeatSync/BeatSync.jsx` up one level.

Note: **File > Scripts > Install ScriptUI Panel...** only copies one file,
the launcher. If you use it, you still have to copy the `BeatSync/src`
folder by hand. Otherwise BeatSync reports that it can't find its program
files.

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
Saved panel settings live in After Effects' preferences under the section
`BeatSync` and are harmless if left behind.

## Troubleshooting

| Message | Cause / fix |
|---------|-------------|
| "BeatSync could not find its program files" | `BeatSync/src/main.jsx` is not next to `BeatSync.jsx`. Check the layout above. |
| "Missing module ... in ..." | A file in `src/` is missing. Copy the whole `src` folder again. |
| "BeatSync cannot start: ... must be run from Adobe After Effects" | The script was opened in another Adobe application or in the ExtendScript Toolkit. Run it from After Effects. |
| BeatSync is not in the Window menu | The launcher is not directly inside `ScriptUI Panels` (subfolders are not scanned), or After Effects was not restarted. |
