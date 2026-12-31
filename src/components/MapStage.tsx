"use client";

import { useEffect, useRef } from "react";
import type { Map as MlMap, StyleSpecification } from "maplibre-gl";
import maplibregl from "maplibre-gl";
import * as THREE from "three";
import type { CameraPreset, CompiledJourney, MapStyleId, VehicleKind } from "@/lib/journey/types";
import { JourneyEngine } from "@/lib/engine/JourneyEngine";
import { RouteLayers } from "@/lib/engine/routeLayers";
import { OverlayRenderer } from "@/lib/engine/overlayRenderer";
import {
  addBuildingsLayer,
  applySky,
  resolveStyle,
  setBuildingsEnabled,
  setGlobe,
  setLabelsEnabled,
  setTerrainEnabled,
} from "@/lib/engine/mapSetup";
import { VehicleLayer } from "@/lib/three/vehicleLayer";

import { PreviewQuality, type Quality } from "@/lib/engine/quality";

export interface WorldToggles {
  quality: Quality;
  vegetation: boolean;
  minimap: boolean;
  terrain: boolean;
  buildings: boolean;
  labels: boolean;
  trail: boolean;
}

export interface StageApi {
  map: MlMap;
  engine: JourneyEngine;
  routeLayers: RouteLayers;
  overlay: OverlayRenderer;
  loadJourney(journey: CompiledJourney, trail: boolean): void;
  setVehicle(kind: VehicleKind): void;
}

interface Props {
  styleId: MapStyleId;
  world: WorldToggles;
  preset: CameraPreset;
  onReady: (api: StageApi) => void;
  onError: () => void;
}

const SKY_KEY_FOR_STYLE: Record<MapStyleId, string> = {
  cinematic: "cinematic",
  light: "light",
  dark: "dark",
  minimal: "light",
  bright: "light",
  satellite: "satellite",
};

export default function MapStage({ styleId, world, preset, onReady, onError }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const engineRef = useRef<JourneyEngine | null>(null);
  const vehicleLayerRef = useRef<VehicleLayer | null>(null);
  const routeLayersRef = useRef<RouteLayers | null>(null);
  const overlayRef = useRef<OverlayRenderer>(new OverlayRenderer());
  const journeyRef = useRef<CompiledJourney | null>(null);
  const styleRef = useRef(styleId);
  const worldRef = useRef(world);
  const quality = useRef(new PreviewQuality());
  const syncQuality = useRef<() => void>(() => {});
  const readyRef = useRef(onReady);

  styleRef.current = styleId;
  worldRef.current = world;
  readyRef.current = onReady;

  useEffect(() => {
    if (!containerRef.current) return;
    let disposed = false;

    const engine = new JourneyEngine();
    engineRef.current = engine;
    const vehicleLayer = new VehicleLayer();
    vehicleLayerRef.current = vehicleLayer;

    engine.setFrameCallback(({ sample, idx, bankDeg, pitch, fraction, lift }) => {
      const vl = vehicleLayerRef.current;
      if (!vl || !engine.journey) return;
      vl.setPose({
        lng: sample.lng,
        lat: sample.lat,
        elev: sample.elev,
        bearing: sample.bearing,
        bank: bankDeg,
        pitch,
        distance: sample.dist,
        index: idx,
        journey: engine.journey,
        lift,
        speed: sample.speed,
        visible: true,
      });
      routeLayersRef.current?.updateProgress(idx, fraction);
    });

    const drawOverlay = () => {
      const map = mapRef.current;
      const canvas = canvasRef.current;
      if (!map || !canvas || disposed || engine.exporting) return;
      const rect = containerRef.current!.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, [1, 1.25, 2][quality.current.level]);
      const w = Math.max(2, Math.round(rect.width));
      const h = Math.max(2, Math.round(rect.height));
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      overlayRef.current.draw(ctx, w, h, engine.getHud(), journeyRef.current, map, styleRef.current, {
        overlays: true,
        letterbox: false,
        trail: worldRef.current.trail,
      });
      ctx.restore();
    };

    (async () => {
      let selected = styleRef.current;
      let style = await resolveStyle(selected);
      while (!disposed && selected !== styleRef.current) {
        selected = styleRef.current;
        style = await resolveStyle(selected);
      }
      if (disposed || !containerRef.current) return;
      const map = new maplibregl.Map({
        container: containerRef.current,
        style: style as string | StyleSpecification,
        center: [110, -4],
        zoom: 4.2,
        pitch: 30,
        bearing: 0,
        maxPitch: 85,
        attributionControl: { compact: true },
        fadeDuration: 0,
        canvasContextAttributes: {
          antialias: worldRef.current.quality !== "low" && navigator.hardwareConcurrency >= 6,
          preserveDrawingBuffer: false,
        },
      });
      mapRef.current = map;
      engine.map = map;
      routeLayersRef.current = new RouteLayers(map);
      quality.current.select(worldRef.current.quality);
      syncQuality.current = () => {
        const level = engine.exporting ? 2 : quality.current.level;
        const prefs = worldRef.current;
        engine.lowPower = level === 0;
        const terrain = prefs.terrain && level > 0;
        if (map.getStyle() && !!map.getTerrain() !== terrain) {
          setTerrainEnabled(map, terrain);
          engine.invalidateElevation();
          if (!engine.playing) engine.applyFrame(true);
        }
        if (!engine.exporting) {
          const ratio = Math.min(window.devicePixelRatio || 1, [0.85, 1.25, 1.5][level]);
          if (map.getPixelRatio() !== ratio) map.setPixelRatio(ratio);
        }
        overlayRef.current.showMinimap = prefs.minimap;
        overlayRef.current.vignette = level > 0;
        vehicleLayer.configure(styleRef.current, level, prefs.vegetation);
        if (map.getLayer("jv-buildings")) map.setLayerZoomRange("jv-buildings", [16, 14, 13][level], 24);
        if (map.getLayer("jv-route-glow"))
          map.setPaintProperty("jv-route-glow", "line-opacity", [0, 0.36, 0.55][level]);
      };
      engine.onTiming = (ms) => {
        if (worldRef.current.quality === "auto" && quality.current.observe(ms)) syncQuality.current();
      };
      engine.onExportChange = () => syncQuality.current();
      map.on("load", () => {
        applyWorldToMap(map, styleRef.current, worldRef.current, journeyRef.current?.isFlight ?? false);
        vehicleLayer.attach(map);
        syncQuality.current();
        readyRef.current({
          map,
          engine,
          routeLayers: routeLayersRef.current!,
          overlay: overlayRef.current,
          loadJourney(journey, trail) {
            journeyRef.current = journey;
            vehicleLayer.setVehicle(journey.vehicle);
            routeLayersRef.current!.install(journey, styleRef.current, trail);
            setGlobe(map, journey.isFlight);
            syncQuality.current();
            engine.load(journey);
          },
          setVehicle(kind) {
            vehicleLayer.setVehicle(kind);
            if (journeyRef.current) journeyRef.current.vehicle = kind;
            engine.applyFrame(true);
          },
        });
        const w = window as never as Record<string, unknown>;
        w.__jvVL = vehicleLayer;
        w.__jvTHREE = THREE;
        w.__jvMerc = maplibregl.MercatorCoordinate;
        w.__jvMapReady = true;
      });

      map.on("style.load", () => {
        applyWorldToMap(map, styleRef.current, worldRef.current, journeyRef.current?.isFlight ?? false);
        if (journeyRef.current && routeLayersRef.current) {
          routeLayersRef.current.install(journeyRef.current, styleRef.current, worldRef.current.trail);
        }
        syncQuality.current();
        engine.invalidateElevation();
        engine.applyFrame(true);
      });

      map.on("render", drawOverlay);
      window.addEventListener("resize", drawOverlay);
    })().catch(() => {
      if (!disposed) onError();
    });

    return () => {
      disposed = true;
      window.removeEventListener("resize", drawOverlay);
      engine.pause();
      vehicleLayer.detach();
      engine.setFrameCallback(null);
      try {
        mapRef.current?.remove();
      } catch {}
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getStyle()) return;
    (async () => {
      const style = await resolveStyle(styleId);
      if (styleId === styleRef.current && mapRef.current === map)
        map.setStyle(style as string | StyleSpecification);
    })();
  }, [styleId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getStyle()) return;
    syncQuality.current();
    setBuildingsEnabled(map, world.buildings);
    setLabelsEnabled(map, world.labels);
    routeLayersRef.current?.setVisible(world.trail);
  }, [world.terrain, world.buildings, world.labels, world.trail]);

  useEffect(() => {
    quality.current.select(world.quality);
    syncQuality.current();
  }, [world.quality]);

  useEffect(() => {
    syncQuality.current();
  }, [world.minimap, world.vegetation]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.director.preset = preset;
    if (!engine.playing) engine.applyFrame(true);
  }, [preset]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0a0e17]">
      <div ref={containerRef} className="absolute inset-0" />
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />
    </div>
  );
}

function applyWorldToMap(map: MlMap, styleId: MapStyleId, world: WorldToggles, isFlight: boolean) {
  applySky(map, SKY_KEY_FOR_STYLE[styleId]);
  if (world.terrain && world.quality !== "low" && !map.getTerrain()) setTerrainEnabled(map, true);
  addBuildingsLayer(map, world.buildings);
  setLabelsEnabled(map, world.labels);
  setGlobe(map, isFlight);
}
