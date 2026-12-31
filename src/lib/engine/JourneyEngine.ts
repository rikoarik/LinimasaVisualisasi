import type { Map as MlMap } from "maplibre-gl";
import type { CompiledJourney, JourneyEvent, JourneySample } from "../journey/types";
import { Director } from "../cinematic/director";
import { angleDiff, clamp, damp, smoothstep } from "../cinematic/easing";

export interface HudSnapshot {
  time: number;
  duration: number;
  playing: boolean;
  rate: number;
  index: number;
  fraction: number;
  bearing: number;
  clockMs: number;
  distanceKm: number;
  totalKm: number;
  speedKmh: number;
  altitudeM: number;
  remainingKm: number;
  progressPct: number;
  currentPlace: string;
  activeEvents: (JourneyEvent & { remain?: number })[];
  hasJourney: boolean;
  title: string;
  introDur: number;
  finaleDur: number;
}

export interface FrameInfo {
  sample: JourneySample;
  idx: number;
  bankDeg: number;
  pitch: number;
  fraction: number;
  lift: number;
}

const EMPTY_SNAPSHOT: HudSnapshot = {
  time: 0,
  duration: 0,
  playing: false,
  rate: 1,
  index: 0, fraction: 0, bearing: 0,
  clockMs: NaN,
  distanceKm: 0,
  totalKm: 0,
  speedKmh: 0,
  altitudeM: 0,
  remainingKm: 0,
  progressPct: 0,
  currentPlace: "",
  activeEvents: [],
  hasJourney: false,
  title: "",
  introDur: 5,
  finaleDur: 5,
};

export class JourneyEngine {
  map: MlMap | null = null;
  director = new Director();
  journey: CompiledJourney | null = null;

  time = 0;
  playing = false;
  rate = 1;

  private raf = 0;
  private lastTs = 0;

  exporting = false;
  onExportChange?: () => void;
  lowPower = false;
  onTiming?: (ms: number) => void;
  private pitch = 0;
  private endedTimer?: ReturnType<typeof setTimeout>;
  private bankSmoothed = 0;
  private elevCache = new Map<number, number>();
  private listeners = new Set<() => void>();
  private snapshot: HudSnapshot = EMPTY_SNAPSHOT;
  private lastNotify = 0;
  private frameCb: ((info: FrameInfo) => void) | null = null;
  onEnded: (() => void) | null = null;

  setFrameCallback(cb: ((info: FrameInfo) => void) | null) {
    this.frameCb = cb;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  getHud(): HudSnapshot {
    return this.snapshot;
  }

  load(journey: CompiledJourney) {
    this.pause();
    this.invalidateElevation();
    this.journey = journey;
    this.time = 0;
    this.playing = false;

    this.bankSmoothed = 0;
    this.director.reset(journey);

    this.applyFrame(true);

    this.notify(true);
  }

  play() {
    if (!this.journey) return;
    if (this.time >= this.journey.durationPb - 0.01) this.seek(0);
    clearTimeout(this.endedTimer);
    this.playing = true;
    this.startLoop();
    this.notify(true);
  }

  pause() {
    clearTimeout(this.endedTimer);
    this.stopLoop();
    this.playing = false;
    this.notify(true);
  }

  restart() {
    this.seek(0);
    this.play();
  }

  seek(pb: number) {
    if (!this.journey || !isFinite(pb)) return;
    clearTimeout(this.endedTimer);
    if (pb <= 0) this.director.reset(this.journey);
    this.time = clamp(pb, 0, this.journey.durationPb);
    this.applyFrame(true);
    this.notify(true);
  }

  setRate(r: number) {
    this.rate = r;
    this.notify(true);
  }

  startLoop() {
    if (this.raf || !this.playing) return;
    this.lastTs = performance.now();
    const tick = (ts: number) => {
      this.raf = requestAnimationFrame(tick);
      const ms = ts - this.lastTs;
      if (!this.exporting && ms < (this.lowPower ? 32 : 15)) return;
      if (!this.exporting) this.onTiming?.(ms);
      const dt = clamp(ms / 1000, 0.001, 0.1);
      this.lastTs = ts;
      if (this.playing && this.journey) {
        this.time += dt * this.rate;
        if (this.time >= this.journey.durationPb) {
          this.time = this.journey.durationPb;
          this.playing = false;

          const cb = this.onEnded;
          this.stopLoop();
          if (cb && !this.exporting) {
            this.endedTimer = setTimeout(() => cb(), 1200);
          }
        }
        this.applyFrame(false, dt * this.rate);
        this.notify(!this.playing);
      }
    };
    this.raf = requestAnimationFrame(tick);
  }

  stopLoop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  renderAt(pb: number) {
    const dt = pb - this.time;
    if (dt <= 0) return this.seek(pb);
    this.time = pb;
    this.applyFrame(false, dt);
    this.notify(true);
  }

  applyFrame(instant: boolean, dt = 0) {
    const j = this.journey;
    const map = this.map;
    if (!j || !map) return;

    const { idx, f } = this.sampleAt(this.time);
    this.fillElevation(j, idx);
    const a = j.samples[idx];
    const b = j.samples[Math.min(j.samples.length - 1, idx + 1)];
    const sample: JourneySample = {
      lng: a.lng + (b.lng - a.lng) * f,
      lat: a.lat + (b.lat - a.lat) * f,
      tMs: a.tMs + (b.tMs - a.tMs) * f,
      pb: this.time,
      dist: a.dist + (b.dist - a.dist) * f,
      bearing: a.bearing + angleDiff(a.bearing, b.bearing) * f,
      speed: a.speed + (b.speed - a.speed) * f,
      elev: map.terrain ? a.elev + (b.elev - a.elev) * f : 0,
      urban: a.urban,
      curviness: a.curviness,
    };

    const before = j.samples[Math.max(0, idx - 1)];
    const after = j.samples[Math.min(j.samples.length - 1, idx + 2)];
    const distance = Math.max(1, after.dist - before.dist);
    const travel = Math.min(this.time - j.introDur, j.durationPb - j.finaleDur - this.time);
    const moving = smoothstep(travel);
    const plane = j.vehicle === "airplane";
    const climb = smoothstep(travel / 6);
    const lift = plane ? climb * Math.min(850, j.totalMeters * 0.008) : 0;
    const slope = map.terrain ? Math.atan2(after.elev - before.elev, distance) * 180 / Math.PI : 0;
    const pitch = plane ? (this.time < j.durationPb / 2 ? 12 : -6) * Math.sin(Math.PI * climb) : clamp(slope, -18, 18);
    const turn = angleDiff(before.bearing, after.bearing) / distance;
    const lean = plane ? 24 : j.vehicle === "motorcycle" || j.vehicle === "bicycle" ? 21 : j.vehicle === "car" ? 3 : 0;
    const bank = -clamp(turn * sample.speed ** 2 / 9.81, -lean, lean) * moving;
    this.bankSmoothed = instant ? bank : damp(this.bankSmoothed, bank, 6, dt);
    this.pitch = instant ? pitch : damp(this.pitch, pitch, 5, dt);
    sample.speed *= moving;
    this.frameCb?.({ sample, idx, bankDeg: this.bankSmoothed, pitch: this.pitch, lift, fraction: f });

    this.snapshot = this.buildSnapshot(sample, idx, f);
    this.director.update(sample, idx, this.time, instant ? 0.016 : dt, instant);
    const cam = this.director.getCamera();
    // At high compression a fixed follow zoom can leave the subject off-screen.
    const lag = Math.hypot((cam.lng - sample.lng) * Math.cos(sample.lat * Math.PI / 180), cam.lat - sample.lat);
    if (this.director.currentPhase(this.time) === "travel" && lag > 0) {
      const pixels = Math.min(map.getContainer().clientWidth, map.getContainer().clientHeight);
      const ceiling = Math.log2(Math.max(160, pixels) * 0.32 * 360 * Math.cos(sample.lat * Math.PI / 180) / (512 * lag));
      cam.zoom = Math.min(cam.zoom, Math.max(1, ceiling));
    }
    map.jumpTo({
      center: [cam.lng, cam.lat],
      zoom: cam.zoom,
      pitch: cam.pitch,
      bearing: cam.bearing,
    });
  }

  sampleAt(pb: number): { idx: number; f: number } {
    const s = this.journey!.samples;
    let lo = 0;
    let hi = s.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (s[mid].pb <= pb) lo = mid;
      else hi = mid;
    }
    const span = s[hi].pb - s[lo].pb;
    return { idx: lo, f: span > 0 ? clamp((pb - s[lo].pb) / span, 0, 1) : 0 };
  }

  private fillElevation(j: CompiledJourney, idx: number) {
    const map = this.map!;
    if (!map.terrain) return;
    for (let k = Math.max(0, idx - 2); k <= Math.min(j.samples.length - 1, idx + 3); k++) {
      const sm = j.samples[k];
      const key = k;
      if (!this.elevCache.has(key)) {
        let e: number | null = null;
        try {
          e = map.queryTerrainElevation([sm.lng, sm.lat]);
        } catch {}
        if (e != null) this.elevCache.set(key, e);
      }
      sm.elev = this.elevCache.get(key) ?? 0;
    }
  }

  invalidateElevation() {
    this.elevCache.clear();
    this.journey?.samples.forEach(s => { s.elev = 0; });
  }

  buildSnapshot(sample: JourneySample, idx: number, fraction: number): HudSnapshot {
    const j = this.journey!;
    let place = "";
    for (const ev of j.events) {
      if (ev.pb <= this.time && ev.name) place = ev.name;
    }
    const active = j.events
      .filter((ev) => {
        const d = this.time - ev.pb;
        return d >= 0 && d <= 3.5;
      })
      .map((ev) => ({ ...ev, remain: 3.5 - (this.time - ev.pb) }));
    return {
      time: this.time,
      duration: j.durationPb,
      playing: this.playing,
      rate: this.rate,
      index: idx, fraction, bearing: sample.bearing,
      clockMs: sample.tMs,
      distanceKm: sample.dist / 1000,
      totalKm: j.totalMeters / 1000,
      speedKmh: sample.speed * 3.6,
      altitudeM: sample.elev,
      remainingKm: Math.max(0, (j.totalMeters - sample.dist) / 1000),
      progressPct: (sample.dist / Math.max(1, j.totalMeters)) * 100,
      currentPlace: place,
      activeEvents: active,
      hasJourney: true,
      title: j.title,
      introDur: j.introDur,
      finaleDur: j.finaleDur,
    };
  }

  private notify(force: boolean) {
    if (!this.journey) {
      this.snapshot = EMPTY_SNAPSHOT;
      this.listeners.forEach((fn) => fn());
      return;
    }
    if (force) this.snapshot = { ...this.snapshot, playing: this.playing, rate: this.rate };
    const now = performance.now();
    if (!force && now - this.lastNotify < 180) return;
    this.lastNotify = now;
    this.listeners.forEach((fn) => fn());
  }
}
