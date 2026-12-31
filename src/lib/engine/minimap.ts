import type { CompiledJourney } from "../journey/types";
import type { HudSnapshot } from "./JourneyEngine";

// North-up overview. Use the same arc-length samples as the vehicle.
export class Minimap {
  private trip?: CompiledJourney;
  private path = new Path2D();
  private points: number[][] = [];

  private fit(trip: CompiledJourney) {
    this.trip = trip;
    const cos = Math.cos(trip.samples[0].lat * Math.PI / 180);
    const x = trip.samples.map(p => p.lng * cos);
    const y = trip.samples.map(p => -p.lat);
    const left = Math.min(...x), right = Math.max(...x);
    const top = Math.min(...y), bottom = Math.max(...y);
    const scale = 134 / Math.max(right - left, bottom - top, 1e-8);
    this.path = new Path2D();
    this.points = x.map((v, i) => {
      const px = 90 + (v - (left + right) / 2) * scale;
      const py = 90 + (y[i] - (top + bottom) / 2) * scale;
      this.path.lineTo(px, py);
      return [px, py];
    });
  }

  draw(ctx: CanvasRenderingContext2D, trip: CompiledJourney, hud: HudSnapshot, width: number, height: number) {
    if (this.trip !== trip) this.fit(trip);
    const size = Math.min(width * 0.29, height * 0.24);
    ctx.save();
    ctx.translate(width - size * 1.12, size * 0.12);
    ctx.scale(size / 180, size / 180);
    ctx.beginPath();
    ctx.roundRect(0, 0, 180, 180, 24);
    ctx.fillStyle = "rgba(10,24,38,.88)";
    ctx.fill();
    ctx.strokeStyle = "#ffffff60";
    ctx.stroke();
    ctx.beginPath();
    for (let i = 30; i < 180; i += 30) {
      ctx.moveTo(i, 0); ctx.lineTo(i, 180);
      ctx.moveTo(0, i); ctx.lineTo(180, i);
    }
    ctx.strokeStyle = "#ffffff12";
    ctx.stroke();
    ctx.font = "bold 12px sans-serif";
    ctx.fillStyle = "#c6d6e3";
    ctx.fillText("N", 12, 20);
    ctx.lineJoin = ctx.lineCap = "round";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#91a6bb";
    ctx.stroke(this.path);
    const i = hud.index, f = hud.fraction;
    const a = this.points[i], b = this.points[i + 1] ?? a;
    if (!a) { ctx.restore(); return; }
    const x = a[0] + f * (b[0] - a[0]), y = a[1] + f * (b[1] - a[1]);
    ctx.beginPath();
    for (let k = 0; k <= i; k++) ctx.lineTo(this.points[k][0], this.points[k][1]);
    ctx.lineTo(x, y);
    ctx.strokeStyle = "#ffb547";
    ctx.stroke();
    for (const p of [this.points[0], this.points[this.points.length - 1]]) {
      ctx.beginPath(); ctx.arc(p[0], p[1], 5, 0, 2 * Math.PI);
      ctx.fillStyle = "#fff"; ctx.fill();
    }
    ctx.translate(x, y);
    ctx.rotate(hud.bearing * Math.PI / 180);
    ctx.beginPath();
    ctx.moveTo(0, -12); ctx.lineTo(9, 10); ctx.lineTo(0, 6); ctx.lineTo(-9, 10); ctx.closePath();
    ctx.strokeStyle = "#102437"; ctx.lineWidth = 5; ctx.stroke();
    ctx.fillStyle = "#ffc261"; ctx.fill();
    ctx.restore();
  }
}
