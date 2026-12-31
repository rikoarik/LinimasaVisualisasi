"use client";

import { useEffect, useRef } from "react";
import { ArrowDownToLine, X, Clapperboard } from "lucide-react";
import { outputSize, type ExportProgress, type ExportSettings } from "@/lib/export/videoExport";
import { Switch } from "./LeftPanel";

interface Props {
  settings: ExportSettings;
  onSettings: (s: ExportSettings) => void;
  onExport: () => void;
  onCancelExport: () => void;
  onClose: () => void;
  exporting: boolean;
  progress: ExportProgress | null;
  downloadUrl: string | null;
  ext: string | null;
  canExport: boolean;
  error: string | null;
}

export default function ExportDialog(p: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const s = p.settings;
  const { w, h } = outputSize(s.aspect, s.resolution);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const pct = Math.round(p.progress?.pct ?? 0);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="export-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!p.exporting) p.onClose();
      }}
      onClick={(e) => {
        if (e.target === dialog.current && !p.exporting) p.onClose();
      }}
    >
      <article>
        <div className="row">
          <h2 id="export-title">Export video</h2>
          {!p.exporting && (
            <button className="icon" aria-label="Close export" onClick={p.onClose}>
              <X />
            </button>
          )}
        </div>
        {p.exporting ? (
          <div className="rendering" role="status">
            <Clapperboard />
            <strong>
              {p.progress?.phase} · {pct}%
            </strong>
            <progress value={pct} max={100} />
            <p>
              {w} × {h} · {s.fps} fps
            </p>
            <button className="secondary" onClick={p.onCancelExport}>
              Cancel export
            </button>
          </div>
        ) : (
          <>
            <h3>Aspect ratio</h3>
            <div className="aspects">
              {(["16:9", "9:16", "1:1", "4:5"] as const).map((aspect) => (
                <button
                  key={aspect}
                  aria-pressed={aspect === s.aspect}
                  onClick={() => p.onSettings({ ...s, aspect })}
                >
                  <i style={{ aspectRatio: aspect.replace(":", "/") }} />
                  {aspect}
                </button>
              ))}
            </div>
            <h3>Resolution</h3>
            <div className="seg">
              {([720, 1080] as const).map((resolution) => (
                <button
                  key={resolution}
                  aria-pressed={s.resolution === resolution}
                  onClick={() => p.onSettings({ ...s, resolution })}
                >
                  {resolution}p
                </button>
              ))}
            </div>
            <h3>Frame rate</h3>
            <div className="seg">
              {([30, 60] as const).map((fps) => (
                <button key={fps} aria-pressed={s.fps === fps} onClick={() => p.onSettings({ ...s, fps })}>
                  {fps} fps
                </button>
              ))}
            </div>
            <h3>Mode</h3>
            <div className="seg">
              {(["quality", "fast"] as const).map((mode) => (
                <button
                  key={mode}
                  aria-pressed={s.mode === mode}
                  onClick={() => p.onSettings({ ...s, mode })}
                >
                  {mode === "fast" ? "Fast · 4× time-lapse" : "Quality · 1×"}
                </button>
              ))}
            </div>
            <div className="toggles">
              <Switch
                label="Include overlays"
                value={s.overlays}
                change={(overlays) => p.onSettings({ ...s, overlays })}
              />
              <Switch
                label="Cinematic bars"
                value={s.letterbox}
                change={(letterbox) => p.onSettings({ ...s, letterbox })}
              />
            </div>
            {!p.canExport && <p>Load a journey or try the sample route to export a video.</p>}
            {p.error && <p role="alert">{p.error}</p>}
            {p.downloadUrl ? (
              <div className="row">
                <button className="secondary" onClick={p.onExport}>
                  Render again
                </button>
                <a className="primary" download={"journey." + p.ext} href={p.downloadUrl}>
                  <ArrowDownToLine />
                  Download {p.ext?.toUpperCase()}
                </a>
              </div>
            ) : (
              <button className="primary wide" disabled={!p.canExport} onClick={p.onExport}>
                <ArrowDownToLine />
                Export video · {w} × {h}
              </button>
            )}
          </>
        )}
      </article>
    </dialog>
  );
}
