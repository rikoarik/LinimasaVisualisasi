import type { CustomLayerInterface, Map as MlMap } from "maplibre-gl";
import { Scenery } from "./scenery";
import type { CompiledJourney, MapStyleId } from "../journey/types";
import * as THREE from "three";
import type { VehicleKind } from "../journey/types";
import { buildVehicle, type VehicleModel } from "./vehicles";

export interface VehiclePose {
  lng: number;
  lat: number;
  elev: number;
  bearing: number;
  bank: number;
  pitch: number;
  speed: number;
  distance: number;
  lift: number;
  index: number;
  journey: CompiledJourney;
  visible: boolean;
}

function contactShadow() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "rgba(7,13,19,.8)");
  gradient.addColorStop(0.52, "rgba(7,13,19,.53)");
  gradient.addColorStop(1, "rgba(7,13,19,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false }));
}

export class VehicleLayer {
  private map: MlMap | null = null;
  private layer: CustomLayerInterface | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private camera = new THREE.Camera();
  private scene = new THREE.Scene();
  private model: VehicleModel | null = null;
  private pose: VehiclePose | null = null;
  private matrix = new THREE.Matrix4();
  private shadow = contactShadow();
  private scenery = new Scenery();
  private sun = new THREE.DirectionalLight();
  private sky = new THREE.HemisphereLight();
  level = 1;
  vegetation = true;

  configure(style: MapStyleId, level: number, vegetation: boolean) {
    this.level = level;
    this.vegetation = vegetation;
    this.scenery.reset();
    const dusk = style === "cinematic", night = style === "dark";
    this.sun.color.setHex(night ? 0xaac7ff : dusk ? 0xffc482 : 0xfff4de);
    this.sun.intensity = night ? 1.1 : 2.6;
    this.sun.position.set(-40, dusk ? 24 : 85, 25);
    this.sky.color.setHex(night ? 0x97afff : 0xddefff);
    this.sky.groundColor.setHex(0x75685e);
    this.sky.intensity = night ? 0.85 : 1.65;
    this.map?.triggerRepaint();
  }

  kind: VehicleKind = "car";

  attach(map: MlMap) {
    if (this.layer) return;
    this.map = map;

    const self = this;
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.4));
    this.scene.add(this.sun, this.sky, this.shadow, this.scenery.trees);
    const fill = new THREE.DirectionalLight(0xcfe0ff, 0.6);
    fill.position.set(50, 40, -60).normalize();
    this.scene.add(fill);

    this.layer = {
      id: "jv-vehicle",
      type: "custom",
      renderingMode: "3d",
      onAdd(_map, gl) {
        self.renderer ??= new THREE.WebGLRenderer({
          canvas: _map.getCanvas(),
          context: gl,
          antialias: true,
        });
        self.renderer.autoClear = false;
      },
      render(_gl, args) {
        if (!self.renderer || !self.pose || !self.pose.visible || !self.model) return;
        if (!self.map) return;
        const map = self.map;
        const p = self.pose;
        const zoom = map.getZoom();
        const boost = Math.min(280, 1.6 * 2 ** (Math.max(0, 16.8 - zoom) * 0.77));
        const scale = boost * self.model.displayScale;
        self.model.group.scale.setScalar(scale);
        const length = self.model.lengthMeters * scale;
        self.shadow.scale.set(length * (self.kind === "walking" ? 1.4 : 0.78), 1, length * 1.4);
        self.shadow.visible = p.lift < 5;
        self.shadow.material.opacity = (1 - p.lift / 5) * (self.level === 0 ? 0.6 : 1);
        self.scenery.update(map, p.journey, p.index, p.lng, p.lat, p.elev + p.lift, self.vegetation ? self.level : 0);
        self.matrix.fromArray(map.transform.getMatrixForModel([p.lng, p.lat], p.elev + p.lift));
        self.camera.projectionMatrix.fromArray(args.defaultProjectionData.mainMatrix).multiply(self.matrix);
        // Preserve MapLibre projection while supplying a local eye for PBR highlights.
        const pitch = THREE.MathUtils.degToRad(map.getPitch());
        const yaw = THREE.MathUtils.degToRad(map.getBearing());
        self.camera.position.set(-Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), Math.cos(yaw) * Math.sin(pitch)).multiplyScalar(10 * length);
        self.camera.updateMatrixWorld();
        self.camera.projectionMatrix.multiply(self.camera.matrixWorld);
        self.renderer.resetState();
        self.renderer.render(self.scene, self.camera);
      },
    };

    map.on("style.load", () => {
      if (this.map && !this.map.getLayer("jv-vehicle")) {
        try {
          this.map.addLayer(this.layer!);
        } catch {}
      }
    });
    try {
      map.addLayer(this.layer);
    } catch {}
  }

  setVehicle(kind: VehicleKind) {
    if (this.kind === kind && this.model) return;
    this.kind = kind;
    if (this.model) {
      this.scene.remove(this.model.group);
      disposeGroup(this.model.group);
    }
    this.model = buildVehicle(kind);
    this.scene.add(this.model.group);
    if (this.map && this.layer && !this.map.getLayer("jv-vehicle")) {
      try {
        this.map.addLayer(this.layer);
      } catch {}
    }
  }

  setPose(pose: VehiclePose) {
    this.pose = pose;
    const model = this.model;
    if (!model) return;
    model.group.visible = pose.visible;
    if (!pose.visible) return;

    const rad = Math.PI / 180;
    model.group.rotation.set(pose.pitch * rad, -pose.bearing * rad, pose.bank * rad, "YXZ");
    this.shadow.rotation.set(pose.pitch * rad, -pose.bearing * rad, 0, "YXZ");
    this.shadow.position.y = 0.12;
    const phase = pose.distance * 2 * Math.PI / 1.48;
    const bounce = model.wheels.length ? 0.014 * Math.sin(pose.distance * 0.74) * Math.min(1, pose.speed / 4) : 0;
    model.group.position.y = bounce * model.displayScale;
    for (const w of model.wheels) w.rotation.x = -pose.distance / w.userData.radius;
    const walk = model.group.userData.walkParts as
      | { legs: THREE.Object3D[]; arms: THREE.Object3D[] }
      | undefined;
    if (walk) {
      walk.legs[0].rotation.x = Math.sin(phase) * 0.55;
      walk.legs[1].rotation.x = -Math.sin(phase) * 0.55;
      walk.arms[0].rotation.x = 0.2 - Math.sin(phase) * 0.4;
      walk.arms[1].rotation.x = 0.2 + Math.sin(phase) * 0.4;
      model.group.position.y = Math.abs(Math.sin(phase)) * 0.05;
    }
  }

  detach() {
    if (this.model) disposeGroup(this.model.group);
    this.shadow.material.map?.dispose();
    this.shadow.geometry.dispose();
    this.shadow.material.dispose();
    const trees = this.scenery.trees;
    trees.geometry.dispose();
    trees.material.dispose();
    trees.dispose();
    this.renderer?.dispose();
    if (this.layer && this.map && this.map.getLayer("jv-vehicle")) {
      this.map.removeLayer("jv-vehicle");
    }
  }
}

function disposeGroup(group: THREE.Group) {
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else if (mat) mat.dispose();
  });
}
