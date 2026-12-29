# Default artwork

The default cover is the [app icon](#app-icon). The app embeds it as
`internal/server/web/artwork/default-cover.jpg` and serves it, token-scoped, when a feed has no
custom artwork. Podcast apps cache covers by address, so when the picture changes, raise the version
in `defaultArtworkName` in `internal/server/server.go`.

These are earlier covers, generated locally with MOSS-Image SFT through the `imgen` API:

- `liquid-glass-midnight.jpg` — dark glass waveform
- `liquid-glass-cream.jpg` — warm cream glass waveform
- `liquid-glass-sage.jpg` — sage glass sound rings
- `liquid-glass-mic.jpg` — cream glass microphone

All are 1400 × 1400 JPEGs, sized for podcast artwork.

## Blender version

`blender/` holds a rebuild of the midnight cover as a 3D scene, for Blender 5.3 and Baku (`ba`).
The tile is a close match, not a pixel copy; the aurora behind it is new. The app does not use it
yet. The rim is real refracting glass, tinted with colour stops sampled from the original cover; the
panel's light is sampled too.

The waveform is a real recording: Neil Armstrong saying "giant leap for mankind". Each bar's
height is the measured loudness of one slice of the clip, after filtering out mains hum. To use
other audio, add a mono PCM WAV and change `CLIP` in `scene.js`. `WAVE` sets the bar layout.

- `scene.js` — the source: builds the whole scene from nothing
- `recording.js` — reads the WAV and measures its loudness
- `liquid-glass-midnight.js` — runs `scene.js` for the still cover
- `liquid-glass-midnight-animation.js` — sets the pieces in motion and renders the animation frames
- `render-animation.sh` — renders the animation and adds the sound
- `apollo-11-one-small-step.wav` — the recording the waveform is measured from. NASA, public domain,
  via [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Neil_Armstrong_small_step.wav)
- `liquid-glass-midnight.blend` — the scene that script produces, to open in Blender. Git ignores it;
  the steps below rebuild it
- `liquid-glass-midnight.png` — the Cycles render

`nix develop .#artwork` provides `ba` and FFmpeg, plus ROCm on machines with an AMD GPU. Edit
`scene.js`, then rebuild the scene and render from `assets/artwork/blender`:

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

### Animation

`./render-animation.sh liquid-glass-midnight` writes `liquid-glass-midnight.mp4`. The tile drops in, the
bars slot into it and the red orb slams home just as Armstrong starts to speak. The knock runs
through the glass, and from then on the waveform follows the recording live and the orb beats with
his voice. As "one giant leap for mankind" ends, the bars are the cover's own, so the animation
comes to rest on the logo. The aurora drifts throughout and reaches the cover's sky on the last
frame.

Every landing is a damped spring; `struck` and `released` in the animation script are the two
building blocks. Before he speaks the bars move to the radio static, turned up.

It takes about 30 minutes on an RX 9070 XT. A small draft,
`./render-animation.sh liquid-glass-midnight 400 24`, still takes several minutes, mostly scene
setup per frame. The pause between the two phrases is shortened.
If you change `TAPE_START`, `RESUME` or `CUT`, change the cuts in `render-animation.sh` to match.

## App icon

`blender/app-icon.png` is the app icon: five black acrylic bars and an orange dot on warm paper, in
the site's colours. It is square and full-bleed, as phones round the corners themselves. The bars
are the same "giant leap for mankind", in five slices, with their differences drawn out.

- `app-icon-scene.js` — the source. `plate: true` adds the glass plate and steps the camera back,
  which is the last frame of the video
- `app-icon.js` — runs it for the still
- `app-icon-animation.js` — the video: `./render-animation.sh app-icon` writes `app-icon.mp4`

```sh
ba --session icon session.reset
ba --session icon script app-icon.js --root "$PWD"
ba --session icon render.frame --path "$PWD/app-icon.png" --device GPU
ba --session icon session.reset
ba --session icon script app-icon.js --root "$PWD" --params '{"view":2.4}'
ba --session icon render.frame --path "$PWD/app-icon-maskable.png" --device GPU
ba --session icon session.shutdown
```

`app-icon-maskable.png` stands further back, so Android can crop it to any shape without touching
the bars.

`./export-icons.sh` turns both renders into the sizes the site serves and the default cover, and makes `favicon.ico` from
`internal/server/web/favicon.svg`. That SVG is a flat drawing of the same icon with its bars on whole
pixels, as the render blurs at 16 px.
