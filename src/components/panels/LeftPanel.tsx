"use client";

import { useRef, useState } from "react";
import type { MapStyleId, TripOption, VehicleKind } from "@/lib/journey/types";
import { VEHICLE_KINDS, VEHICLE_LABEL } from "@/lib/journey/types";
import type { WorldToggles } from "../MapStage";

import {
  Bike,
  BusFront,
  CarFront,
  Footprints,
  Plane,
  TrainFront,
  WandSparkles,
  Route,
  Video,
  Map,
  UploadCloud,
  CodeXml,
  Check,
  ChevronRight,
  SkipForward,
  Orbit,
  Scan,
  MoveHorizontal,
  Navigation,
} from "lucide-react";
import { CAMERA_PRESETS, type CameraPreset } from "@/lib/journey/types";

const STYLES: { id: MapStyleId; label: string }[] = [
  { id: "cinematic", label: "Cinematic" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
  { id: "minimal", label: "Minimal" },
  { id: "bright", label: "Bright" },
  { id: "satellite", label: "Satellite" },
];

interface Props {
  ready: boolean;
  preset: CameraPreset;
  onPreset: (p: CameraPreset) => void;
  jsonText: string;
  onJsonText: (v: string) => void;
  onLoadJson: () => void;
  onLoadFile: (file: File) => void;
  trips: TripOption[];
  activeTripId: string | null;
  onSelectTrip: (trip: TripOption) => void;
  onPlayAll: () => void;
  queueInfo: { index: number; total: number } | null;
  onSkipQueue: () => void;
  vehicleOverride: VehicleKind | "auto";
  onVehicleOverride: (v: VehicleKind | "auto") => void;
  followRoads: boolean;
  onFollowRoads: (v: boolean) => void;
  styleId: MapStyleId;
  onStyleId: (s: MapStyleId) => void;
  world: WorldToggles;
  onWorld: (w: WorldToggles) => void;
}

const vehicles = {
  auto: WandSparkles,
  car: CarFront,
  motorcycle: Motorcycle,
  bicycle: Bike,
  walking: Footprints,
  bus: BusFront,
  train: TrainFront,
  airplane: Plane,
};

function Motorcycle() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="5" cy="16" r="3.4" />
      <circle cx="19" cy="16" r="3.4" />
      <path d="m19 16-4-11h-3m4.5 4H12l-3 2H5L3 9H1m5 2 4 5h2.5L16 10M5 16h6" />
    </svg>
  );
}

const cameras = {
  auto: [WandSparkles, "Auto", "Switch angles along the route"],
  chase: [Navigation, "Chase", "Follow from just behind"],
  drone: [Video, "Drone", "Fly above the landscape"],
  side: [MoveHorizontal, "Side tracking", "Travel alongside the subject"],
  top: [Scan, "Top down", "See the route from above"],
  orbit: [Orbit, "Orbit", "Circle the moving subject"],
} as const;

export function Switch({
  label,
  value,
  change,
}: {
  label: string;
  value: boolean;
  change: (v: boolean) => void;
}) {
  return (
    <button className="switch" role="switch" aria-checked={value} onClick={() => change(!value)}>
      {label}
      <i />
    </button>
  );
}

const layers = {
  minimap: "Minimap",
  trail: "Route trail",
  terrain: "Terrain",
  buildings: "Buildings",
  vegetation: "Trees",
  labels: "Place names",
};
const tabs = [
  ["Route", Route],
  ["Map", Map],
  ["Camera", Video],
] as const;

export default function LeftPanel(p: Props) {
  const [tab, setTab] = useState("Route");
  const [paste, setPaste] = useState(false);
  const [drag, setDrag] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  return (
    <aside className="inspector">
      <nav aria-label="Journey settings">
        {tabs.map(([label, Icon]) => (
          <button key={label} aria-pressed={tab === label} onClick={() => setTab(label)}>
            <Icon />
            {label}
          </button>
        ))}
      </nav>
      <div key={tab} className="inspector-body">
        {tab === "Route" && (
          <>
            <section>
              <h2>Journey data</h2>
              <input
                ref={file}
                hidden
                type="file"
                accept=".json,.geojson,application/json,application/geo+json"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) p.onLoadFile(f);
                  e.target.value = "";
                }}
              />
              {!paste ? (
                <>
                  <button
                    className="drop"
                    disabled={!p.ready}
                    data-drag={drag}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDrag(true);
                    }}
                    onDragLeave={() => setDrag(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDrag(false);
                      const f = e.dataTransfer.files[0];
                      if (p.ready && f) p.onLoadFile(f);
                    }}
                    onClick={() => file.current?.click()}
                  >
                    <UploadCloud />
                    <strong>
                      Drop a file or <em>browse</em>
                    </strong>
                    <small>Google Timeline, JSON or GeoJSON</small>
                  </button>
                  <button className="paste-link" onClick={() => setPaste(true)}>
                    <CodeXml />
                    Paste JSON
                    <ChevronRight />
                  </button>
                </>
              ) : (
                <>
                  <textarea
                    autoFocus
                    aria-label="Journey JSON"
                    placeholder='{"title":"My journey","points":[…]}'
                    value={p.jsonText}
                    onChange={(e) => p.onJsonText(e.target.value)}
                    spellCheck={false}
                  />
                  <div className="row">
                    <button className="secondary" onClick={() => setPaste(false)}>
                      Back
                    </button>
                    <button
                      className="primary"
                      disabled={!p.ready || !p.jsonText.trim()}
                      onClick={p.onLoadJson}
                    >
                      Load JSON
                    </button>
                  </div>
                </>
              )}
              {!!p.trips.length && (
                <div className="triplist" inert={!p.ready}>
                  <div className="row">
                    <b>{p.trips.length} trips</b>
                    {p.queueInfo ? (
                      <button onClick={p.onSkipQueue}>
                        Next ({p.queueInfo.index + 1}/{p.queueInfo.total})<SkipForward />
                      </button>
                    ) : (
                      <button onClick={p.onPlayAll}>Play all</button>
                    )}
                  </div>
                  <div>
                    {p.trips.map((t) => (
                      <button
                        key={t.id}
                        aria-pressed={p.activeTripId === t.id}
                        onClick={() => p.onSelectTrip(t)}
                      >
                        <strong>{t.title}</strong>
                        <small>
                          {t.distanceKm.toFixed(1)} km · {VEHICLE_LABEL[t.vehicle]} · {t.points.length} points
                        </small>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>
            <section>
              <h2>Vehicle</h2>
              <div className="vehicles">
                {(["auto", ...VEHICLE_KINDS] as const).map((k) => {
                  const Icon = vehicles[k];
                  return (
                    <button
                      key={k}
                      aria-pressed={p.vehicleOverride === k}
                      onClick={() => p.onVehicleOverride(k)}
                    >
                      <Icon />
                      {k === "auto"
                        ? "Auto"
                        : k === "motorcycle"
                          ? "Moto"
                          : k === "walking"
                            ? "Walk"
                            : VEHICLE_LABEL[k]}
                    </button>
                  );
                })}
              </div>
            </section>
            <section>
              <Switch label="Follow roads" value={p.followRoads} change={p.onFollowRoads} />
              <p>On import, send route coordinates to OSRM to match nearby streets.</p>
            </section>
          </>
        )}
        {tab === "Map" && (
          <>
            <section>
              <h2>Map style</h2>
              <div className="styles">
                {STYLES.map((s) => (
                  <button key={s.id} aria-pressed={s.id === p.styleId} onClick={() => p.onStyleId(s.id)}>
                    <span className={s.id}>
                      <svg viewBox="0 0 100 50" preserveAspectRatio="none">
                        <path
                          d="M-20 40Q20 0 34 19T105 1M-5 35L105 47M23 -5L35 60M70 -4L56 55M84 -5L71 60M-5 10L110 28"
                          stroke="currentColor"
                          strokeWidth="2"
                          fill="none"
                        />
                        <path
                          d="M-5 53Q24 26 38 29T76 14L102 -5"
                          fill="none"
                          stroke="var(--road)"
                          strokeWidth="4"
                        />
                      </svg>
                      {p.styleId === s.id && <Check />}
                    </span>
                    {s.label}
                  </button>
                ))}
              </div>
            </section>
            <section>
              <h2>Layers</h2>
              {(Object.keys(layers) as (keyof typeof layers)[]).map((key) => (
                <Switch
                  key={key}
                  label={layers[key]}
                  value={p.world[key]}
                  change={(v) => p.onWorld({ ...p.world, [key]: v })}
                />
              ))}
            </section>
            <section>
              <h2>Preview quality</h2>
              <div className="seg">
                {(["auto", "low", "medium", "high"] as const).map((q) => (
                  <button
                    key={q}
                    aria-pressed={q === p.world.quality}
                    onClick={() => p.onWorld({ ...p.world, quality: q })}
                  >
                    {q}
                  </button>
                ))}
              </div>
              <p>Auto adjusts detail during playback. Low hides trees and terrain in preview.</p>
            </section>
            <small>© OpenStreetMap contributors · OpenFreeMap · Mapterhorn · EOX</small>
          </>
        )}
        {tab === "Camera" && (
          <section>
            <h2>Camera movement</h2>
            <div className="cameras">
              {CAMERA_PRESETS.map((k) => {
                const [Icon, name, desc] = cameras[k];
                return (
                  <button key={k} aria-pressed={k === p.preset} onClick={() => p.onPreset(k)}>
                    <Icon />
                    <span>
                      <strong>{name}</strong>
                      <small>{desc}</small>
                    </span>
                    {k === p.preset && <Check />}
                  </button>
                );
              })}
            </div>
            <p>Each trip opens with an establishing shot and ends with a full route view.</p>
          </section>
        )}
      </div>
    </aside>
  );
}
