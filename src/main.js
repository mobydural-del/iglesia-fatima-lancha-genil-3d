import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

import {
  createMaterialLibrary,
  setWetness,
  setNightGlassGlow,
} from './materials/pbrTextures.js';
import { buildSanctuary } from './scene/buildSanctuary.js';
import { buildEnvironment } from './scene/buildEnvironment.js';
import { createLightingAndWeather } from './scene/lightingAndWeather.js';
import { createAmbientAudio } from './audio/ambientAudio.js';
import { createLiquidMetalHUD } from './ui/hud.js';

const container = document.getElementById('canvas-container');

// --- Renderer (Hardware-optimized default for Intel HD 5500) ---
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'default',
  preserveDrawingBuffer: true,
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(1);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.04;
renderer.outputColorSpace = THREE.SRGBColorSpace;
container.appendChild(renderer.domElement);

// --- Scene & Camera ---
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
  45,
  window.innerWidth / window.innerHeight,
  0.25,
  650
);

// Hero default framing: South-West elevated view capturing 3-arch portico, fan roof,
// white presbytery rose windows, 24.7m bell tower, and esplanade cleanly inside 720p
const DEFAULT_CAM_POS = new THREE.Vector3(-24.0, 14.5, 48.0);
const DEFAULT_CAM_TARGET = new THREE.Vector3(6.5, 7.8, 3.5);
camera.position.copy(DEFAULT_CAM_POS);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.065;
controls.target.copy(DEFAULT_CAM_TARGET);
controls.minDistance = 5.0;
controls.maxDistance = 155.0;
controls.maxPolarAngle = Math.PI * 0.488;
controls.update();

// --- Build Materials, Sanctuary, Environment & Lighting ---
const mats = createMaterialLibrary({ size: 512, anisotropy: 4 });
const sanctuary = buildSanctuary(mats);
const environment = buildEnvironment(mats);
const lighting = createLightingAndWeather(scene, renderer);
const audio = createAmbientAudio();

scene.add(sanctuary.group);
scene.add(environment.group);

// --- Guided Camera Presets ---
const CAMERA_VIEWS = {
  general: {
    pos: DEFAULT_CAM_POS.clone(),
    target: DEFAULT_CAM_TARGET.clone(),
  },
  portada: {
    pos: new THREE.Vector3(3.4, 5.2, 29.8),
    target: new THREE.Vector3(2.2, 4.6, 15.0),
  },
  abanico: {
    pos: new THREE.Vector3(-19.5, 22.0, 31.5),
    target: new THREE.Vector3(3.5, 8.2, 3.5),
  },
  presbiterio: {
    pos: new THREE.Vector3(-26.5, 11.8, 4.5),
    target: new THREE.Vector3(-2.0, 10.6, -7.8),
  },
  campanario: {
    pos: new THREE.Vector3(50.5, 16.5, 26.5),
    target: new THREE.Vector3(29.0, 12.8, 1.0),
  },
  ermita: {
    pos: new THREE.Vector3(-60.0, 5.2, 13.5),
    target: new THREE.Vector3(-36.0, 3.6, -3.0),
  },
  explanada: {
    pos: new THREE.Vector3(-22.0, 9.0, 44.0),
    target: new THREE.Vector3(5.0, 6.5, 6.0),
  },
  aerea: {
    pos: new THREE.Vector3(-42.0, 56.0, 64.0),
    target: new THREE.Vector3(4.0, 4.0, 2.0),
  },
  sierra: {
    pos: new THREE.Vector3(-42.0, 56.0, 64.0),
    target: new THREE.Vector3(4.0, 4.0, 2.0),
  },
};

for (const hs of sanctuary.hotspots) {
  if (!CAMERA_VIEWS[hs.id] && hs.cameraPos && hs.target) {
    CAMERA_VIEWS[hs.id] = {
      pos: hs.cameraPos.clone(),
      target: hs.target.clone(),
    };
  }
}

// --- Smooth Camera Flight ---
let flight = null;

function flyToCamera(id, duration = 1.3) {
  const view = CAMERA_VIEWS[id] || CAMERA_VIEWS.general;
  flight = {
    startPos: camera.position.clone(),
    endPos: view.pos.clone(),
    startTarget: controls.target.clone(),
    endTarget: view.target.clone(),
    elapsed: 0,
    duration,
  };
}

controls.addEventListener('start', () => {
  flight = null;
});

// --- Lighting / Material Synchronization ---
function syncAtmosphereToMaterials() {
  const st = lighting.getState();
  setWetness(mats, st.wetness);
  setNightGlassGlow(mats, st.nightFactor);
  environment.setNightMode(st.nightFactor);
}

// Crisp Granada golden afternoon default
const INITIAL_HOURS = 16.4;
lighting.setTimeOfDay(INITIAL_HOURS);
lighting.setWeather('clear');
lighting.setQuality('balanced');
syncAtmosphereToMaterials();

// --- Export GLB & Capture PNG ---
function exportSanctuaryGLB() {
  hud.showToast('Generando modelo .GLB...');
  const exporter = new GLTFExporter();
  exporter.parse(
    sanctuary.group,
    (result) => {
      const blob = new Blob([result], { type: 'model/gltf-binary' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'santuario-fatima-lancha-genil.glb';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      hud.showToast('Exportado: santuario-fatima-lancha-genil.glb');
    },
    (err) => {
      console.error('GLTFExporter error:', err);
      hud.showToast('Error al exportar .GLB');
    },
    { binary: true }
  );
}

function capturePNG() {
  renderer.render(scene, camera);
  const dataUrl = renderer.domElement.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `santuario-fatima-lancha-genil-${Date.now()}.png`;
  a.click();
  hud.showToast('Captura PNG guardada');
}

// --- Liquid Metal HUD ---
const hud = createLiquidMetalHUD({
  onTimeChange(hours) {
    lighting.setTimeOfDay(hours);
    syncAtmosphereToMaterials();
  },
  onWeatherChange(mode) {
    lighting.setWeather(mode);
    audio.setWeather(mode);
    syncAtmosphereToMaterials();
  },
  onCameraSelect(id) {
    flyToCamera(id);
  },
  onQualityChange(profile) {
    lighting.setQuality(profile);
    renderer.setSize(window.innerWidth, window.innerHeight);
    hud.showToast(profile === 'ultra' ? 'Modo Ultra (2048px)' : 'Modo Fluído i5 (1024px)');
  },
  onToggleAudio() {
    const enabled = audio.toggle();
    audio.setWeather(lighting.getState().weather);
    hud.setAudioState(enabled);
  },
  onRingBell() {
    if (!audio.isEnabled()) {
      audio.setEnabled(true);
      audio.setWeather(lighting.getState().weather);
      hud.setAudioState(true);
    }
    audio.ringBell();
  },
  onExportGlb() {
    exportSanctuaryGLB();
  },
  onCapturePng() {
    capturePNG();
  },
  onResetView() {
    hud.closeHotspot();
    hud.setActiveCamera('general');
    flyToCamera('general');
  },
  onHotspotClick(id) {
    const camKey = id === 'sierra' ? 'aerea' : id;
    hud.setActiveCamera(camKey);
    flyToCamera(camKey);
  },
});

hud.setTimeDisplay(INITIAL_HOURS);
hud.setActiveCamera('general');
hud.setWeatherActive('clear');
hud.setQualityActive('balanced');

// --- Resize Handler ---
window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
});

// --- Main Loop & Stats ---
let lastTime = performance.now();
let elapsedTime = 0;
let fpsFrames = 0;
let fpsAccum = 0;
let deterministicMode = false;

function stepFrame(dt, t) {
  if (flight) {
    flight.elapsed += dt;
    const u = Math.min(1, flight.elapsed / flight.duration);
    const ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    camera.position.lerpVectors(flight.startPos, flight.endPos, ease);
    controls.target.lerpVectors(flight.startTarget, flight.endTarget, ease);
    if (u >= 1) flight = null;
  }

  controls.update();
  const bellEnergy = audio.getBellEnergy();
  sanctuary.update(t, bellEnergy);
  environment.update(t);
  lighting.update(dt, t);

  renderer.render(scene, camera);

  if (!document.body.classList.contains('cinema-mode')) {
    hud.updateHotspotPositions(
      sanctuary.hotspots,
      camera,
      window.innerWidth,
      window.innerHeight
    );
  }
}

function animate(now) {
  requestAnimationFrame(animate);
  if (deterministicMode) return;

  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;
  elapsedTime += dt;

  stepFrame(dt, elapsedTime);

  fpsFrames++;
  fpsAccum += dt;
  if (fpsAccum >= 0.5) {
    const fps = fpsFrames / fpsAccum;
    hud.setStats(fps, renderer.info.render.triangles);
    fpsFrames = 0;
    fpsAccum = 0;
  }
}

requestAnimationFrame(animate);

// --- Deterministic Inspection & Cinema API ---
window.__FATIMA_APP__ = {
  scene,
  camera,
  controls,
  renderer,
  sanctuary,
  environment,
  lighting,
  mats,
  hud,
  setTime(hours) {
    lighting.setTimeOfDay(hours);
    hud.setTimeDisplay(hours);
    syncAtmosphereToMaterials();
  },
  setWeather(mode) {
    lighting.setWeather(mode);
    hud.setWeatherActive(mode);
    syncAtmosphereToMaterials();
  },
  setQuality(profile) {
    lighting.setQuality(profile);
    hud.setQualityActive(profile);
    renderer.setSize(window.innerWidth, window.innerHeight);
  },
  setCinemaMode(enabled) {
    document.body.classList.toggle('cinema-mode', Boolean(enabled));
  },
  setCameraInstant(posArr, targetArr) {
    flight = null;
    camera.position.set(posArr[0], posArr[1], posArr[2]);
    controls.target.set(targetArr[0], targetArr[1], targetArr[2]);
    controls.update();
  },
  renderDeterministicFrame(t, bellEnergy = 0) {
    deterministicMode = true;
    controls.update();
    sanctuary.update(t, bellEnergy);
    environment.update(t);
    lighting.update(1 / 30, t);
    renderer.render(scene, camera);
    if (!document.body.classList.contains('cinema-mode')) {
      hud.updateHotspotPositions(
        sanctuary.hotspots,
        camera,
        window.innerWidth,
        window.innerHeight
      );
    }
  },
  getRenderInfo() {
    return {
      triangles: renderer.info.render.triangles,
      calls: renderer.info.render.calls,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
    };
  },
};
