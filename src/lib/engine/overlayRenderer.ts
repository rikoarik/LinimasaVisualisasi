import { Minimap } from "./minimap";
import type { Map as MlMap } from "maplibre-gl";
import type { CompiledJourney, JourneyEvent, MapStyleId } from "../journey/types";
import type { HudSnapshot } from "./JourneyEngine";

export interface OverlayOptions {
  overlays: boolean;
  letterbox: boolean;
  trail: boolean;
  clear?: boolean;
}

export interface MarkerPx {
  x: number;
  y: number;
  label: string;
  kind: "start" | "end";
  visible: boolean;
}

const FONT = `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;

function moodFor(style: MapStyleId): { text: string; sub: string; accent: string; shadow: string } {
  if (style === "dark" || style === "cinematic" || style === "satellite") {
    return { text: "#ffffff", sub: "rgba(255,255,255,0.78)", accent: "#ffb547", shadow: "rgba(4,8,16,0.55)" };
  }
  return { text: "#0f172a", sub: "rgba(15,23,42,0.72)", accent: "#0284c7", shadow: "rgba(255,255,255,0.5)" };
}

export class OverlayRenderer {
  private minimap = new Minimap();
  showMinimap = true;
  vignette = true;
  draw(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    hud: HudSnapshot,
    journey: CompiledJourney | null,
    map: MlMap | null,
    style: MapStyleId,
    opts: OverlayOptions
  ) {
    const u = Math.min(H / 900, W / 1150);
    if (opts.clear !== false) ctx.clearRect(0, 0, W, H);

    if (!journey) {
      this.drawEmptyState(ctx, W, H, u);
      return;
    }

    if (this.vignette) this.drawVignette(ctx, W, H);
    if (opts.overlays) {
      this.drawMarkers(ctx, journey, map, style, W, H, u, hud, opts.letterbox ? H * 0.055 : 0);
      const m = moodFor(style);
      const inset = opts.letterbox ? H * 0.055 : 0;
      ctx.save();
      ctx.translate(0, inset);
      ctx.scale(u, u);
      this.drawTitleBlock(ctx, W / u, u, hud, m);
      this.drawProgressRight(ctx, W / u, (H - 2 * inset) / u, u, hud, m);
      this.drawEvents(ctx, W / u, (H - 2 * inset) / u, u, hud.activeEvents, m);
      ctx.restore();
      if (this.showMinimap) {
        ctx.save();
        ctx.translate(0, inset);
        this.minimap.draw(ctx, journey, hud, W, H - 2 * inset);
        ctx.restore();
      }
    }
    if (opts.letterbox) this.drawLetterbox(ctx, W, H);

  }

  private drawVignette(ctx: CanvasRenderingContext2D, W: number, H: number) {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.75);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, "rgba(2,6,14,0.34)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  private drawLetterbox(ctx: CanvasRenderingContext2D, W: number, H: number) {
    const bar = H * 0.055;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, bar);
    ctx.fillRect(0, H - bar, W, bar);
  }

  private drawTitleBlock(
    ctx: CanvasRenderingContext2D,
    _W: number,
    _H: number,
    hud: HudSnapshot,
    m: ReturnType<typeof moodFor>
  ) {
    const pad = 46;
    const fadeAlpha = Math.min(1, (hud.time + 0.5) / Math.max(1.5, hud.introDur * 0.5));
    ctx.save();
    ctx.globalAlpha = fadeAlpha;
    ctx.fillStyle = m.accent;
    ctx.fillRect(pad, pad, 52 * 1.4, 7);

    ctx.fillStyle = m.text;
    ctx.font = `700 ${Math.round(44)}px ${FONT}`;
    ctx.textBaseline = "top";
    ctx.fillText(hud.title, pad, pad + 20, _W * 0.59);

    const clock = isFinite(hud.clockMs)
      ? `${String(new Date(hud.clockMs).getHours()).padStart(2, "0")}:${String(new Date(hud.clockMs).getMinutes()).padStart(2, "0")}`
      : "--:--";
    ctx.fillStyle = m.sub;
    ctx.font = `500 ${Math.round(26)}px ${FONT}`;
    ctx.fillText(`${clock}   ·   ${hud.distanceKm.toFixed(1)} km traveled`, pad, pad + 82);
    ctx.restore();
  }

  private drawProgressRight(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    _u: number,
    hud: HudSnapshot,
    m: ReturnType<typeof moodFor>
  ) {
    const pad = 46;
    ctx.save();
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillStyle = m.sub;
    ctx.font = `600 ${Math.round(24)}px ${FONT}`;
    ctx.fillText(
      `${hud.progressPct.toFixed(0)}%  ·  ${Math.max(0, hud.totalKm - hud.distanceKm).toFixed(1)} km left`,
      W - pad,
      H - pad
    );
    ctx.restore();

    const barY = H - pad + 10;
    const barW = W - pad * 2;
    ctx.fillStyle = "rgba(128,140,160,0.35)";
    ctx.fillRect(pad, barY, barW, 5);
    ctx.fillStyle = m.accent;
    ctx.fillRect(pad, barY, barW * Math.min(1, hud.progressPct / 100), 5);
  }

  private drawEvents(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    _u: number,
    events: (JourneyEvent & { remain?: number })[],
    m: ReturnType<typeof moodFor>
  ) {
    if (!events.length) return;
    const ev = events[events.length - 1];
    const remain = ev.remain ?? 0;
    const appearT = clamp01((3.5 - remain) / 0.5);
    const fadeT = clamp01(remain / 0.85);
    const alpha = Math.min(appearT, fadeT);
    const slide = (1 - appearT) * 26;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(0, -slide);
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.shadowColor = "rgba(2,6,14,0.55)";
    ctx.shadowBlur = 8;
    const baseY = H * 0.845;
    if (ev.title) {
      ctx.fillStyle = m.accent;
      ctx.font = `800 ${Math.round(58)}px ${FONT}`;
      ctx.fillText(ev.title, W / 2, baseY - 74);
    }
    ctx.fillStyle = m.text;
    ctx.font = `${ev.title ? 600 : 700} ${Math.round(ev.title ? 40 : 52)}px ${FONT}`;
    ctx.fillText(ev.subtitle.toUpperCase(), W / 2, baseY);
    ctx.restore();
  }

  private drawMarkers(
    ctx: CanvasRenderingContext2D,
    journey: CompiledJourney,
    map: MlMap | null,
    _style: MapStyleId,
    W: number,
    H: number,
    _u: number,
    hud: HudSnapshot,
    inset: number
  ) {
    if (!map) return;
    const fadeAlpha = hud ? Math.min(1, (hud.time + 1) / Math.max(2, hud.introDur * 0.6)) : 1;
    const pts: MarkerPx[] = [];
    const s = journey.samples[0];
    const e = journey.samples[journey.samples.length - 1];
    try {
      const p1 = map.project([s.lng, s.lat]);
      pts.push({ x: p1.x, y: p1.y, label: "START", kind: "start", visible: true });
      const p2 = map.project([e.lng, e.lat]);
      pts.push({ x: p2.x, y: p2.y, label: "DESTINATION", kind: "end", visible: true });
    } catch {}
    for (const p of pts) {
      // Keep destination labels out of the title and playback bar on narrow screens.
      if (p.x < W * 0.65 + 48 && p.y < inset + 122 * _u + 40) continue;
      if (p.y > H - inset - 74 * _u - 18) continue;
      if (this.showMinimap && p.x > W - Math.min(W * 0.29, H * 0.24) * 1.12 - 48 && p.y < H * 0.35) continue;
      if (p.x < -60 || p.y < -60 || p.x > W + 60 || p.y > H + 60) continue;
      const r = p.kind === "start" ? 9 : 12;
      ctx.save();
      ctx.globalAlpha = fadeAlpha;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 7, 0, Math.PI * 2);
      ctx.strokeStyle = p.kind === "start" ? "rgba(56,189,248,0.85)" : "rgba(255,181,71,0.95)";
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 0.55, 0, Math.PI * 2);
      ctx.fillStyle = p.kind === "start" ? "#38bdf8" : "#ffb547";
      ctx.fill();
      ctx.shadowColor = "rgba(2,6,14,0.7)";
      ctx.shadowBlur = 10;
      ctx.font = `700 13px ${FONT}`;
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(255,255,255,0.95)";
      ctx.fillText(p.label, p.x, p.y - r - 12);
      ctx.restore();
    }
  }

  private drawEmptyState(ctx: CanvasRenderingContext2D, W: number, H: number, u: number) {
    ctx.save();
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(148,163,184,0.85)";
    ctx.font = `600 ${Math.round(30 * u * 1.2)}px ${FONT}`;
    ctx.fillText("No journey loaded", W / 2, H / 2);
    ctx.font = `500 ${Math.round(19 * u * 1.2)}px ${FONT}`;
    ctx.fillStyle = "rgba(100,116,139,0.8)";
    ctx.fillText(
      "Paste journey JSON or upload a Google Timeline export in the left panel",
      W / 2,
      H / 2 + 40 * u * 1.2
    );
    ctx.restore();
  }
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}
