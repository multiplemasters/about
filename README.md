# About

Mikael Merritt Design — personal site.

## Interactive locket (`index.html`)

A 3D gold locket on a chain, simulated with real physics (gravity 9.81 m/s², rigid chain links, a bail ring that slides along the chain, a rigid locket body that swings, spins and flips).

- **Tap / click** – knocks it like a fingertip would; it swings away and settles.
- **Press and drag** – grabs the point you touched (a link, or any spot on the locket). Pull it too far and the chain goes taut and refuses; it only stretches ~1–3 % before the finger loses its grip. Let go and it snaps back and swings.
- **Flick** – spin it fast enough and it flips over and settles on the photo or the script side.

### Run it

```bash
npm start            # http://localhost:8080 and a LAN URL for your phone (same wifi)
npm run build        # dist/locket.html: a single self-contained file (three.js + code + your photo)
npm run test:sim     # headless physics checks (stability, pull-resistance)
```

No build step is needed for development — `index.html` loads `src/` as ES modules and `vendor/three/` (three.js r180) through an import map.

### Make it yours — `src/config.js`

| Setting | What it does |
|---|---|
| `photoUrl` | Front photo. Drop your image at `assets/photo.jpg` (portrait works best; it is cropped to fill the oval). A placeholder portrait shows until it exists. |
| `backLines` | Script engraved on the back, one string per line. |
| `backSubline` | Small italic line under the script (`''` to hide). |
| `scriptFont` | Font stack for the engraving. "Great Vibes" is loaded from Google Fonts when online, with cursive system fallbacks. |
| `gold`, `chainGold` | Metal colours. |

`npm run build` embeds `assets/photo.(jpg|png|webp)` into the single file automatically.

### Using it as a landing-page hero

`src/main.js` exports `mountLocket(container, { overlay, onFirstInteract })`. The canvas is transparent and only the shadow is drawn on the "wall", so whatever CSS background the page has shows through. Physics lives in `src/physics.js` (no DOM / three.js dependency); `sim.gravityVec` can be tilted if you want to wire up a phone's accelerometer.

### Files

```
index.html          page + import map
src/main.js         scene, lights, camera fit, pointer/touch interaction
src/physics.js      position-based dynamics: chain, sliding bail ring, rigid locket, finger spring
src/locket.js       locket geometry, photo + engraved-script textures
src/chain.js        instanced chain links
src/config.js       photo, text, colours
vendor/three/       three.js + RoomEnvironment (for metal reflections)
scripts/            dev server, single-file build, physics tests
```
