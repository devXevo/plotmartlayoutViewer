# PlotMart Layout Viewer

Interactive plot inventory map for residential layouts. Upload a seller's CAD layout (DXF), and the complete site — plots, roads, boundary, blocks and amenities — renders on an interactive 2D map where sellers can click any plot to view details and change its status (Available / Booked / Sold / Upcoming / Blocked) with an audit history. Layouts and statuses persist in the browser via IndexedDB; no backend required.

## Tech stack

| Layer | Technology |
| --- | --- |
| UI | React 19 + TypeScript 5.7 (strict), single main component (`src/PlotInventory.tsx`) |
| Build/dev server | Vite 6 (`@vitejs/plugin-react`) |
| DXF parsing | `dxf-parser` 1.1.2 (browser-side, tolerant recover-style parsing) |
| 3D plot extrusion | Three.js 0.187 (`three` + `@types/three`), lazy-loaded chunk |
| Icons | Lucide (`lucide-react`), one `Icon` wrapper, stroke width 1.8 |
| Typography | Inter 400–700 via `@fontsource/inter` |
| Design system | Ink taste theme (`src/theme.css` tokens, graphite/paper chrome, mono accent) + Emil Kowalski motion principles |
| Persistence | IndexedDB (`plot-inventory-db`) — plots, layout features, status history |
| DXF validation tooling (dev only) | Python 3.12 + `ezdxf` 1.4.5 with the dxf-civil skill workflow (layer summary/audit cross-check) |

## Features

- **Interactive SVG map** — wheel / drag / pinch zoom and pan, reset view, zoom controls with percentage, compass, hover tooltip, animated focus-to-plot
- **Plot search** — type a plot number, substring suggestions, Enter/click flies to the plot
- **Status filter chips** — filter by Available / Booked / Sold / Upcoming / Blocked with live counts (doubles as legend)
- **Details drawer** — plot info (number, block, area, facing, rate, price), status change with remarks, and full status history
- **Status workflow rules** — enforced transitions (below) with optimistic concurrency (`rowVersion`, 409 refresh on conflict)
- **Complete CAD layout rendering** — not just plots: site boundary, roads at true widths, blocks, and amenities (park, clubhouse, plaza, commercial, community…) with labels from the DXF text
- **Big readable plot labels** — zoom-compensated constant screen size with halo stroke
- **DXF amenities panel** — lists only amenities present in the uploaded DXF; clicking one zooms to it and pulses its outline
- **21-item amenities master list** with Lucide icons, used to badge matching map features
- **3D extrusion on click** — clicking a plot raises a Three.js prism in its status colour, projected (oblique shear) to sit exactly on the 2D polygon and track pan/zoom/resize; rises in 350ms, respects `prefers-reduced-motion`
- **Emil-style motion/details** — origin-aware popover entry, drawer slide-in without layout jump (overlay), press feedback (`scale(.97)`), staggered history rows, hover gated to fine pointers

## DXF upload — how it works

Drop a `.dxf` (the picker also accepts `.dwg` and explains the DXFOUT export step, since browsers cannot parse DWG). Parsing is fully client-side:

1. Recover-tolerant parse (BOM/null stripping, sanitized retry), `$INSUNITS` + layer summary logged to console
2. INSERT/block references exploded with composed transforms (scale/rotate/translate, nested)
3. Frozen/off layers skipped; CIRCLEs become profiles, ARCs become chained segments; exact duplicate profiles deduped; zero-length segments dropped
4. Plots = closed polylines on a `PLOTS` layer (whole-word layer matching). If plots are drawn as individual LINEs instead, faces are reconstructed from the segment network (splitting at T-junctions/crossings)
5. Every other closed outline is classified by layer words into boundary / roads / blocks / amenities (unknown layers default to amenity — nothing needs to be registered in code); POINTs become dots, open lines become strokes (tree symbols, centrelines)
6. Plot numbers from the nearest TEXT/MTEXT label per plot (greedy unique assignment); coordinates normalized to 0–1 with CAD y-up flipped
7. Everything is stored in IndexedDB. On re-upload of a revised file, statuses/history are preserved by matching plot number first, then centroid position

Seller drawing conventions (any of these work):

| Layer | Contents |
| --- | --- |
| `PLOTS` | Each plot as a closed polyline (or closed rectangle of lines) |
| `PLOT_LABEL` | Plot number text inside each plot |
| `SITE_BOUNDARY` / `BOUNDARY` | Complete property outline |
| `ROAD` | Road rectangles at true width |
| `PARK`, `CLUBHOUSE`, `PLAZA`, … | Amenity areas (any name works — rendered with nearest label) |
| `DIMENSIONS`, `TITLE`, annotation layers | Ignored as geometry |

For DWG files: in AutoCAD run `DXFOUT` (Save As → DXF ASCII), then upload the `.dxf`.

## Status workflow

| From | Can go to |
| --- | --- |
| Available (FREE) | Booked, Blocked |
| Booked | Sold, Available, Blocked |
| Upcoming | Available, Blocked |
| Blocked | Available |
| Sold | — (final) |

## Persistence (IndexedDB)

Database `plot-inventory-db`, stores:

- `plots` — one record per plot: geometry, number, block, status, `rowVersion`, full status history
- `meta` — dataset record: file name + parsed layout features (boundary/roads/amenities/blocks/strokes/dots)

Falls back to in-memory storage if IndexedDB is unavailable. Clearing site data in the browser removes the stored layout — in a multi-user deployment, swap the mock API functions (`getPlots`, `updateStatus`, `getHistory`, `importDxf`) for REST calls and a backend database; the UI does not change.

## Running locally

Prerequisite: Node.js 18+.

```bash
npm install
npm run dev      # dev server (default http://localhost:5173)
npm run build    # type-check (tsc -b) + production build into dist/
npm run preview  # preview the production build
```

Try it with a bundled sample: `sample-layout.dxf` (64 plots), `sample_plot_layout.dxf` (LINE-drawn plots), `complex_residential_township_96_plots.dxf` (full township with roads/amenities/blocks), or generate your own sample:

```bash
node scripts/generate-sample-dxf.mjs   # writes sample-layout.dxf
```

## Project structure

```
├── index.html                  # Vite entry
├── package.json
├── vite.config.ts / tsconfig.json
├── scripts/
│   └── generate-sample-dxf.mjs # generates sample-layout.dxf (boundary/roads/plots/labels)
├── sample*.dxf / *_plot_layout.dxf
│                               # bundled sample layouts for testing uploads
└── src/
    ├── main.tsx                # Inter + Ink theme.css + app mount
    ├── App.tsx                 # renders <PlotInventory />
    ├── theme.css               # Ink design tokens + ui-sdk data-slot component styles
    └── PlotInventory.tsx       # everything: types/rules, seed data, DXF parser,
                                # IndexedDB layer, SVG map, drawer, amenities, Three.js extrusion
```

## Design notes

- **Ink theme** — chrome only (header, search popover, zoom controls, drawer, tooltip) is one graphite/paper “ink” body; map content keeps its own colours. Colour lives in icons and plot fills, never surfaces. Mono accent for primary actions and selected states.
- **Three.js alignment** — an orthographic camera with an oblique shear in its projection matrix maps the ground plane 1:1 to SVG coordinates while height leans up-left, so the extrusion tracks the 2D map pixel-perfectly at any zoom/pan. Three.js is code-split and loads on first plot click only.

## Limitations / roadmap

- No backend sync yet — data is per-browser (IndexedDB). Multi-seller sharing needs the Phase-2 backend described above.
- DWG is not parsed in-browser (proprietary); DXFOUT export is the path today.
- HATCH entities are not rendered; strongly concave plots from LINE reconstruction are approximated.
- Printed plot numbers in images are not OCR-read (image upload was removed by request; DXF is the supported path).

## License

Private project.
