"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import MapStage, { type StageApi, type WorldToggles } from "./MapStage";
import TimelineBar from "./TimelineBar";
import LeftPanel from "./panels/LeftPanel";
import ExportDialog from "./panels/RightPanel";
import { ArrowDownToLine, MapPin, Play, X, ChevronRight, LoaderCircle, MonitorPlay } from "lucide-react";

import { compileJourney, resolveSpecVehicle } from "@/lib/journey/resample";
import { snapToRoads } from "@/lib/journey/mapMatch";
import { parseJourneyInput, tripToSpec } from "@/lib/journey/parse";
import type {
  CameraPreset,
  CompiledJourney,
  JourneySpec,
  MapStyleId,
  TripOption,
  VehicleKind,
} from "@/lib/journey/types";
import { exportJourneyVideo, type ExportProgress, type ExportSettings } from "@/lib/export/videoExport";
import { prewarmRoute } from "@/lib/engine/prewarm";

// Illustrative sample only. Predefined geometry keeps demo coordinates local.
const samplePoints = [
  [112.9538, -7.9207],
  [112.9513, -7.9226],
  [112.9496, -7.9245],
  [112.948, -7.925],
  [112.9452, -7.9247],
  [112.9432, -7.9256],
  [112.941, -7.9278],
  [112.9393, -7.929],
  [112.9371, -7.9293],
  [112.9355, -7.9304],
  [112.9345, -7.9331],
  [112.9334, -7.9348],
] as [number, number][];

async function prepareJourney(spec: JourneySpec): Promise<CompiledJourney> {
  if (typeof Worker === "undefined") return compileJourney(spec);
  const worker = new Worker(new URL("../lib/journey/compile.worker.ts", import.meta.url));
  try {
    return await new Promise<CompiledJourney>((resolve, reject) => {
      worker.onmessage = ({ data }) => (data.error ? reject(new Error(data.error)) : resolve(data.journey));
      worker.onerror = () => {
        try {
          resolve(compileJourney(spec));
        } catch (err) {
          reject(err);
        }
      };
      worker.postMessage(spec);
    });
  } finally {
    worker.terminate();
  }
}

export default function Editor() {
  const [dialog, setDialog] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [mapError, setMapError] = useState(false);
  const generation = useRef(0);
  const apiRef = useRef<StageApi | null>(null);
  const [ready, setReady] = useState(false);
  const [styleId, setStyleId] = useState<MapStyleId>("cinematic");
  const [world, setWorld] = useState<WorldToggles>({
    quality: "auto",
    minimap: true,
    vegetation: true,
    terrain: true,
    buildings: true,
    labels: false,
    trail: true,
  });
  const [preset, setPreset] = useState<CameraPreset>("auto");
  const [jsonText, setJsonText] = useState("");
  const [trips, setTrips] = useState<TripOption[]>([]);
  const [activeTripId, setActiveTripId] = useState<string | null>(null);
  const [parseMsg, setParseMsg] = useState<string | null>(null);
  const [vehicleOverride, setVehicleOverride] = useState<VehicleKind | "auto">("auto");
  const [followRoads, setFollowRoads] = useState(true);
  const [currentTitle, setCurrentTitle] = useState<string | null>(null);
  const [settings, setSettings] = useState<ExportSettings>({
    mode: "quality",
    aspect: "16:9",
    resolution: 1080,
    fps: 30,
    overlays: true,
    letterbox: true,
  });
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [ext, setExt] = useState<string | null>(null);
  const cancelRef = useRef(false);

  useEffect(() => {
    if (!expanded || dialog) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [expanded, dialog]);
  useEffect(
    () => () => {
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    },
    [downloadUrl],
  );

  const matchAbort = useRef<AbortController | null>(null);
  const lastSpecRef = useRef<JourneySpec | null>(null);
  const lastTripIdRef = useRef<string | null>(null);
  const geomCache = useRef(new Map<string, [number, number][]>());
  const prefetching = useRef(new Set<string>());
  const [queueInfo, setQueueInfo] = useState<{ index: number; total: number } | null>(null);
  const queueRef = useRef<TripOption[] | null>(null);
  const advanceRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!ready) return;
    const engine = apiRef.current?.engine;
    if (!engine) return;
    engine.onEnded = () => advanceRef.current();
    (window as never as Record<string, unknown>).__jvEngine = engine;
    return () => {
      engine.onEnded = null;
    };
  }, [ready]);

  const prefetchTrip = useCallback(
    (list: TripOption[], index: number) => {
      const next = list[index + 1];
      if (!next || !followRoads) return;
      if (geomCache.current.has(next.id) || prefetching.current.has(next.id)) return;
      prefetching.current.add(next.id);
      const spec = tripToSpec(next);
      snapToRoads(spec.points, resolveSpecVehicle(spec))
        .then((m) => geomCache.current.set(next.id, m.coords))
        .catch(() => {})
        .finally(() => prefetching.current.delete(next.id));
    },
    [followRoads],
  );

  const loadSpec = useCallback(
    async (inputSpec: JourneySpec, tripId: string | null, ctx?: { list: TripOption[]; index: number }) => {
      const api = apiRef.current;
      if (!api) return;
      const request = ++generation.current;
      lastSpecRef.current = inputSpec;
      lastTripIdRef.current = tripId;
      setPreparing(true);
      setParseMsg("Preparing journey…");
      setDownloadUrl(null);
      try {
        const spec: JourneySpec = {
          ...inputSpec,
          vehicle:
            vehicleOverride !== "auto" ? vehicleOverride : (inputSpec.vehicle as VehicleKind | undefined),
        };

        if (followRoads && !spec.roadGeometry && tripId && geomCache.current.has(tripId)) {
          spec.roadGeometry = geomCache.current.get(tripId);
        }

        if (followRoads && !spec.roadGeometry) {
          const veh = resolveSpecVehicle(spec);
          if (veh !== "airplane" && veh !== "train") {
            setParseMsg("Matching route to real roads…");
            matchAbort.current?.abort();
            const ctrl = new AbortController();
            matchAbort.current = ctrl;
            try {
              const m = await snapToRoads(spec.points, veh, ctrl.signal);
              spec.roadGeometry = m.coords;
              if (tripId) geomCache.current.set(tripId, m.coords);
            } catch (e) {
              if ((e as Error)?.name === "AbortError") return;
            }
            if (matchAbort.current !== ctrl) return;
          }
        }

        const journey = await prepareJourney(spec);
        if (generation.current !== request) return;
        api.loadJourney(journey, world.trail);
        setCurrentTitle(journey.title);
        setActiveTripId(tripId);
        if (ctx) {
          queueRef.current = ctx.list;
          setQueueInfo({ index: ctx.index, total: ctx.list.length });
        } else {
          queueRef.current = null;
          setQueueInfo(null);
        }
        if (ctx) prefetchTrip(ctx.list, ctx.index);

        setParseMsg("Preparing map… 0%");
        const completed = await prewarmRoute({
          map: api.map,
          engine: api.engine,
          journey,
          onProgress: (pct) => setParseMsg(`Preparing map… ${pct}%`),
        });
        if (generation.current !== request) return;
        if (!completed) {
          setParseMsg(null);
          return;
        }
        api.engine.director.reset(journey);
        api.engine.seek(0);
        setParseMsg(null);
        setTimeout(() => {
          if (generation.current !== request || api.engine.exporting || api.engine.time !== 0) return;
          api.engine.applyFrame(true);
          if (!api.engine.playing) api.engine.play();
        }, 150);
      } catch (e) {
        if (generation.current === request) setParseMsg(e instanceof Error ? e.message : String(e));
      } finally {
        if (generation.current === request) setPreparing(false);
      }
    },
    [vehicleOverride, world.trail, followRoads, prefetchTrip],
  );

  const handleTimelineTrips = useCallback(
    (res: ReturnType<typeof parseJourneyInput>) => {
      setTrips(res.trips);
      loadSpec(tripToSpec(res.trips[0]), res.trips[0].id);
    },
    [loadSpec],
  );

  const debugLoad = useCallback(
    (text: string) => {
      const res = parseJourneyInput(text);
      if (res.trips.length > 0) {
        handleTimelineTrips(res);
        return res.trips.length;
      }
      if (res.journeys.length > 0) {
        setTrips([]);
        loadSpec(res.journeys[0], null);
        return 1;
      }
      throw new Error(res.message ?? "parse failed");
    },
    [loadSpec, handleTimelineTrips],
  );

  useEffect(() => {
    (window as never as Record<string, unknown>).__jvDebugLoad = debugLoad;
  }, [debugLoad]);

  useEffect(() => {
    const api = apiRef.current;
    const journey = api?.engine.journey;
    const lastSpec = lastSpecRef.current;
    if (!api || !journey || !lastSpec) return;

    const effective =
      vehicleOverride !== "auto"
        ? vehicleOverride
        : ((lastSpec.vehicle as VehicleKind | undefined) ?? journey.vehicle);
    if (effective === journey.vehicle) return;

    const flightSwitch =
      (effective === "airplane" || effective === "train") !==
      (journey.vehicle === "airplane" || journey.vehicle === "train");

    if (flightSwitch || effective === "airplane" || journey.vehicle === "airplane") {
      loadSpec(
        lastSpec,
        lastTripIdRef.current,
        queueRef.current ? { list: queueRef.current, index: queueInfo?.index ?? 0 } : undefined,
      );
    } else {
      journey.vehicle = effective;
      api.setVehicle(effective);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicleOverride]);

  const handleJsonText = useCallback(() => {
    const res = parseJourneyInput(jsonText);
    if (res.trips.length > 0) {
      handleTimelineTrips(res);
      return;
    }
    if (res.journeys.length > 0) {
      setTrips([]);
      loadSpec(res.journeys[0], null);
      return;
    }
    setParseMsg(res.message ?? "Could not read journey JSON.");
  }, [jsonText, loadSpec, handleTimelineTrips]);

  const handleFile = useCallback(
    async (file: File) => {
      setPreparing(true);
      setParseMsg(`Reading ${file.name} (${(file.size / 1e6).toFixed(1)} MB)…`);
      try {
        const text = await file.text();
        setJsonText(text.length < 400_000 ? text : "");
        const res = parseJourneyInput(text);
        if (res.trips.length > 0) {
          handleTimelineTrips(res);
        } else if (res.journeys.length > 0) {
          setTrips([]);
          loadSpec(res.journeys[0], null);
        } else {
          setPreparing(false);
          setParseMsg(res.message ?? "Could not read file.");
        }
      } catch (e) {
        setPreparing(false);
        setParseMsg(`Failed reading file: ${e instanceof Error ? e.message : e}`);
      }
    },
    [loadSpec, handleTimelineTrips],
  );

  const playAll = useCallback(() => {
    if (!trips.length) return;
    loadSpec(tripToSpec(trips[0]), trips[0].id, { list: trips, index: 0 });
  }, [trips, loadSpec]);

  useEffect(() => {
    advanceRef.current = () => {
      const list = queueRef.current;
      if (!list || !queueInfo) return;
      const nextIdx = queueInfo.index + 1;
      if (nextIdx >= list.length) {
        queueRef.current = null;
        setQueueInfo(null);
        return;
      }
      const next = list[nextIdx];
      loadSpec(tripToSpec(next), next.id, { list, index: nextIdx });
    };
  }, [queueInfo, loadSpec]);

  const handleExport = useCallback(async () => {
    const api = apiRef.current;
    if (!api || !api.engine.journey) return;
    setParseMsg(null);
    cancelRef.current = false;
    setExporting(true);
    setProgress({ phase: "preparing", frame: 0, totalFrames: 0, pct: 0 });
    setDownloadUrl(null);
    try {
      const result = await exportJourneyVideo({
        map: api.map,
        engine: api.engine,
        journey: api.engine.journey,
        overlayRenderer: api.overlay,
        styleId,
        settings,
        onProgress: setProgress,
        cancelled: () => cancelRef.current,
      });
      const url = URL.createObjectURL(result.blob);
      setDownloadUrl(url);
      setExt(result.ext);
    } catch (e) {
      if (!(e instanceof Error && e.message === "cancelled")) {
        setParseMsg(`Export failed: ${e instanceof Error ? e.message : e}`);
      }
    } finally {
      setExporting(false);
      apiRef.current?.engine.pause();
    }
  }, [settings, styleId]);

  const busy = preparing;
  useEffect(() => {
    setDownloadUrl(null);
  }, [world, styleId, preset, vehicleOverride]);
  function sample() {
    setTrips([]);
    loadSpec(
      {
        title: "Mount Bromo",
        vehicle: "car",
        points: samplePoints.map(([lng, lat]) => ({ lng, lat })),
        roadGeometry: samplePoints,
      },
      null,
    );
  }
  return (
    <div className="studio" data-expanded={expanded}>
      <header>
        <div className="brand">
          <svg width="34" height="34" viewBox="0 0 36 36" fill="none" aria-hidden="true">
            <rect width="36" height="36" rx="10" fill="#fa602d" />
            <path
              d="M6 24 14 10l4 7 3-5 9 14H11l4-7"
              stroke="white"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          Linimasa
        </div>
        <ChevronRight />
        <span className="project">{currentTitle ?? "Untitled journey"}</span>
        <button className="primary" onClick={() => setDialog(true)} disabled={busy}>
          <ArrowDownToLine />
          Export video
        </button>
      </header>
      <div className="workspace">
        <LeftPanel
          ready={ready && !busy}
          preset={preset}
          onPreset={setPreset}
          jsonText={jsonText}
          onJsonText={setJsonText}
          onLoadJson={handleJsonText}
          onLoadFile={handleFile}
          trips={trips}
          activeTripId={activeTripId}
          onSelectTrip={(t) => loadSpec(tripToSpec(t), t.id)}
          onPlayAll={playAll}
          queueInfo={queueInfo}
          onSkipQueue={() => advanceRef.current()}
          vehicleOverride={vehicleOverride}
          onVehicleOverride={setVehicleOverride}
          followRoads={followRoads}
          onFollowRoads={setFollowRoads}
          styleId={styleId}
          onStyleId={setStyleId}
          world={world}
          onWorld={setWorld}
        />

        <main>
          <div className="preview">
            <MapStage
              styleId={styleId}
              world={world}
              preset={preset}
              onError={() => setMapError(true)}
              onReady={(api) => {
                apiRef.current = api;
                setReady(true);
                setMapError(false);
              }}
            />
            {(!currentTitle || busy || exporting) && (
              <div className="cover">
                {!busy && !exporting && !mapError && (
                  <>
                    <div className="sample-label">
                      <MonitorPlay />
                      Sample journey
                    </div>
                    <div className="caption">
                      <span>
                        <MapPin />
                        East Java, Indonesia
                      </span>
                      <h1>Mount Bromo</h1>
                      <button disabled={!ready} onClick={sample}>
                        {ready ? <Play /> : <LoaderCircle className="spin" />}
                        {ready ? "Try sample route" : "Loading map…"}
                      </button>
                    </div>
                  </>
                )}
                {busy && (
                  <div className="loading" role="status">
                    <LoaderCircle className="spin" />
                    {parseMsg}
                  </div>
                )}
                {mapError && (
                  <div className="loading">
                    Map unavailable <button onClick={() => window.location.reload()}>Retry</button>
                  </div>
                )}
              </div>
            )}
            {parseMsg && !busy && !dialog && (
              <div className="notice" role="alert">
                {parseMsg}
                <button aria-label="Dismiss" onClick={() => setParseMsg(null)}>
                  <X />
                </button>
              </div>
            )}
          </div>
          <TimelineBar
            engine={ready ? (apiRef.current?.engine ?? null) : null}
            expanded={expanded}
            sample={sample}
            busy={busy || exporting}
            toggle={() => setExpanded((v) => !v)}
          />
        </main>
      </div>
      {dialog && (
        <ExportDialog
          settings={settings}
          onSettings={(s) => {
            setSettings(s);
            setDownloadUrl(null);
          }}
          onExport={handleExport}
          onCancelExport={() => {
            cancelRef.current = true;
          }}
          onClose={() => setDialog(false)}
          exporting={exporting}
          progress={progress}
          downloadUrl={downloadUrl}
          ext={ext}
          canExport={!!currentTitle && !exporting && !busy}
          error={parseMsg?.startsWith("Export failed") ? parseMsg : null}
        />
      )}
    </div>
  );
}
