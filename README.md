# Impasto

Thick oil paint for the web. Squeeze paint from a tube, then smear it with a palette knife. The paint has real thickness, so ridges and dollops catch the light.

![Paint squeezed from a tube and spread with a palette knife](docs/demo.gif)

**[Try the demo →](https://tomkilleen.github.io/Impasto/)**

- No dependencies. One small JavaScript file and a `<canvas>`.
- Works with mouse, pen and touch.
- Paint is conserved: the knife moves paint around but never makes or loses any.
- Every part of the feel is a setting, and there are seven presets, from Buttery to Icing.
- Bring your own UI, or none. The demo's toolbar is separate from the engine.

## Quick start

### As a module

```html
<canvas id="paint" style="width:100%;height:400px"></canvas>
<script type="module">
  import { createImpasto } from './src/impasto.js';

  const paint = createImpasto(document.getElementById('paint'), { color: '#c3261b' });
  paint.setTool('knife');
</script>
```

### As a plain script

```html
<script src="dist/impasto.global.js"></script>
<script>
  const paint = Impasto.createImpasto(document.querySelector('canvas'));
</script>
```

The plain-script build also works when you open the page straight from your file system. See [`examples/minimal.html`](examples/minimal.html).

## How it works

- **Tube.** Press and hold to squeeze. The longer you hold, the bigger the dollop, until that squeeze's tube runs out; lift for a fresh one. On touch, paint lands just above your finger so you can see it.
- **Knife.** Drag to scoop up paint and lay it down further along. The blade turns with your stroke and tapers off when you lift.
- **Undo.** Call `undo()`, or tap with two fingers.

## API

### `createImpasto(canvas, options)`

| Option | Default | |
| --- | --- | --- |
| `config` | `{}` | Settings to override (see [Settings](#settings)) |
| `tool` | `'tube'` | `'tube'` or `'knife'` |
| `color` | Cadmium yellow | Tube colour as hex |
| `size` | `1` | Tube size multiplier |
| `cursor` | `true` | Show the small bar that empties as you squeeze |
| `twoFingerUndo` | `true` | Two-finger tap undoes the last stroke |
| `maxPixels` | `280000` | Cap on simulation cells. Higher is sharper and slower |
| `undoLimit` | `10` | Strokes kept for undo |

Returns an instance:

| Member | |
| --- | --- |
| `set(partial)` | Change any settings |
| `usePreset(name \| object)` | Apply a preset on top of the defaults |
| `setTool(t)`, `setColor(hex)`, `setSize(n)` | Choose the tool, colour and size |
| `undo()`, `clear()` | Undo the last stroke, or clear the canvas (also undoable) |
| `toBlob(type?, scale?)` | Resolves to an image `Blob` of the painting |
| `on(event, fn)` | `'strokestart'`, `'strokeend'` (`{tool, moved}`), `'change'`, `'config'`. Returns an unsubscribe function |
| `config`, `tool`, `color`, `size`, `canUndo` | Read the current state |
| `destroy()` | Stop and clean up |

Also exported: `DEFAULTS`, `PRESETS` and `PALETTE` (nine classic oil colours).

## Settings

| Key | Default | What it does |
| --- | --- | --- |
| **Tube** | | |
| `nozzle` | 16 | Nozzle radius in CSS px |
| `flow` | 10 | How fast paint comes out |
| `squeeze` | 2.5 | Seconds of paint per squeeze |
| `slump` | 1 | How steep a pile can stand (lower is runnier) |
| `nozzleMode` | `'above'` | On touch: `'above'`, `'trail'` or `'under'` the finger |
| `offset` | 36 | Distance in CSS px for `'above'` and `'trail'` |
| **Knife** | | |
| `blade` | 76 | Blade width in CSS px |
| `pickup` | 0.7 | How much paint the blade scoops up |
| `release` | 0.012 | How fast it lays paint down (lower drags further) |
| `film` | 0.2 | Thickness left under the blade |
| `taper` | 1 | Length of the lift-off taper |
| `streaks` | 0.16 | Unevenness along the blade |
| `steer` | 10 | How far you move before the blade turns (steadies touch) |
| **Light and canvas** | | |
| `relief` | 1.5 | How strongly thickness shows |
| `lightAngle` | 231 | Light direction in degrees |
| `lightHeight` | 37 | Light elevation in degrees |
| `wrap` | 0.7 | How soft the shadow side is |
| `rounding` | 0.45 | Softens very steep slopes |
| `gloss` | 0.5 | Highlight strength |
| `shine` | 48 | Highlight tightness |
| `weave` | 1 | Canvas texture strength |
| `canvas` | `'#f8f6f2'` | Ground colour |

### Presets

`Classic`, `Heavy body`, `Buttery`, `Wet enamel`, `Chalky gouache`, `Raking light` and `Icing`.

```js
paint.usePreset('Buttery');
```

A preset is just an object of settings, so you can make your own:

```js
paint.usePreset({ slump: 0.5, gloss: 1.2, canvas: '#1d1c1a' });
```

## Running the demo locally

Modules need a web server, so from the project folder run:

```sh
npx serve .
```

Then open the address it prints. After changing `src/impasto.js`, run `npm run build` to update `dist/`.

## Known limits

- It runs on the CPU. That's fine on phones and laptops, but very large canvases can lag. A WebGL version would be a welcome contribution.
- The painting is simulated at a capped resolution (see `maxPixels`), and `toBlob()` scales it up.
- Two-finger undo and the `'trail'` and `'under'` nozzle modes haven't been tested much on real devices yet.

## Contributing

Issues and pull requests are welcome. The engine is one file, [`src/impasto.js`](src/impasto.js), with comments on how each part works.

## Credits

The paint model is inspired by *IMPaSTo: A Realistic, Interactive Model for Paint* (Baxter, Wendt and Lin, NPAR 2004), which also keeps paint volume constant as it is spread.

## Licence

[MIT](LICENSE) © 2026 Tom Killeen
