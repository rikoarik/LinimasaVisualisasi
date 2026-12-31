import * as THREE from "three";
import type { CompiledJourney } from "../journey/types";
import type { Map as MlMap } from "maplibre-gl";

// Decorative roadside trees, placed once per route window in local metres.
export class Scenery {
  readonly trees = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(5, 1).scale(1, 1.6, 1).translate(0, 7.5, 0),
    new THREE.MeshLambertMaterial({flatShading: true}), 96
  );
  private key = "";
  private anchor = new THREE.Vector3();
  private matrix = new THREE.Matrix4();
  private color = new THREE.Color();
  private trip?: CompiledJourney;

  constructor() {
    this.trees.frustumCulled = false;
    this.trees.visible = false;
  }

  reset() { this.key = ""; }

  update(map: MlMap, trip: CompiledJourney, index: number, lng: number, lat: number, elev: number, level: number) {
    const zoom = map.getZoom();
    this.trees.visible = level > 0 && zoom > 14 && !trip.isFlight;
    if (!this.trees.visible) return;
    const count = level === 2 && zoom > 15 ? 48 : 24;
    const center = Math.floor(index / 8) * 8;
    const key = center + "/" + count;
    if (this.trip !== trip || this.key !== key) {
      this.trip = trip;
      this.key = key;
      const origin = trip.samples[center];
      this.anchor.set(origin.lng, origin.elev, origin.lat);
      let n = 0;
      const stride = Math.max(1, Math.ceil(28 * (trip.samples.length - 1) / trip.totalMeters));
      const start = Math.max(0, center - count / 2 * stride);
      for (let i = Math.ceil(start / stride) * stride; i < Math.min(trip.samples.length, start + count * stride); i += stride) {
        const p = trip.samples[i];
        const angle = p.bearing * Math.PI / 180;
        for (const side of [-1, 1]) {
          const seed = Math.abs(Math.sin(i * 78.23 + side * 11.21));
          const offset = (34 + seed * 22) * side;
          const x = (p.lng - origin.lng) * 111320 * Math.cos(origin.lat * Math.PI / 180) + Math.cos(angle) * offset;
          const z = (origin.lat - p.lat) * 111320 + Math.sin(angle) * offset;
          const height = map.terrain ? map.queryTerrainElevation([p.lng + offset * Math.cos(angle) / (111320 * Math.cos(p.lat * Math.PI / 180)), p.lat - offset * Math.sin(angle) / 111320]) : 0;
          if (height == null) continue;
          const scale = 0.96 + seed * 0.85;
          this.matrix.makeScale(scale, scale, scale).setPosition(x, height - origin.elev, z);
          this.trees.setMatrixAt(n, this.matrix);
          this.trees.setColorAt(n++, this.color.setHSL(0.39 + seed * 0.04, 0.37, 0.12 + seed * 0.09));
        }
      }
      this.trees.count = n;
      this.trees.instanceMatrix.needsUpdate = true;
      if (this.trees.instanceColor) this.trees.instanceColor.needsUpdate = true;
    }
    this.trees.position.set((this.anchor.x - lng) * 111320 * Math.cos(this.anchor.z * Math.PI / 180),
      this.anchor.y - elev, (lat - this.anchor.z) * 111320);
  }
}
