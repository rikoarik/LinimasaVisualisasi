import type { Map as MlMap, GeoJSONSource } from "maplibre-gl";
import { MercatorCoordinate } from "maplibre-gl";
import type { CompiledJourney, MapStyleId } from "../journey/types";

const SRC_FULL = "jv-route-full";

export interface RouteColors {
  done: string;
  doneGlow: string;
  upcoming: string;
}

function colorsFor(style: MapStyleId): RouteColors {
  switch (style) {
    case "dark":
    case "cinematic":
      return { done: "#ffb547", doneGlow: "#ff9a1f", upcoming: "rgba(255,255,255,0.28)" };
    case "satellite":
      return { done: "#ffe14d", doneGlow: "#ffbe0b", upcoming: "rgba(255,255,255,0.75)" };
    default:
      return { done: "#0ea5e9", doneGlow: "#38bdf8", upcoming: "rgba(30,41,59,0.35)" };
  }
}

export class RouteLayers {
  private lengths = new Float64Array(0);
  private lastStep = -1;
  private visible = true;
  private progress = 0;
  private colors: RouteColors;

  constructor(private map: MlMap) {
    this.colors = colorsFor("light");
  }

  install(journey: CompiledJourney | null, style: MapStyleId, trailVisible: boolean) {
    const map = this.map;
    this.colors = colorsFor(style);
    this.lastStep = -1;

    if (!journey) return;
    const coords = journey.lineFull.geometry.coordinates;
    this.lengths = new Float64Array(coords.length);
    let prev = MercatorCoordinate.fromLngLat([coords[0][0], coords[0][1]]);
    for (let i = 1; i < coords.length; i++) {
      const next = MercatorCoordinate.fromLngLat([coords[i][0], coords[i][1]]);
      this.lengths[i] = this.lengths[i - 1] + Math.hypot(next.x - prev.x, next.y - prev.y);
      prev = next;
    }
    this.progress = 0;
    if (!map.getSource(SRC_FULL)) {
      map.addSource(SRC_FULL, { type: "geojson", data: journey.lineFull, lineMetrics: true });
    } else {
      (map.getSource(SRC_FULL) as GeoJSONSource).setData(journey.lineFull);
    }

    const firstSym = map.getStyle().layers?.find((l) => l.type === "symbol")?.id;

    const add = (layer: maplibregl.LayerSpecification) => {
      if (!map.getLayer(layer.id)) map.addLayer(layer, firstSym);
    };

    add({
      id: "jv-route-upcoming",
      type: "line",
      source: SRC_FULL,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": this.colors.upcoming,
        "line-width": ["interpolate", ["linear"], ["zoom"], 8, 3, 14, 6, 17, 10],
        "line-dasharray": [0.5, 1.6],
      },
    } as never);

    add({
      id: "jv-route-glow",
      type: "line",
      source: SRC_FULL,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": this.colors.doneGlow,
        "line-width": ["interpolate", ["linear"], ["zoom"], 8, 8, 14, 16, 17, 26],
        "line-blur": ["interpolate", ["linear"], ["zoom"], 8, 6, 14, 12, 17, 20],
        "line-opacity": 0.55,
      },
    } as never);

    add({
      id: "jv-route-core",
      type: "line",
      source: SRC_FULL,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": this.colors.done,
        "line-width": ["interpolate", ["linear"], ["zoom"], 8, 2.5, 14, 4.5, 17, 7],
      },
    } as never);

    this.setVisible(trailVisible);
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    if (visible) this.paint();
    for (const id of ["jv-route-upcoming", "jv-route-glow", "jv-route-core"]) {
      if (this.map.getLayer(id)) {
        this.map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
      }
    }
  }

  remove() {
    for (const id of ["jv-route-upcoming", "jv-route-glow", "jv-route-core"]) {
      if (this.map.getLayer(id)) this.map.removeLayer(id);
    }
    if (this.map.getSource(SRC_FULL)) this.map.removeSource(SRC_FULL);
  }

  updateProgress(idx: number, f: number) {
    const d = this.lengths;
    if (idx + 1 >= d.length) return;
    this.progress = (d[idx] + (d[idx + 1] - d[idx]) * f) / (d[d.length - 1] || 1);
    if (this.visible) this.paint();
  }

  private paint() {
    const step = Math.round(this.progress * 2048);
    if (step === this.lastStep || !this.map.getLayer("jv-route-core")) return;
    this.lastStep = step;
    const t = step / 2048;
    for (const [id, color] of [["jv-route-core", this.colors.done], ["jv-route-glow", this.colors.doneGlow]]) {
      this.map.setPaintProperty(id, "line-gradient", [
        "interpolate", ["linear"], ["line-progress"],
        Math.max(0, t - 0.0005), step === 0 ? "transparent" : color,
        t + 0.0005, step === 2048 ? color : "transparent",
      ]);
    }
  }
}
