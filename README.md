# 3D Journey Visualizer

Cinematic 3D travel visualizations from GPS/location JSON — a vehicle (car, motorcycle, bicycle, walker, bus, train, or airplane) travels a real 3D map while a cinematic camera system directs the shot. Export the result as video.

## Run

```bash
npm install
npm run dev      # http://localhost:3000
npm run build && npm start
npm run lint     # type-check
```

## Use

1. Paste journey JSON or upload a file (left panel) — the preview plays straight from your data:
   - Simple format: `{"title":"...","vehicle":"motorcycle","points":[{"lat","lng","timestamp","name"?}]}`
   - **Google Maps Timeline export** (`semanticSegments`) — trips are auto-extracted into a pickable list
   - GeoJSON LineString (with optional `coordTimes`)
2. Tune world (style/terrain/buildings/labels/trail), camera preset, then **Export Video**.

## Stack

- Next.js + TypeScript + Tailwind v4
- MapLibre GL JS — vector map, globe projection, terrain (Mapterhorn DEM), sky/fog, fill-extrusion buildings (OpenFreeMap tiles)
- Three.js — procedural low-poly vehicles rendered inside MapLibre's WebGL context via a custom layer
- Turf-style geo math — Catmull-Rom smoothing, arc-length resampling, bearings, stop compression
- WebCodecs + mp4-muxer — offline deterministic MP4 export (MediaRecorder fallback)

## Architecture notes

- `src/lib/journey/` — parsing, trip extraction, resampling, event detection
- `src/lib/cinematic/` — camera director state machine (intro → follow → finale), presets, smart zoom
- `src/lib/engine/` — imperative playback loop (no React state per frame), route layers, canvas overlay renderer (shared by preview and video export)
- `src/lib/three/` — vehicle models + georeferenced custom layer
- `src/lib/export/` — WebCodecs/MediaRecorder pipeline

All processing is client-side; no API keys or paid services.

## Preview and motion

Under **3D World**, Auto starts at Medium and adjusts preview resolution and detail as frame times change. Low targets 30 Hz and skips terrain, trees, vignette and trail glow. Medium and High target 60 Hz. These are pacing targets, not guaranteed frame rates. Terrain and buildings depend on available map tiles. Cinematic, Light and Dark select warm, daylight and night lighting respectively.

Trees are decorative procedural instances along the route. Vehicle scale is exaggerated for legibility at map zoom. Slope comes from terrain when available. Aircraft lift and vehicle lean are visual estimates, not recorded altitude or sensor data.

The north-up **Minimap** shows the route, traveled section and current heading. It uses the same interpolated position as the vehicle and is included in exports when overlays are enabled. It does not download a second basemap.

Quality export uses the full detail budget and a fixed timeline clock with WebCodecs where supported. Fast creates a 4× time-lapse with fewer frames. Both modes prefer MP4. The WebM recorder fallback depends on device speed. Export restores the preview quality, speed and playhead.

Run the motion regression suite with `node --test tests/motion.cjs` after installing dependencies. It covers 30/60 fps orbit agreement, route and minimap alignment, takeoff/landing and preview quality adaptation.
