# OSRS Pet Viewer

Every Old School RuneScape pet, with all of its skins, as an animated 3D model in the browser: turn it, zoom in, step
through its animations frame by frame and copy the address to share what is on screen.

## Run it locally

The site in `docs/` is static and has no dependencies, but a browser only loads it from a web server:

```sh
python3 -m http.server --directory docs
```

Then open <http://localhost:8000>. It needs a browser with WebGL and `DecompressionStream`: Chrome 108, Firefox 113,
Safari 16.4 or newer.

## Update it after a game update

The models come from the game cache that [RuneLite](https://runelite.net) keeps on disk, which the build only reads. It
needs Python 3.12 or newer and nothing else. Start RuneLite once so that it downloads the update, and then run:

```sh
python3 tools/build.py
python3 -m unittest discover tools
```

This replaces `docs/data`. A few lists at the top of `tools/build.py` hold what the game data does not say, such as which
names belong to one pet. The build or a test fails when a list needs a new entry.

## How it works

| File | Purpose |
| --- | --- |
| `tools/cache.py` | Reads the game cache and its models, animations and NPCs |
| `tools/animation.py` | Poses a model for each frame of an animation |
| `tools/bake.py` | Colours the models and writes the compact files in `docs/data` |
| `tools/build.py` | Finds the pets and groups their skins |
| `docs/data.js` | Downloads and unpacks the data, only when it is needed |
| `docs/model.js` | Turns the data into meshes and frames |
| `docs/renderer.js` | Draws them with WebGL, in the game's own drawing order |
| `docs/camera.js` | Mouse, touch and keyboard control |
| `docs/viewer.js` | The page itself |

## Credits

Created using intellectual property belonging to Jagex Limited under the terms of Jagex's Fan Content Policy. This content
is not endorsed by or affiliated with Jagex.

The licence in `LICENSE` covers the code. The models, animations and textures in `docs/data` belong to Jagex.
