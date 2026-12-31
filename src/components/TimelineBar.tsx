"use client";
import { useSyncExternalStore } from "react";
import { Play, Pause, SkipBack, SkipForward, Maximize, Minimize } from "lucide-react";
import type { JourneyEngine } from "@/lib/engine/JourneyEngine";

const clock = (t: number) =>
  [Math.floor(t / 60), Math.floor(t % 60)].map((n) => String(n).padStart(2, "0")).join(":");

export default function TimelineBar({
  engine,
  expanded,
  toggle,
  sample,
  busy,
}: {
  engine: JourneyEngine | null;
  expanded: boolean;
  toggle: () => void;
  sample: () => void;
  busy: boolean;
}) {
  const hud = useSyncExternalStore(
    (cb) => engine?.subscribe(cb) ?? (() => {}),
    () => engine?.getHud() ?? null,
    () => null,
  );
  const disabled = busy || !hud?.hasJourney;
  const t = hud?.time ?? 0;
  const duration = hud?.duration ?? 0;
  const pct = duration ? (100 * t) / duration : 0;
  const playLabel = hud?.hasJourney ? (hud.playing ? "Pause" : "Play") : "Play sample route";
  return (
    <div className="timeline">
      <div className="scrub">
        <input
          type="range"
          min={0}
          max={duration || 1}
          step={0.01}
          aria-label="Journey position"
          value={t}
          disabled={disabled}
          onChange={(e) => engine?.seek(Number(e.target.value))}
          style={{ "--fill": pct + "%" } as React.CSSProperties}
        />
      </div>
      <div className="transport">
        <span className="time">
          {clock(t)} <span>/ {clock(duration)}</span>
        </span>
        <div className="controls">
          <button
            className="icon"
            aria-label="Jump to start"
            disabled={disabled}
            onClick={() => engine?.seek(0)}
          >
            <SkipBack />
          </button>
          <button
            className="play"
            disabled={!engine || busy}
            aria-label={playLabel}
            onClick={() => (!hud?.hasJourney ? sample() : hud.playing ? engine?.pause() : engine?.play())}
          >
            {hud?.playing ? <Pause /> : <Play />}
          </button>
          <button
            className="icon"
            aria-label="Jump to end"
            disabled={disabled}
            onClick={() => {
              engine?.pause();
              engine?.seek(duration);
            }}
          >
            <SkipForward />
          </button>
        </div>
        <div className="view-controls">
          <select
            aria-label="Playback speed"
            value={hud?.rate ?? 1}
            disabled={disabled}
            onChange={(e) => engine?.setRate(Number(e.target.value))}
          >
            {[0.5, 1, 2, 4, 8].map((v) => (
              <option value={v} key={v}>
                {v}×
              </option>
            ))}
          </select>
          <button aria-label={expanded ? "Exit focus view" : "Focus view"} className="icon" onClick={toggle}>
            {expanded ? <Minimize /> : <Maximize />}
          </button>
        </div>
      </div>
    </div>
  );
}
