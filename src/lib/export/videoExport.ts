import type { Map as MlMap } from "maplibre-gl";
import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import { awaitMapIdle } from "../engine/prewarm";
import type { CompiledJourney, MapStyleId } from "../journey/types";
import { JourneyEngine } from "../engine/JourneyEngine";
import { OverlayRenderer } from "../engine/overlayRenderer";

export type AspectId = "16:9" | "9:16" | "1:1" | "4:5";

export interface ExportSettings {
  mode: "fast" | "quality";
  trail?: boolean;
  aspect: AspectId;
  resolution: 720 | 1080;
  fps: 30 | 60;
  overlays: boolean;
  letterbox: boolean;
}

export interface ExportProgress {
  phase: "preparing" | "rendering" | "encoding" | "done";
  frame: number;
  totalFrames: number;
  pct: number;
}

export const ASPECTS: Record<AspectId, number> = {
  "16:9": 16 / 9,
  "9:16": 9 / 16,
  "1:1": 1,
  "4:5": 4 / 5,
};

export function outputSize(aspect: AspectId, resolution: 720 | 1080): { w: number; h: number } {
  const ratio = ASPECTS[aspect];
  let w: number;
  let h: number;
  if (ratio >= 1) {
    h = resolution;
    w = Math.round(h * ratio / 2) * 2;
  } else {
    w = resolution;
    h = Math.round(w / ratio / 2) * 2;
  }
  return { w: Math.max(2, w), h: Math.max(2, h) };
}

const CODEC_CANDIDATES = ["avc1.42002a", "avc1.42001f", "avc1.4d0032", "avc1.640034"];

async function pickCodec(w: number, h: number, fps: number, bitrate: number): Promise<string | null> {
  if (typeof VideoEncoder === "undefined") return null;
  for (const codec of CODEC_CANDIDATES) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec,
        width: w,
        height: h,
        bitrate,
        framerate: fps,
      });
      if (support.supported) return codec;
    } catch {}
  }
  return null;
}

async function waitForTiles(map: MlMap, timeoutMs = 2000): Promise<void> {
  if (map.loaded()) return;
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 40));
    if (map.loaded()) return;
  }
}

function captureOnRender(map: MlMap, capture: () => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const handler = () => {
      clearTimeout(timer);
      try { capture(); resolve(); } catch (err) { reject(err); }
    };
    const timer = setTimeout(() => {
      map.off("render", handler);
      reject(new Error("Map frame timed out"));
    }, 8000);
    map.once("render", handler);
    map.triggerRepaint();
  });
}

export async function exportJourneyVideo(opts: {
  map: MlMap;
  engine: JourneyEngine;
  journey: CompiledJourney;
  overlayRenderer: OverlayRenderer;
  styleId: MapStyleId;
  settings: ExportSettings;
  onProgress: (p: ExportProgress) => void;
  cancelled: () => boolean;
}): Promise<{ blob: Blob; ext: string }> {
  const { engine, map } = opts;
  const { time, rate } = engine;
  const css = map.getContainer().style.cssText;
  const ratio = map.getPixelRatio();
  engine.exporting = true;
  engine.pause();
  engine.rate = 1;
  try {
    engine.onExportChange?.();
    return await renderVideo(opts);
  } finally {
    engine.pause();
    engine.rate = rate;
    engine.exporting = false;
    map.getContainer().style.cssText = css;
    map.setPixelRatio(ratio);
    map.resize();
    engine.onExportChange?.();
    engine.seek(time);
  }
}

const FAST_SPEED = 4;

async function renderVideo(opts: Parameters<typeof exportJourneyVideo>[0]) {
  const { map, engine, journey, overlayRenderer, settings } = opts;
  const { w, h } = outputSize(settings.aspect, settings.resolution);
  const wallDuration = journey.durationPb;
  const speed = settings.mode === "fast" ? FAST_SPEED : 1;
  const totalFrames = Math.max(2, Math.round(wallDuration * settings.fps / speed));

  const container = map.getContainer();
  container.style.position = "fixed";
  container.style.left = "-10000px";
  container.style.top = "0";
  container.style.width = `${w}px`;
  container.style.height = `${h}px`;
  engine.pause();
  try {
    map.setPixelRatio(1);
  } catch {}
  map.resize();

  opts.onProgress({ phase: "preparing", frame: 0, totalFrames, pct: 0 });

  if (settings.mode === "quality") {
    for (let i = 0; i <= 36; i++) {
      engine.seek((i / 36) * journey.durationPb);
      if (i % 3 === 2) await new Promise((r) => setTimeout(r, 25));
      if (opts.cancelled()) throw new Error("cancelled");
    }
    await awaitMapIdle(map, 6000);
    await waitForTiles(map, 3000);

  } else {
    engine.seek(0);
    await waitForTiles(map, 3000);
  }

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { alpha: false })!;

  const bitrate = Math.round(
    Math.min(18_000_000, Math.max(4_500_000, w * h * settings.fps * 0.11))
  );
  const draw = () => {
    ctx.drawImage(map.getCanvas(), 0, 0, w, h);
    if (settings.overlays || settings.letterbox) {
      overlayRenderer.draw(ctx, w, h, engine.getHud(), journey, map, opts.styleId, {
        overlays: settings.overlays,
        letterbox: settings.letterbox,
        trail: settings.trail ?? true,
        clear: false,
      });
    }
  };
  const codec = await pickCodec(w, h, settings.fps, bitrate);

  if (codec) {
    opts.onProgress({ phase: "rendering", frame: 0, totalFrames, pct: 0 });
    const muxer = new Muxer({
      target: new ArrayBufferTarget(),
      video: { codec: "avc", width: w, height: h, frameRate: settings.fps },
      fastStart: "in-memory",
    });
    const encoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => console.error("encoder", e),
    });
    try {
      encoder.configure({ codec, width: w, height: h, bitrate, framerate: settings.fps });

      for (let fIdx = 0; fIdx < totalFrames; fIdx++) {
        if (opts.cancelled()) throw new Error("cancelled");
        const pb = (fIdx / (totalFrames - 1)) * journey.durationPb;
        engine.renderAt(pb);
        if (settings.mode === "quality") await waitForTiles(map, 800);
        await captureOnRender(map, draw);
        const frame = new VideoFrame(canvas, {
          timestamp: Math.round((fIdx * 1e6) / settings.fps),
          duration: Math.round(1e6 / settings.fps),
        });
        try {
          encoder.encode(frame, { keyFrame: fIdx % (settings.fps * 2) === 0 });
        } finally {
          frame.close();
        }
        while (encoder.encodeQueueSize > 6) {
          await new Promise((r) => setTimeout(r, 4));
        }
        if (fIdx % 3 === 0) {
          opts.onProgress({
            phase: "rendering",
            frame: fIdx,
            totalFrames,
            pct: (fIdx / totalFrames) * 92,
          });
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      opts.onProgress({ phase: "encoding", frame: totalFrames, totalFrames, pct: 93 });
      await encoder.flush();
    } finally {
      if (encoder.state !== "closed") encoder.close();
    }
    muxer.finalize();
    const buffer = (muxer.target as ArrayBufferTarget).buffer;
    opts.onProgress({ phase: "done", frame: totalFrames, totalFrames, pct: 100 });
    return { blob: new Blob([buffer], { type: "video/mp4" }), ext: "mp4" };
  }

  // Read inside MapLibre's render event. The WebGL buffer is discarded on present.
  const mimeType = ["video/webm;codecs=vp8", "video/webm;codecs=vp9", "video/webm"]
    .find(mime => MediaRecorder.isTypeSupported(mime));
  if (!mimeType) throw new Error("No supported video recorder");
  const stream = canvas.captureStream(settings.fps);
  const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
  const chunks: Blob[] = [];
  try {
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bitrate });
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    const stopped = new Promise<void>(resolve => { recorder.onstop = () => resolve(); });
    engine.seek(0);
    await captureOnRender(map, draw);
    recorder.start(200);
    try {
      const start = performance.now();
      let pb = 0;
      do {
        if (opts.cancelled()) throw new Error("cancelled");
        const frameStart = performance.now();
        pb = Math.min(wallDuration, (frameStart - start) * speed / 1000);
        engine.renderAt(pb);
        await captureOnRender(map, draw);
        track.requestFrame?.();
        opts.onProgress({ phase: "rendering", frame: Math.round(pb * settings.fps / speed),
          totalFrames, pct: 92 * pb / wallDuration });
        const remaining = 1000 / settings.fps - (performance.now() - frameStart);
        if (remaining > 0) await new Promise(r => setTimeout(r, remaining));
      } while (pb < wallDuration);
      await new Promise(r => setTimeout(r, 1000 / settings.fps));
    } finally {
      if (recorder.state !== "inactive") recorder.stop();
      await stopped;
    }
    if (!chunks.length) throw new Error("Recorder returned no frames. Try Quality mode.");
    opts.onProgress({ phase: "done", frame: totalFrames, totalFrames, pct: 100 });
    return { blob: new Blob(chunks, {type: mimeType}), ext: "webm" };
  } finally {
    stream.getTracks().forEach(track => track.stop());
  }
}
