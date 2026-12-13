/**
 * City view: the terrain region with its main city, towns, island district and farms filled in from
 * the Building Lab's generators. Streets and pads are built at once; buildings stream in over a few
 * seconds (massing first, then far / near detail around the camera).
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import GUI from 'lil-gui';
import { DEFAULT_TERRAIN, generateTerrain, heightAt, type TerrainMap } from '../terrain/generate';
import { buildTerrainScene, updateTerrainLod, type TerrainScene } from '../terrain/mesh';
import { createCityMaterials } from '../render/materials';
import { AnimationLayer } from '../render/animation';
import { HelicopterFleet } from '../render/helicopters';
import { generateCity, type CityLayout } from './layout';
import { buildStreets, type StreetScene } from './streetMesh';
import { CityChunks } from './cityChunks';
import { buildPort } from './portMesh';
import { buildAirport, type Detail } from './airportMesh';
import { buildRailway } from './railMesh';
import { buildMotorway } from './motorwayMesh';
import { TrainFleet } from './trains';
import { AirTraffic } from './airTraffic';
import { TrafficSystem } from './traffic';
import { CityLife } from './cityLife';
import { Leisure } from './leisure';
import { Drive } from './drive';
import { setTreeStyle, type TreeStyle } from '../render/treeStyle';
import { setVisualStyle, type VisualStyle } from '../render/visualStyle';
import { ToyForest } from '../render/toyForest';
import { View } from '../render/view';
import { Sky } from '../render/sky';
import { PLAN_NAMES, PLAN_TYPES } from './plans';
import { drawZoningMap, zoningLegend } from './zoningMap';

const url = new URLSearchParams(location.search);
const hideList = (url.get('hide') ?? '').split(',').filter(Boolean);
const camRaw = url.get('cam')?.split(',').map(Number);
const camParam = camRaw && camRaw.length === 6 && camRaw.every(Number.isFinite) ? camRaw : null;

// ---------------------------------------------------------------- renderer / scene

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.info.autoReset = false;
// Draw by material, and within one by kind of mesh: three.js looks the shader up again each time a
// material goes from, say, a plain mesh to an instanced one, which costs more than the draw itself.
const meshKind = (o: THREE.Object3D, g: THREE.BufferGeometry) =>
  (o instanceof THREE.InstancedMesh ? (o.instanceColor ? 2 : 1) : 0) + (o.receiveShadow ? 4 : 0) + (g.attributes.color?.itemSize === 4 ? 8 : 0);
renderer.setOpaqueSort((a, b) =>
  a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.material.id - b.material.id || meshKind(a.object, a.geometry!) - meshKind(b.object, b.geometry!) || a.z - b.z || a.id - b.id);
document.getElementById('app')!.appendChild(renderer.domElement);

const labelRenderer = new CSS2DRenderer();
labelRenderer.setSize(window.innerWidth, window.innerHeight);
labelRenderer.domElement.style.cssText = 'position:fixed;inset:0;pointer-events:none';
document.body.appendChild(labelRenderer.domElement);

const sky = new Sky();
const scene = new THREE.Scene();
scene.background = sky.horizon.clone();
scene.fog = new THREE.Fog(sky.horizon.clone(), 2200, 11000);
scene.add(sky.mesh);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.35;

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.5, 20000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.12;
controls.maxPolarAngle = Math.PI * 0.49;
controls.screenSpacePanning = false;
controls.zoomToCursor = true;
controls.minDistance = 2;
controls.maxDistance = 7000;

const hemi = new THREE.HemisphereLight('#dfeeff', '#6b7a52', 1.1);
const sun = new THREE.DirectionalLight('#fff3df', 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.05;
scene.add(hemi, sun, sun.target);

const mats = createCityMaterials();
const anim = new AnimationLayer();
const helis = new HelicopterFleet();
const trains = new TrainFleet();
const air = new AirTraffic();
const traffic = new TrafficSystem();
/** What the camera sees, for the crowds. */
const inView = new View();
/** Parts of the port, airport... that change with distance. */
let details: Detail[] = [];
let terrainLodStale = true;
const life = new CityLife();
const leisure = new Leisure();
const drive = new Drive();
const DETAILS = { waterTanks: 0.4, props: 1, cars: 0.85 };
scene.add(anim.root, helis.root, trains.root, air.root, traffic.root, life.root, leisure.root, drive.root);
const labels = new THREE.Group();
scene.add(labels);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.5, 0.35, 0.9);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// ---------------------------------------------------------------- params / GUI

type Quality = 'low' | 'balanced' | 'high';
const QUALITY: Record<Quality, { pixelRatio: number; shadow: number }> = {
  low: { pixelRatio: 1, shadow: 1024 },
  balanced: { pixelRatio: Math.min(window.devicePixelRatio, 1.25), shadow: 2048 },
  high: { pixelRatio: Math.min(window.devicePixelRatio, 2), shadow: 4096 },
};
const params = {
  seed: Number(url.get('seed')) || DEFAULT_TERRAIN.seed,
  plan: url.get('plan') ?? 'auto',
  zoning: url.get('zoning') === '1',
  night: url.get('night') === '1',
  shadows: url.get('shadows') !== '0',
  labels: url.get('labels') !== '0',
  animate: url.get('animate') !== '0',
  traffic: url.get('traffic') !== '0',
  life: url.get('life') !== '0',
  leisure: url.get('leisure') !== '0',
  trees: true,
  treeStyle: (url.get('treestyle') === 'toy' ? 'toy' : 'classic') as TreeStyle,
  /** Visual style (B6): toy (bright plastic, studs) or realistic (muted paint, no studs, classic trees). */
  style: (url.get('style') === 'realistic' ? 'realistic' : 'toy') as VisualStyle,
  quality: (url.get('quality') as Quality) || 'balanced',
  nearDist: 280,
  farDist: 750,
  sunAzimuth: 135,
  sunElevation: 40,
  /** Cloud cover, 0 (clear) .. 1 (mostly cloudy). */
  clouds: THREE.MathUtils.clamp(Number(url.get('clouds') ?? 0.45), 0, 1),
  newSeed: () => {
    params.seed = Math.floor(Math.random() * 99999) + 1;
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
    regenerate();
  },
  overview: () => flyOverview(),
  downtown: () => flySite('city', 0.32),
  towns: () => flySite('town'),
  island: () => flySite('island'),
  farms: () => flySite('farm'),
  street: () => streetView(),
  drive: () => toggleDrive(),
};
// The realistic style goes with the classic trees.
if (params.style === 'realistic') params.treeStyle = 'classic';
const gui = new GUI({ title: 'City' });
gui.add(params, 'seed', 1, 99999, 1).onFinishChange(regenerate);
gui.add(params, 'newSeed').name('🎲 New region');
gui.add(params, 'plan', { 'auto (by seed)': 'auto', ...Object.fromEntries(PLAN_TYPES.map((t) => [PLAN_NAMES[t], t])) }).name('city plan').onChange(regenerate);
gui.add(params, 'zoning').name('🗺 zoning map (M)').onChange(showZoning).listen();
gui.add(params, 'treeStyle', { 'Classic (low-poly)': 'classic', 'Toy (blocky, studded)': 'toy' }).name('🌳 tree style').onChange(applyTreeStyle).listen();
gui.add(params, 'style', { 'Toy (bright, studded)': 'toy', Realistic: 'realistic' }).name('🎨 style').onChange(applyVisualStyle);
const go = gui.addFolder('Go to');
go.add(params, 'overview').name('↺ Overview');
go.add(params, 'downtown').name('🏙 Downtown');
go.add(params, 'towns').name('🏘 Next town');
go.add(params, 'island').name('🏝 Island');
go.add(params, 'farms').name('🌾 Farmland');
go.add(params, 'street').name('🚶 Street level');
const driveButton = gui.add(params, 'drive').name('🚗 Drive a car (F)');
const view = gui.addFolder('View');
view.add(params, 'night').name('🌙 night').onChange(applyTimeOfDay);
view.add(params, 'shadows').onChange(() => {
  sun.castShadow = params.shadows;
  requestRender(true);
});
view.add(params, 'labels').onChange(() => {
  labels.visible = params.labels && !drive.active;
  requestRender();
});
view.add(params, 'animate').name('▶ animations');
view.add(params, 'traffic').name('🚗 cars and people').onChange(() => {
  traffic.root.visible = params.traffic;
  requestRender();
});
view.add(params, 'life').name('✨ screens, billboards, sky').onChange(() => {
  life.root.visible = params.life;
  requestRender();
});
view.add(params, 'leisure').name('🎡 beaches & theme parks').onChange(() => {
  leisure.root.visible = params.leisure;
  requestRender();
});
view.add(params, 'trees').onChange(() => {
  showTrees();
  requestRender(true);
});
view.add(params, 'quality', ['low', 'balanced', 'high']).onChange(applyQuality);
view.add(params, 'nearDist', 100, 600, 10).name('full detail within').onChange(() => chunks && (chunks.nearDist = params.nearDist));
view.add(params, 'farDist', 300, 2500, 50).name('facades within').onChange(() => chunks && (chunks.farDist = params.farDist));
view.add(params, 'sunAzimuth', 0, 360, 1).name('sun azimuth').onChange(() => requestRender(true));
view.add(params, 'sunElevation', 5, 85, 1).name('sun elevation').onChange(() => requestRender(true));
view.add(params, 'clouds', 0, 1, 0.05).name('☁ clouds').onChange(() => {
  sky.setClouds(params.clouds);
  requestRender();
});
sky.setClouds(params.clouds);
view.close();
const statsEl = document.createElement('div');
statsEl.style.cssText = 'padding:6px 8px;font-size:11px;opacity:.85;line-height:1.5';
gui.domElement.appendChild(statsEl);

/** Terrain forests in the chosen style (the toy forest is built the first time it's needed). */
let toyForest: ToyForest | null = null;
function showTrees(): void {
  if (!terrain || !map) return;
  const toy = params.treeStyle === 'toy';
  if (toy && !toyForest) {
    toyForest = new ToyForest(map);
    terrain.root.add(toyForest.root);
    toyForest.update(camera.position, true);
  }
  terrain.trees.visible = params.trees && !toy;
  if (toyForest) toyForest.root.visible = params.trees && toy;
  requestRender(true);
}

/** The page's address for the current region and styles. */
function urlQuery(): string {
  return `?seed=${params.seed}${params.plan !== 'auto' ? `&plan=${params.plan}` : ''}${params.treeStyle === 'toy' ? '&treestyle=toy' : ''}${params.style === 'realistic' ? '&style=realistic' : ''}`;
}

/** Switch visual style: the region is rebuilt (same seed) with the vehicles, aircraft and trees re-meshed. */
function applyVisualStyle(): void {
  setVisualStyle(params.style);
  if (params.style === 'realistic') params.treeStyle = 'classic';
  setTreeStyle(params.treeStyle);
  regenerate();
}

/** Switch tree style: forests swap at once, the city's lots re-mesh in the background (nearest first). */
function applyTreeStyle(): void {
  setTreeStyle(params.treeStyle);
  history.replaceState(null, '', urlQuery());
  chunks?.remesh();
  showTrees();
}

function applyQuality(): void {
  const q = QUALITY[params.quality] ?? QUALITY.balanced;
  renderer.setPixelRatio(q.pixelRatio);
  composer.setPixelRatio(q.pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  if (sun.shadow.mapSize.x !== q.shadow) {
    sun.shadow.mapSize.set(q.shadow, q.shadow);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
  }
  requestRender(true);
}

function applyTimeOfDay(): void {
  const night = params.night;
  sky.setNight(night);
  (scene.background as THREE.Color).copy(sky.horizon);
  (scene.fog as THREE.Fog).color.copy(sky.horizon);
  hemi.color.set(night ? '#2a3a66' : '#dfeeff');
  hemi.groundColor.set(night ? '#0b0f18' : '#6b7a52');
  hemi.intensity = night ? 0.4 : 1.1;
  sun.color.set(night ? '#9fb6ff' : '#fff3df');
  sun.intensity = night ? 0.3 : 2.6;
  scene.environmentIntensity = night ? 0.05 : 0.35;
  mats.setNight(night);
  anim.setNight(night);
  life.setNight(night);
  leisure.setNight(night);
  drive.setNight(night);
  bloom.enabled = night;
  requestRender(true);
}

// ---------------------------------------------------------------- generation

let map: TerrainMap | null = null;
let layout: CityLayout | null = null;
let terrain: TerrainScene | null = null;
let streets: THREE.Group | null = null;
let streetScene: StreetScene | null = null;
let extras: THREE.Group | null = null;
let chunks: CityChunks | null = null;
let lifeBuilt = false;
let genInfo = '';
let firstView = true;
const busy = document.getElementById('busy')!;
const zoningEl = document.getElementById('zoning')!;
const zoningCanvas = document.getElementById('zoningCanvas') as HTMLCanvasElement;
const zoningLegendEl = document.getElementById('zoningLegend')!;
function showZoning(): void {
  zoningEl.style.display = params.zoning ? 'flex' : 'none';
  if (params.zoning && map && layout) {
    drawZoningMap(zoningCanvas, map, layout);
    zoningLegendEl.innerHTML = '<b>Zoning</b>' + zoningLegend(layout);
  }
}
window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyM' || (e.target as HTMLElement | null)?.closest?.('input, select, textarea')) return;
  params.zoning = !params.zoning;
  showZoning();
});
zoningCanvas.addEventListener('click', () => {
  params.zoning = false;
  showZoning();
});
const progressEl = document.getElementById('progress')!;

/**
 * Nothing under `o` moves any more: work out its world matrices now, and leave it out of the update of every
 * matrix in the scene that each frame starts with (thousands of objects).
 */
function settleMatrices(o: THREE.Object3D): void {
  o.updateMatrixWorld(true);
  o.updateMatrixWorld = () => {};
}

function regenerate(): void {
  stopDriving();
  busy.style.display = 'block';
  setTimeout(() => {
    history.replaceState(null, '', urlQuery());
    setVisualStyle(params.style);
    const t0 = performance.now();
    // Tear down the old region.
    if (toyForest) {
      toyForest.dispose();
      toyForest = null;
    }
    if (terrain) {
      scene.remove(terrain.root);
      terrain.dispose();
    }
    if (streets) {
      streets.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
      scene.remove(streets);
    }
    if (extras) {
      extras.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
      scene.remove(extras);
    }
    if (chunks) {
      chunks.dispose();
      scene.remove(chunks.root);
    }
    anim.dispose();
    helis.dispose();
    life.dispose();
    leisure.dispose();
    lifeBuilt = false;

    map = generateTerrain({ ...DEFAULT_TERRAIN, seed: params.seed });
    const t1 = performance.now();
    layout = generateCity(map, params.plan === 'auto' ? null : params.plan);
    if (layout.trees.length) map.trees = Float32Array.from([...map.trees, ...layout.trees]);
    const t2 = performance.now();
    terrain = buildTerrainScene(map);
    terrainLodStale = true;
    terrain.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.receiveShadow = true;
    });
    showTrees();
    scene.add(terrain.root);
    streetScene = buildStreets(layout, mats);
    streets = streetScene.root;
    scene.add(streets);
    extras = new THREE.Group();
    if (layout.motorway) extras.add(buildMotorway(layout.motorway, mats, map, layout.roads, map.links));
    extras.add(buildPort(layout.port.cranes, layout.port.ships, layout.port.land, mats));
    if (layout.airport) {
      extras.add(buildAirport(layout.airport, mats));
      air.build(layout.airport, mats);
    } else air.dispose();
    if (layout.railway) {
      extras.add(buildRailway(layout.railway, mats, map, layout.roads, map.links));
      trains.build(layout.railway, mats, params.seed);
    } else trains.dispose();
    details = extras.children.flatMap((g) => (g.userData.details as Detail[] | undefined) ?? []);
    scene.add(extras);
    setTreeStyle(params.treeStyle);
    chunks = new CityChunks(mats, layout.lots, DETAILS);
    chunks.nearDist = params.nearDist;
    chunks.farDist = params.farDist;
    scene.add(chunks.root);
    // (Each chunk's group sets its own matrices as it's built.)
    for (const o of [terrain.root, streets, extras, chunks.root]) settleMatrices(o);
    // Street life: the driveway cars become the moving cars (taken out of their lots' models before
    // those are meshed), pedestrians on the sidewalks.
    traffic.build({ layout, map, chunks, mats, signals: streetScene.signals, metros: streetScene.metros, seed: params.seed });
    traffic.root.visible = params.traffic;
    // Debug: ?warm=N runs the street life N seconds on (for screenshots of traffic in full flow).
    for (let k = Number(url.get('warm') ?? 0) * 10; k > 0; k--) traffic.update(0.1);
    // Screens and billboards, the square's crowd, the blimp, birds and balloons.
    life.build({ layout, map, chunks, mats, seed: params.seed });
    life.setNight(params.night);
    life.root.visible = params.life;
    // Beaches, the pier, lighthouses and the theme parks.
    leisure.build({ layout, map, mats, seed: params.seed, details: DETAILS });
    leisure.setNight(params.night);
    leisure.root.visible = params.leisure;
    buildLabels(layout);
    const t3 = performance.now();
    genInfo = `terrain ${Math.round(t1 - t0)} ms · city plan ${Math.round(t2 - t1)} ms · meshes ${Math.round(t3 - t2)} ms<br>${PLAN_NAMES[layout.plan.type as keyof typeof PLAN_NAMES] ?? layout.plan.type} · ${layout.lots.length} lots · ${layout.roads.length} street segments`;
    if (params.zoning) showZoning();
    statsEl.innerHTML = genInfo;
    drawMinimap();
    const focus = firstView ? focusPose(url.get('focus')) : null;
    if (focus) {
      camera.position.copy(focus[0]);
      controls.target.copy(focus[1]);
    } else if (firstView && !camParam) {
      const [p, t] = overviewPose(map);
      camera.position.copy(p);
      controls.target.copy(t);
    }
    if (firstView && url.get('drive') === '1') startDriving();
    firstView = false;
    busy.style.display = 'none';
    requestRender(true);
  }, 30);
}

/** ?focus=power|airport|terminal|farm|station|townstation|bridge: start looking at that feature (handy for checking it). */
function focusPose(what: string | null): [THREE.Vector3, THREE.Vector3] | null {
  if (!what || !layout || !map) return null;
  let t: THREE.Vector3 | null = null;
  let r = 260;
  const lotAt = (pred: (l: CityLayout['lots'][number]) => boolean) => {
    const l = layout!.lots.find(pred);
    return l ? new THREE.Vector3(l.plan.w / 2, 0, l.plan.d / 2).applyMatrix4(l.matrix) : null;
  };
  if (what === 'power') t = lotAt((l) => l.plan.kind === 'power');
  else if (what === 'corner') {
    const big = layout.lots.filter((l) => l.plan.poly).sort((a, b) => b.plan.w * b.plan.d - a.plan.w * a.plan.d)[Number(url.get('n') ?? 0)];
    if (big) t = new THREE.Vector3(big.plan.w / 2, 0, big.plan.d / 2).applyMatrix4(big.matrix);
    r = 110;
  } else if (leisure.focus[what]) {
    // Beaches, pier, lighthouse, theme park, coaster, aqua park.
    const [at, dir] = leisure.focus[what];
    const d = what === 'themepark' ? 230 : what === 'lighthouse' ? 90 : what === 'coaster' ? 95 : what === 'pier' ? 120 : what === 'volley' || what === 'beachbar' ? 40 : 110;
    return [at.clone().addScaledVector(dir, d), at.clone()];
  } else if (what === 'graveyard') {
    t = lotAt((l) => l.plan.civic === 'graveyard');
    r = 70;
  } else if (what === 'supertall') {
    t = lotAt((l) => l.plan.form === 'supertall');
    if (t) t.y += 260;
    r = 1000;
  } else if (what === 'tower' || what === 'gate' || what === 'museum' || what === 'minar') {
    // The other landmarks: observation tower, triumphal gate, museum, monument tower.
    const form = { tower: 'observationTower', gate: 'monumentGate', museum: 'museum', minar: 'minar' }[what];
    t = lotAt((l) => l.plan.civic === form);
    const [lift, rr] = { tower: [110, 420], gate: [18, 120], museum: [12, 130], minar: [30, 130] }[what];
    if (t) t.y += lift;
    r = rr;
  }
  else if (what === 'port') {
    t = lotAt((l) => l.plan.kind === 'port');
    r = 520;
  }
  else if (what === 'farm') {
    t = lotAt((l) => l.plan.kind === 'farm');
    r = 420;
  } else if (what === 'airport' || what === 'terminal' || what === 'stand' || what === 'kerb' || what === 'runway') {
    const a = layout.airport;
    if (a) {
      const [s, q, rr] = what === 'terminal' ? [0, 330, 220] : what === 'stand' ? [-80, 300, 70] : what === 'kerb' ? [0, 440, 170] : what === 'runway' ? [-a.len / 2 + 300, 0, 260] : [0, 200, 700];
      t = new THREE.Vector3(a.c[0] + a.a[0] * s - a.a[1] * q, a.y + 3, a.c[1] + a.a[1] * s + a.a[0] * q);
      r = rr;
    }
  } else if (what === 'station' || what === 'townstation') {
    const st = layout.railway?.stations.find((s) => s.kind === (what === 'station' ? 'central' : 'town'));
    if (st) t = new THREE.Vector3(st.x, st.y, st.z);
    r = 150;
  } else if (what === 'square' || what === 'townsquare') {
    // Down one of the streets into the square, a little above the traffic.
    const p = what === 'square' ? life.plaza : (life.squares.find((q) => !q.main)?.at ?? null);
    if (!p) return null;
    const road = layout.roads.find((rd) => !rd.rail && (Math.hypot(rd.ax - p.x, rd.az - p.z) < 1 || Math.hypot(rd.bx - p.x, rd.bz - p.z) < 1));
    if (!road) return null;
    const far = Math.hypot(road.ax - p.x, road.az - p.z) < 1 ? [road.bx, road.bz] : [road.ax, road.az];
    const l = Math.hypot(far[0] - p.x, far[1] - p.z) || 1;
    const dx = (far[0] - p.x) / l;
    const dz = (far[1] - p.z) / l;
    const k = what === 'square' ? 1 : 0.6;
    return [new THREE.Vector3(p.x + dx * 75 * k, p.y + 16 * k, p.z + dz * 75 * k), new THREE.Vector3(p.x - dx * 20 * k, p.y + 22 * k, p.z - dz * 20 * k)];
  } else if (what === 'club' || what === 'performer') {
    const c = what === 'club' ? life.club : life.acts[Number(url.get('act') ?? 0) % Math.max(1, life.acts.length)];
    if (!c) return null;
    const side = new THREE.Vector3(-c.out.z, 0, c.out.x);
    if (what === 'performer') return [c.at.clone().addScaledVector(c.out, 7).addScaledVector(side, 1.2).setY(c.at.y + 2.8), c.at.clone().setY(c.at.y + 1)];
    return [c.at.clone().addScaledVector(c.out, 13).addScaledVector(side, 6).setY(c.at.y + 4.5), c.at.clone().setY(c.at.y + 1.8)];
  } else if (what === 'billboard' || what === 'blimp') {
    t = what === 'blimp' ? life.blimpAt() : life.billboard;
    r = what === 'blimp' ? 140 : 70;
  } else if (what === 'traffic') {
    const c = map.sites.find((st) => st.kind === 'city')!;
    t = traffic.busyJunction(c.x, c.z);
    r = 70;
  } else if (what === 'busstop') {
    const b = traffic.busStops[Number(url.get('stop') ?? 0) % Math.max(1, traffic.busStops.length)];
    if (b) {
      t = b.clone();
      r = 40;
    }
  } else if (what === 'interchange') {
    const ic = layout.motorway?.interchange;
    if (ic) {
      t = new THREE.Vector3(ic.x, ic.y, ic.z);
      r = 520;
    }
  } else if (what === 'viaduct') {
    const rw = layout.railway;
    const st = rw?.stations.find((s) => s.kind === 'central');
    if (rw && st) {
      const i = rw.cum.findIndex((c) => c > st.s + 260);
      const p = rw.line[Math.max(0, i)];
      const q = rw.line[Math.min(rw.line.length - 1, i + 3)];
      const tx = q.x - p.x;
      const tz = q.z - p.z;
      const l = Math.hypot(tx, tz) || 1;
      const g = heightAt(map, p.x, p.z);
      return [new THREE.Vector3(p.x - (tz / l) * 34 - (tx / l) * 30, g + 4, p.z + (tx / l) * 34 - (tz / l) * 30), new THREE.Vector3(p.x + (tx / l) * 25, g + 6, p.z + (tz / l) * 25)];
    }
  } else if (what === 'bridge') {
    const b = map.links.find((l) => l.kind === 'bridge');
    if (b) t = new THREE.Vector3(b.pts[0].x, b.pts[0].y, b.pts[0].z);
    r = 200;
  }
  if (!t) return null;
  const d = new THREE.Vector3(map.seaDir[0], 0, map.seaDir[1]).normalize();
  return [t.clone().add(new THREE.Vector3(d.x * r * 0.8 + d.z * r * 0.5, r * 0.55, d.z * r * 0.8 - d.x * r * 0.5)), t];
}

function buildLabels(l: CityLayout): void {
  for (const c of [...labels.children]) {
    labels.remove(c);
    (c as CSS2DObject).element.remove();
  }
  for (const lb of l.labels) {
    const el = document.createElement('div');
    el.className = `city-label ${lb.kind}`;
    el.innerHTML = lb.sub ? `${lb.text}<small>${lb.sub}</small>` : lb.text;
    const o = new CSS2DObject(el);
    o.position.set(lb.x, lb.y, lb.z);
    labels.add(o);
  }
  if (life.plaza) {
    const el = document.createElement('div');
    el.className = 'city-label landmark';
    el.textContent = 'Starlight Square';
    const o = new CSS2DObject(el);
    o.position.set(life.plaza.x, life.plaza.y + 70, life.plaza.z);
    labels.add(o);
  }
  for (const q of life.squares) {
    if (q.main) continue;
    const el = document.createElement('div');
    el.className = 'city-label landmark';
    el.textContent = 'Market Square';
    const o = new CSS2DObject(el);
    o.position.set(q.at.x, q.at.y + 40, q.at.z);
    labels.add(o);
  }
  labels.visible = params.labels && !drive.active;
}

/** Animations and helicopters, once every lot has its model. */
function buildLife(): void {
  if (!chunks || !map) return;
  const items = chunks.lots.flatMap((l) => (l.model?.animated ?? []).map((spec) => ({ spec, matrix: l.lot.matrix })));
  anim.build(items);
  anim.setNight(params.night);
  const pads = chunks.lots.flatMap((l) => (l.model?.props ?? []).filter((p) => p.kind === 'helipad').map((p) => new THREE.Vector3(p.x, p.y + 0.22, p.z).applyMatrix4(l.lot.matrix)));
  const skyline = Math.max(30, ...chunks.lots.map((l) => (l.bounds ? l.bounds.max.y : 0)));
  helis.build(pads, skyline, params.seed);
  if (layout) life.addRooftops({ layout, map, chunks, mats, seed: params.seed });
  lifeBuilt = true;
}

// ---------------------------------------------------------------- camera moves

let fly: { t: number; fromPos: THREE.Vector3; toPos: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3 } | null = null;
function flyTo(pos: THREE.Vector3, target: THREE.Vector3): void {
  stopDriving();
  fly = { t: 0, fromPos: camera.position.clone(), toPos: pos, fromT: controls.target.clone(), toT: target };
}

/** From over the sea, looking inland at the city with the towns and the mountain behind. */
function overviewPose(m: TerrainMap): [THREE.Vector3, THREE.Vector3] {
  const c = m.sites.find((s) => s.kind === 'city')!;
  const tgt = new THREE.Vector3(c.x, 20, c.z);
  const d = new THREE.Vector3(m.seaDir[0], 0.62, m.seaDir[1]).normalize();
  return [tgt.clone().addScaledVector(d, c.r * 2.4), tgt];
}
function flyOverview(): void {
  if (!map) return;
  const [p, t] = overviewPose(map);
  flyTo(p, t);
}
let townIdx = 0;
function flySite(kind: 'city' | 'town' | 'island' | 'farm', inland = 0): void {
  if (!map) return;
  const all = map.sites.filter((s) => s.kind === kind);
  if (!all.length) return;
  const s = kind === 'town' ? all[townIdx++ % all.length] : all[0];
  const tgt = new THREE.Vector3(s.x - map.seaDir[0] * s.r * inland, 0, s.z - map.seaDir[1] * s.r * inland);
  tgt.y = Math.max(0, heightAt(map, tgt.x, tgt.z)) + 10;
  const dir = new THREE.Vector3().subVectors(camera.position, controls.target).setY(0).normalize();
  if (dir.lengthSq() < 0.5) dir.set(map.seaDir[0], 0, map.seaDir[1]);
  const dist = kind === 'city' ? 650 : s.r * 1.8;
  flyTo(tgt.clone().addScaledVector(dir, dist).setY(tgt.y + dist * 0.55), tgt);
}
function streetView(): void {
  if (!layout || !layout.roads.length) return;
  // The street closest to where we're looking, at eye level, looking along it.
  let best = layout.roads[0];
  let bd = Infinity;
  for (const r of layout.roads) {
    const d = Math.hypot((r.ax + r.bx) / 2 - controls.target.x, (r.az + r.bz) / 2 - controls.target.z);
    if (d < bd && r.hw >= 4) {
      bd = d;
      best = r;
    }
  }
  const L = Math.hypot(best.bx - best.ax, best.bz - best.az);
  const dx = (best.bx - best.ax) / L;
  const dz = (best.bz - best.az) / L;
  const side = best.hw + 1.9;
  const pos = new THREE.Vector3(best.ax + dx * 6 - dz * side, best.ay + 1.85, best.az + dz * 6 + dx * side);
  flyTo(pos, pos.clone().add(new THREE.Vector3(dx * 30, 2, dz * 30)));
}

// ---------------------------------------------------------------- driving

const hintEl = document.getElementById('hint')!;
const driveHud = document.getElementById('driveHud')!;
const driveSpeed = document.getElementById('driveSpeed')!;
const driveName = document.getElementById('driveName')!;
const HINT = hintEl.textContent!;
const DRIVE_HINT = 'W / S: go / brake + reverse · A / D: steer · Space: handbrake · C: camera · V: vehicle · R: back on the road · Drag: look round · F / Esc: get out';

/** Take the wheel on the street nearest to where the camera is looking. */
function startDriving(): void {
  if (drive.active || !layout || !map || !chunks || !terrain || !streets || !extras) return;
  const c = chunks;
  const dir = new THREE.Vector3().subVectors(controls.target, camera.position);
  const ok = drive.start(
    { map, mats, traffic, trafficOn: () => params.traffic, fixed: [streets, extras, terrain.infra, ...leisure.statics], buildings: (x, z, r) => c.groupsNear(x, z, r) },
    controls.target.x, controls.target.z, dir.x, dir.z,
  );
  if (!ok) return;
  fly = null;
  followee = null;
  keys.clear();
  controls.enabled = false;
  // (Otherwise Space, the handbrake, would press the menu button again.)
  (document.activeElement as HTMLElement | null)?.blur();
  labels.visible = false;
  labelRenderer.render(scene, camera);
  // At street level the next buildings hide the rest: less detail further off, for a better frame rate.
  chunks.nearDist = Math.min(params.nearDist, 170);
  chunks.farDist = Math.min(params.farDist, 450);
  chunks.budgetMs = 5;
  tooltip.style.display = 'none';
  renderer.domElement.style.cursor = '';
  driveHud.style.display = 'block';
  hintEl.textContent = DRIVE_HINT;
  driveButton.name('🚗 Stop driving (F)');
  requestRender(true);
}

function stopDriving(): void {
  if (!drive.active) return;
  drive.stop();
  controls.enabled = true;
  camera.fov = 50;
  camera.updateProjectionMatrix();
  labels.visible = params.labels;
  if (chunks) {
    chunks.nearDist = params.nearDist;
    chunks.farDist = params.farDist;
    chunks.budgetMs = 9;
  }
  driveHud.style.display = 'none';
  hintEl.textContent = HINT;
  driveButton.name('🚗 Drive a car (F)');
  requestRender(true);
}

function toggleDrive(): void {
  if (drive.active) stopDriving();
  else startDriving();
}

window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'KeyF' && !e.repeat) toggleDrive();
  if (!drive.active) return;
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
  if (e.repeat) return;
  if (e.code === 'Escape') stopDriving();
  else if (e.code === 'KeyC') drive.nextCamera();
  else if (e.code === 'KeyV') drive.nextVehicle();
  else if (e.code === 'KeyR') drive.reset();
});

// ---------------------------------------------------------------- picking

const tooltip = document.getElementById('tooltip')!;
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let hoverEv: PointerEvent | null = null;
let downAt = { x: 0, y: 0 };
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!drive.active) hoverEv = e;
  else if (e.buttons) drive.look(e.movementX, e.movementY);
});
renderer.domElement.addEventListener('wheel', (e) => drive.active && drive.wheel(e.deltaY), { passive: true });
renderer.domElement.addEventListener('pointerdown', (e) => (downAt = { x: e.clientX, y: e.clientY }));
renderer.domElement.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4 || !chunks || drive.active) return;
  const h = pickAt(e);
  if (!h?.bounds) return;
  const b = h.bounds;
  const c = b.getCenter(new THREE.Vector3());
  const size = b.getSize(new THREE.Vector3());
  const r = Math.max(size.x, size.z, size.y) * 0.9 + 25;
  const dir = new THREE.Vector3().subVectors(camera.position, c).setY(0).normalize();
  flyTo(c.clone().addScaledVector(dir, r).setY(b.min.y + size.y * 0.6 + r * 0.45), c.clone().setY(b.min.y + Math.min(size.y * 0.4, 20)));
});
function pickAt(e: PointerEvent) {
  ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  return chunks?.pick(raycaster.ray) ?? null;
}
const KIND_NAME: Record<string, string> = { house: 'House', row: 'Row houses', midrise: 'Mid-rise', apartment: 'Apartments', retail: 'Retail', industrial: 'Industrial', civic: 'Civic', worship: 'Place of worship', hotel: 'Hotel', power: 'Power station', farm: 'Farm', tower: 'Office tower' };
function updateHover(): void {
  const e = hoverEv;
  hoverEv = null;
  if (!e) return;
  const h = pickAt(e);
  if (!h || !h.model) {
    tooltip.style.display = 'none';
    renderer.domElement.style.cursor = '';
    return;
  }
  renderer.domElement.style.cursor = 'pointer';
  const p = h.lot.plan;
  const sub = p.civic ?? p.worship ?? p.hotel ?? p.power ?? p.farm ?? p.form ?? '';
  const info = Object.entries(h.model.info)
    .slice(0, 6)
    .map(([k, v]) => `<span style="opacity:.65">${k}</span> ${v}`)
    .join('<br>');
  tooltip.innerHTML = `<b>${p.label ?? KIND_NAME[p.kind]}</b> <span style="opacity:.6">${sub} · ${h.lot.district}</span><br>${info}`;
  tooltip.style.display = 'block';
  tooltip.style.left = `${e.clientX + 14}px`;
  tooltip.style.top = `${e.clientY + 14}px`;
}

// ---------------------------------------------------------------- minimap

const mini = document.getElementById('minimap') as HTMLCanvasElement;
const mctx = mini.getContext('2d')!;
let miniBase: ImageData | null = null;
function drawMinimap(): void {
  if (!map || !terrain || !layout) return;
  const S = mini.width;
  const img = mctx.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const k = Math.round((y / (S - 1)) * (map.res - 1)) * map.res + Math.round((x / (S - 1)) * (map.res - 1));
      let r = terrain.colors[k * 3];
      let g = terrain.colors[k * 3 + 1];
      let b = terrain.colors[k * 3 + 2];
      if (map.water[k]) {
        const depth = map.water[k] === 1 ? Math.min(1, -map.heights[k] / 60) : 0.2;
        r = r * 0.25 + (0.16 - depth * 0.08) * 0.75;
        g = g * 0.25 + (0.48 - depth * 0.2) * 0.75;
        b = b * 0.25 + (0.66 - depth * 0.15) * 0.75;
      }
      const o = (y * S + x) * 4;
      img.data[o] = Math.pow(r, 1 / 2.2) * 255;
      img.data[o + 1] = Math.pow(g, 1 / 2.2) * 255;
      img.data[o + 2] = Math.pow(b, 1 / 2.2) * 255;
      img.data[o + 3] = 255;
    }
  }
  mctx.putImageData(img, 0, 0);
  const M = map;
  const px = (v: number) => ((v + M.size / 2) / M.size) * S;
  mctx.fillStyle = 'rgba(205,190,170,.95)';
  for (const p of layout.pads) {
    mctx.beginPath();
    p.pts.forEach(([x, z], i) => (i ? mctx.lineTo(px(x), px(z)) : mctx.moveTo(px(x), px(z))));
    mctx.fill();
  }
  mctx.strokeStyle = '#3b3d42';
  for (const r of layout.roads) {
    mctx.lineWidth = r.arterial ? 1.6 : 0.8;
    mctx.beginPath();
    mctx.moveTo(px(r.ax), px(r.az));
    mctx.lineTo(px(r.bx), px(r.bz));
    mctx.stroke();
  }
  for (const l of map.links) {
    mctx.strokeStyle = l.kind === 'bridge' ? '#ffd34d' : l.kind === 'motorway' ? '#e08a2c' : '#3b3d42';
    mctx.lineWidth = l.kind === 'bridge' ? 2.5 : l.kind === 'motorway' ? 3 : 1.6;
    mctx.beginPath();
    l.pts.forEach((p, i) => (i ? mctx.lineTo(px(p.x), px(p.z)) : mctx.moveTo(px(p.x), px(p.z))));
    mctx.stroke();
  }
  miniBase = mctx.getImageData(0, 0, S, S);
}
function drawMiniMarker(): void {
  if (!miniBase || !map) return;
  const S = mini.width;
  mctx.putImageData(miniBase, 0, 0);
  const px = (v: number) => ((v + map!.size / 2) / map!.size) * S;
  const tx = px(controls.target.x);
  const tz = px(controls.target.z);
  const d = new THREE.Vector3().subVectors(controls.target, camera.position).setY(0).normalize();
  mctx.fillStyle = 'rgba(255,255,255,.35)';
  mctx.strokeStyle = '#fff';
  mctx.lineWidth = 2;
  mctx.beginPath();
  mctx.moveTo(tx + d.x * 10, tz + d.z * 10);
  mctx.lineTo(tx - d.x * 6 - d.z * 6, tz - d.z * 6 + d.x * 6);
  mctx.lineTo(tx - d.x * 6 + d.z * 6, tz - d.z * 6 - d.x * 6);
  mctx.closePath();
  mctx.fill();
  mctx.stroke();
}
mini.addEventListener('click', (e) => {
  if (!map) return;
  const r = mini.getBoundingClientRect();
  const x = ((e.clientX - r.left) / r.width) * map.size - map.size / 2;
  const z = ((e.clientY - r.top) / r.height) * map.size - map.size / 2;
  if (drive.active) {
    drive.reset(x, z);
    return;
  }
  const t = new THREE.Vector3(x, Math.max(0, heightAt(map, x, z)), z);
  const dir = new THREE.Vector3().subVectors(camera.position, controls.target).setY(0).normalize();
  flyTo(t.clone().addScaledVector(dir, 450).setY(t.y + 300), t);
});

// ---------------------------------------------------------------- keyboard

const keys = new Set<string>();
window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea')) return;
  keys.add(e.code);
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());
function applyKeys(dt: number): boolean {
  if (!keys.size || drive.active) return false;
  const k = (...c: string[]) => c.some((x) => keys.has(x));
  const fwd = new THREE.Vector3().subVectors(controls.target, camera.position).setY(0).normalize();
  const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0));
  const mv = new THREE.Vector3();
  if (k('KeyW', 'ArrowUp')) mv.add(fwd);
  if (k('KeyS', 'ArrowDown')) mv.sub(fwd);
  if (k('KeyD', 'ArrowRight')) mv.add(right);
  if (k('KeyA', 'ArrowLeft')) mv.sub(right);
  const vert = (k('KeyE', 'PageUp') ? 1 : 0) - (k('KeyQ', 'PageDown') ? 1 : 0);
  if (!mv.lengthSq() && !vert) return false;
  const dist = camera.position.distanceTo(controls.target);
  const speed = THREE.MathUtils.clamp(dist * 0.9, 6, 900) * (k('ShiftLeft', 'ShiftRight') ? 3 : 1) * dt;
  if (mv.lengthSq()) mv.normalize().multiplyScalar(speed);
  mv.y = vert * speed * 0.6;
  camera.position.add(mv);
  controls.target.add(mv);
  fly = null;
  return true;
}

// ---------------------------------------------------------------- render loop

let needsRender = true;
function requestRender(shadows = false): void {
  needsRender = true;
  if (shadows) renderer.shadowMap.needsUpdate = true;
}
controls.addEventListener('change', () => requestRender());
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  labelRenderer.setSize(window.innerWidth, window.innerHeight);
  requestRender();
});

/** Sun + shadow camera follow the view: shadows only where you're looking, sized to the zoom. */
const lastShadowAt = new THREE.Vector3(1e9, 0, 0);
function placeSun(force: boolean): void {
  const dist = camera.position.distanceTo(controls.target);
  const ext = THREE.MathUtils.clamp(dist * 0.75, 90, 700);
  if (!force && lastShadowAt.distanceTo(controls.target) < ext * 0.15) return;
  lastShadowAt.copy(controls.target);
  const az = THREE.MathUtils.degToRad(params.sunAzimuth);
  const el = THREE.MathUtils.degToRad(params.sunElevation);
  const t = controls.target;
  sun.position.set(t.x + Math.cos(az) * Math.cos(el) * 900, t.y + Math.sin(el) * 900, t.z + Math.sin(az) * Math.cos(el) * 900);
  sun.target.position.copy(t);
  sun.target.updateMatrixWorld();
  const cam = sun.shadow.camera;
  cam.left = -ext;
  cam.right = ext;
  cam.top = ext;
  cam.bottom = -ext;
  cam.near = 100;
  cam.far = 1900;
  cam.updateProjectionMatrix();
  renderer.shadowMap.needsUpdate = true;
  needsRender = true;
}

let last = 0;
let frames = 0;
let fpsTime = 0;
let animAccum = 0;
const followKind = (url.get('follow') as 'car' | 'person' | 'bus' | 'truck' | 'visitor' | null) ?? null;
let followee: ReturnType<TrafficSystem['pick']> = null;
let trafficAccum = 0;
let lastTris = 0;
let lastCalls = 0;
let lastSunKey = '';
renderer.setAnimationLoop((time: number) => {
  const now = time;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  let moving = false;
  if (fly) {
    fly.t = Math.min(1, fly.t + dt * 0.8);
    const e = fly.t < 0.5 ? 2 * fly.t * fly.t : 1 - Math.pow(-2 * fly.t + 2, 2) / 2;
    camera.position.lerpVectors(fly.fromPos, fly.toPos, e);
    controls.target.lerpVectors(fly.fromT, fly.toT, e);
    if (fly.t >= 1) fly = null;
    moving = true;
  }
  if (applyKeys(dt)) moving = true;
  if (drive.active) {
    drive.update(dt, (...codes) => codes.some((c) => keys.has(c)));
    drive.camera(camera, controls.target, dt);
    driveSpeed.textContent = String(Math.round(Math.abs(drive.speed) * 3.6));
    driveName.textContent = drive.vehicleName;
    moving = true;
  } else if (map) {
    const g = Math.max(0, heightAt(map, camera.position.x, camera.position.z)) + 1.5;
    if (camera.position.y < g) camera.position.y = g;
  }
  if (!drive.active && controls.update()) moving = true;
  if (moving) needsRender = true;

  // Stream buildings in.
  if (chunks) {
    if (chunks.pump(camera.position)) requestRender(true);
    if (!chunks.ready) {
      progressEl.style.display = 'block';
      progressEl.textContent = `Building the city… ${Math.round(chunks.progress * 100)}%`;
    } else {
      progressEl.style.display = 'none';
      if (!lifeBuilt) buildLife();
    }
  }
  // Terrain detail by distance: while moving, and once after each build (chunks start at the middle level).
  if (terrain && (moving || terrainLodStale)) {
    terrainLodStale = false;
    if (updateTerrainLod(terrain, camera.position, 700, 2400)) needsRender = true;
    // High up nothing is close: a further near plane, so that roads don't flicker into the ground far below.
    const up = map ? camera.position.y - Math.max(0, heightAt(map, camera.position.x, camera.position.z)) : 0;
    const near = Math.max(0.5, Math.min(40, (up - 100) * 0.02));
    if (Math.abs(near - camera.near) > camera.near * 0.1) {
      camera.near = near;
      camera.updateProjectionMatrix();
      needsRender = true;
    }
  }
  if (toyForest && toyForest.root.visible && toyForest.update(camera.position)) requestRender(true);
  // Street furniture only near the camera.
  if (streetScene && (moving || needsRender)) {
    const cam = new THREE.Vector3(camera.position.x, 0, camera.position.z);
    for (const f of streetScene.furniture) f.group.visible = f.centre.distanceTo(cam) < (drive.active ? 340 : 520);
    for (const d of details) {
      d.near.visible = d.centre.distanceTo(camera.position) < d.dist;
      d.far.visible = !d.near.visible;
    }
  }
  const sunKey = `${params.sunAzimuth},${params.sunElevation}`;
  if (sunKey !== lastSunKey) {
    // The sun by day and the moon by night stand where the light comes from, but no higher than 22°:
    // the camera never looks above the horizon by more than half its field of view.
    const az = THREE.MathUtils.degToRad(params.sunAzimuth);
    const el = THREE.MathUtils.degToRad(Math.min(params.sunElevation, 22));
    sky.setLight(new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)));
  }
  placeSun(sunKey !== lastSunKey);
  lastSunKey = sunKey;
  if (params.animate && anim.count + helis.count + trains.count + air.count + traffic.count.cars + traffic.count.peds + life.count + leisure.count > 0) {
    anim.update(dt);
    inView.set(camera);
    if (params.life) life.update(dt, camera.position, inView);
    if (params.leisure) leisure.update(dt, camera.position, inView);
    helis.update(dt);
    trains.update(dt);
    air.update(dt);
    // Street life (the heaviest of the animations) and, with nothing else moving, the picture: up to 30
    // times a second. What's left over counts towards the next time, so it really comes to 30.
    trafficAccum += dt;
    animAccum += dt;
    if (animAccum >= 1 / 30 - 0.002) {
      animAccum = Math.min(1 / 30, Math.max(0, animAccum - 1 / 30));
      if (params.traffic) traffic.update(trafficAccum, camera.position, inView);
      trafficAccum = 0;
      needsRender = true;
    }
  } else if (needsRender && map) {
    // Standing still: only who's in view changes.
    inView.set(camera);
    if (params.life) life.update(0, camera.position, inView);
    if (params.leisure) leisure.update(0, camera.position, inView);
    if (params.traffic) traffic.draw(inView);
  }
  // ?follow=car|person: the camera chases the nearest car on the move (or person walking).
  if (followKind && params.traffic && !drive.active) {
    if (!followee || !followee.active()) followee = traffic.pick(followKind, controls.target.x, controls.target.z);
    if (followee) {
      const f = followee;
      const back = followKind === 'person' ? 7 : 18;
      const up = followKind === 'person' ? 3.2 : 7.5;
      const want = new THREE.Vector3(f.x - f.hx * back, f.y + up, f.z - f.hz * back);
      camera.position.lerp(want, Math.min(1, dt * 3));
      controls.target.lerp(new THREE.Vector3(f.x, f.y + 1.2, f.z), Math.min(1, dt * 5));
      needsRender = true;
    }
  }
  updateHover();
  // Debug: ?hide=terrain,streets,chunks,anim,helis,trees,water hides layers (for diagnosing artefacts).
  for (const h of hideList) {
    if (h === 'terrain' && terrain) terrain.root.visible = false;
    if (h === 'streets' && streets) streets.visible = false;
    if (h === 'chunks' && chunks) chunks.root.visible = false;
    if (h === 'anim') anim.root.visible = false;
    if (h === 'helis') helis.root.visible = false;
    if (h === 'air') air.root.visible = false;
    if (h === 'life') life.root.visible = false;
    if (h === 'leisure') leisure.root.visible = false;
    if (h === 'trees' && terrain) {
      terrain.trees.visible = false;
      if (toyForest) toyForest.root.visible = false;
    }
    if (h === 'water' && terrain) terrain.water.visible = false;
    if (h === 'sky') sky.mesh.visible = false;
  }
  if (needsRender) {
    needsRender = false;
    renderer.info.reset();
    composer.render();
    if (labels.visible || !drive.active) labelRenderer.render(scene, camera);
    lastTris = renderer.info.render.triangles;
    lastCalls = renderer.info.render.calls;
    drawMiniMarker();
    frames++;
  }
  fpsTime += dt;
  if (fpsTime >= 1) {
    const s = chunks?.stats();
    statsEl.innerHTML = `${genInfo}<br>${s ? `${s.chunks} chunks · near ${s.levels[0]} / far ${s.levels[1]} / massing ${s.levels[2]}` : ''}<br>${frames ? Math.round(frames / fpsTime) + ' fps' : 'idle'} · ${lastCalls} draw calls · ${(lastTris / 1000).toFixed(0)}k tris${anim.count ? ` · ${anim.count} animated` : ''}${helis.count ? ` · ${helis.count} helicopters` : ''} · ${traffic.count.cars} cars · ${traffic.count.peds} people`;
    frames = 0;
    fpsTime = 0;
  }
});

if (camParam) {
  camera.position.set(camParam[0], camParam[1], camParam[2]);
  controls.target.set(camParam[3], camParam[4], camParam[5]);
}
applyQuality();
applyTimeOfDay();
regenerate();
