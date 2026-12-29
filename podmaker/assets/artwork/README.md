# Default artwork

Generated locally with MOSS-Image SFT through the `imgen` API.

The app embeds `liquid-glass-midnight.jpg` as `internal/server/web/artwork/default-cover.jpg`
and serves it, token-scoped, when a feed has no custom artwork and no episode cover yet.

The other files are alternatives from the same batch:

- `liquid-glass-midnight.jpg` — dark glass waveform (current default)
- `liquid-glass-cream.jpg` — warm cream glass waveform
- `liquid-glass-sage.jpg` — sage glass sound rings
- `liquid-glass-mic.jpg` — cream glass microphone

All are 1400 × 1400 JPEGs, sized for podcast artwork.

## Blender version

`blender/` holds a rebuild of the midnight cover as a 3D scene, for Blender 5.3 and Baku (`ba`).
It is a close match, not a pixel copy, and the app does not use it yet. The rim is real refracting
glass, tinted with colour stops sampled from the original cover; the panel's light is sampled too.

The waveform is a real recording: Neil Armstrong saying "That's one small step for man". Each bar's
height is the measured loudness of one slice of the clip, after filtering out mains hum. To use
other audio, add a mono PCM WAV and change `CLIP` in the script. `WAVE` sets the bar layout.

- `liquid-glass-midnight.js` — the source: builds the whole scene from nothing
- `apollo-11-one-small-step.wav` — the recording the waveform is measured from. NASA, public domain,
  via [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Neil_Armstrong_small_step.wav)
- `liquid-glass-midnight.blend` — the scene that script produces, to open in Blender. Git ignores it;
  the steps below rebuild it
- `liquid-glass-midnight.png` — the Cycles render

`nix develop .#artwork` provides `ba`, plus ROCm on machines with an AMD GPU. Edit the script, then
rebuild the scene and render from `assets/artwork/blender`:

```sh
rm -f liquid-glass-midnight.blend
ba --session cover session.reset
ba --session cover script liquid-glass-midnight.js --root "$PWD"
ba --session cover session.save --path "$PWD/liquid-glass-midnight.blend" --compress true
ba --session cover render.frame --path "$PWD/liquid-glass-midnight.png" --device GPU
ba --session cover session.shutdown
```

Use `--device CPU` without a supported GPU. For faster drafts pass `--params '{"samples":32}'` to
the script. `"engine":"BLENDER_EEVEE"` also works, but looks different: it does not bend
light through the rim the same way.
