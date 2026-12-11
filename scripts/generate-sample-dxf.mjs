// Generates sample-layout.dxf: boundary + roads + closed plot polylines with TEXT labels.
// Run: node scripts/generate-sample-dxf.mjs
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const lines = [];
const e = (code, value) => lines.push(String(code), String(value));
const f = (n) => n.toFixed(2);

const LAYERS = [
  ["BOUNDARY", 3], ["ROAD", 8], ["PLOTS", 9], ["PLOT_LABEL", 7], ["LAKE", 5],
];

lines.push(0, "SECTION", 2, "HEADER", 9, "$ACADVER", 1, "AC1015", 9, "$INSUNITS", 70, 6, 0, "ENDSEC");

e(0, "SECTION"); e(2, "TABLES");
e(0, "TABLE"); e(2, "LAYER"); e(70, LAYERS.length);
for (const [name, color] of LAYERS) {
  e(0, "LAYER"); e(2, name); e(70, 0); e(62, color); e(6, "Continuous");
}
e(0, "ENDTAB"); e(0, "ENDSEC");

e(0, "SECTION"); e(2, "BLOCKS"); e(0, "ENDSEC");
e(0, "SECTION"); e(2, "ENTITIES");

function polyline(layer, pts, closed) {
  e(0, "LWPOLYLINE"); e(8, layer); e(70, closed ? 1 : 0); e(90, pts.length);
  for (const [x, y] of pts) { e(10, f(x)); e(20, f(y)); }
}
function plot(x, y, w, h, label) {
  polyline("PLOTS", [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true);
  e(0, "TEXT"); e(8, "PLOT_LABEL");
  e(10, f(x + w / 2)); e(20, f(y + h / 2)); e(30, 0); e(40, 7);
  e(1, label); e(72, 1); e(73, 2); e(11, f(x + w / 2)); e(21, f(y + h / 2)); e(31, 0);
}

// Site boundary (with a cut corner, like a real layout)
polyline("BOUNDARY", [[0, 0], [520, 0], [520, 300], [430, 380], [0, 380]], true);
// Roads: main horizontal + vertical cross streets (closed thin rectangles, layer ROAD -> excluded from plots)
polyline("ROAD", [[0, 180], [520, 180], [520, 196], [0, 196]], true);
polyline("ROAD", [[252, 0], [268, 0], [268, 380], [252, 380]], true);
// Lake in the bottom-right corner area (layer LAKE -> excluded from plots)
polyline("LAKE", [[470, 20], [505, 20], [505, 60], [470, 60]], true);

const W = 48, H = 30, GX = 4, GY = 4;
const zones = [
  { prefix: "A", x0: 16, x1: 244, y0: 206, y1: 374 },  // top-left
  { prefix: "B", x0: 278, x1: 512, y0: 206, y1: 374 }, // top-right
  { prefix: "C", x0: 16, x1: 244, y0: 12, y1: 170 },   // bottom-left
  { prefix: "D", x0: 278, x1: 406, y0: 12, y1: 170 },  // bottom-right (shorter: lake corner)
];
let count = 0;
for (const z of zones) {
  let n = 0;
  // top row -> bottom row within the zone (DXF y grows upwards)
  for (let y = z.y1 - H; y >= z.y0; y -= H + GY) {
    for (let x = z.x0; x + W <= z.x1; x += W + GX) {
      n += 1; count += 1;
      plot(x, y, W, H, `${z.prefix}${100 + n}`);
    }
  }
}

e(0, "ENDSEC"); e(0, "EOF");

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "sample-layout.dxf");
writeFileSync(out, lines.join("\r\n") + "\r\n");
console.log(`Wrote ${out} — ${count} plots in zones A-D`);
