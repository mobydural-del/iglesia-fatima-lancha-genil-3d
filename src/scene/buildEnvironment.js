import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import siteData from '../data/site_data.json' with { type: 'json' };

const { elevation, neighbors, roads, pitches } = siteData;

// ============================================================================
// Deterministic PRNG & Math Helpers
// ============================================================================
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function signedBoxDist(x, z, minX, maxX, minZ, maxZ) {
  const dx = Math.max(minX - x, 0, x - maxX);
  const dz = Math.max(minZ - z, 0, z - maxZ);
  return Math.hypot(dx, dz);
}

// ============================================================================
// Safe BufferGeometry Normalization & Merging (Intel HD 5500 Optimization)
// ============================================================================
function normalizeGeometry(geom) {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  if (!g.getAttribute('normal')) {
    g.computeVertexNormals();
  }
  const pos = g.getAttribute('position');
  if (!g.getAttribute('uv')) {
    const uvs = new Float32Array(pos.count * 2);
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }
  // Keep only standard attributes so mergeGeometries never fails on mismatched attributes
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') {
      g.deleteAttribute(name);
    }
  }
  return g;
}

function safeMerge(geoms) {
  if (!geoms || geoms.length === 0) return null;
  const normalized = [];
  for (let i = 0; i < geoms.length; i++) {
    if (geoms[i]) normalized.push(normalizeGeometry(geoms[i]));
  }
  if (normalized.length === 0) return null;
  const merged = mergeGeometries(normalized, false);
  for (let i = 0; i < normalized.length; i++) normalized[i].dispose();
  return merged;
}

function createMergedMesh(geoms, material, { castShadow = false, receiveShadow = true, name = '' } = {}) {
  const merged = safeMerge(geoms);
  if (!merged) return null;
  const mesh = new THREE.Mesh(merged, material);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  if (name) mesh.name = name;
  return mesh;
}

// ============================================================================
// Sports Court Geometry Frame (exact from site_data.pitches[0])
// ============================================================================
const pitchPts = (pitches && pitches[0] && pitches[0].pts) || [
  [-5.34, 51.94],
  [10.49, 89.34],
  [28.84, 81.62],
  [13.01, 44.21],
];
const COURT_CX = (pitchPts[0][0] + pitchPts[1][0] + pitchPts[2][0] + pitchPts[3][0]) * 0.25;
const COURT_CZ = (pitchPts[0][1] + pitchPts[1][1] + pitchPts[2][1] + pitchPts[3][1]) * 0.25;
const COURT_UX = pitchPts[3][0] - pitchPts[0][0];
const COURT_UZ = pitchPts[3][1] - pitchPts[0][1];
const COURT_W = Math.hypot(COURT_UX, COURT_UZ);
const COURT_VX = pitchPts[1][0] - pitchPts[0][0];
const COURT_VZ = pitchPts[1][1] - pitchPts[0][1];
const COURT_L = Math.hypot(COURT_VX, COURT_VZ);
const COURT_YAW = -Math.atan2(COURT_UZ, COURT_UX);
const COURT_COS = Math.cos(COURT_YAW);
const COURT_SIN = Math.sin(COURT_YAW);
const COURT_LEVEL_Y = -6.5;

function worldToCourtLocal(x, z) {
  const dx = x - COURT_CX;
  const dz = z - COURT_CZ;
  // Inverse rotation of Y-axis rotation by COURT_YAW
  const lx = dx * COURT_COS - dz * COURT_SIN;
  const lz = dx * COURT_SIN + dz * COURT_COS;
  return [lx, lz];
}

// ============================================================================
// Real Cerro del Sol Sloped Terrain + Terraces + Sierra Nevada Foothills
// ============================================================================
function sampleDemOffset(x, z) {
  const gridN = elevation.gridN || 7;
  const halfSpan = elevation.span || 150.0;
  const centerElev = elevation.centerElev ?? 777.0;
  const elevs = elevation.elevations;

  const u = clamp((x + halfSpan) / (2 * halfSpan), 0, 1) * (gridN - 1);
  const v = clamp((z + halfSpan) / (2 * halfSpan), 0, 1) * (gridN - 1);

  const i0 = Math.floor(u);
  const j0 = Math.floor(v);
  const i1 = Math.min(gridN - 1, i0 + 1);
  const j1 = Math.min(gridN - 1, j0 + 1);
  const fx = u - i0;
  const fz = v - j0;

  const e00 = elevs[j0 * gridN + i0];
  const e10 = elevs[j0 * gridN + i1];
  const e01 = elevs[j1 * gridN + i0];
  const e11 = elevs[j1 * gridN + i1];

  const top = e00 * (1 - fx) + e10 * fx;
  const bot = e01 * (1 - fx) + e11 * fx;
  return top * (1 - fz) + bot * fz - centerElev;
}

export function terrainHeight(x, z) {
  const r = Math.hypot(x, z);
  let y = sampleDemOffset(x, z);

  // Gentle westward hillside slope around the Mirador & 1947 Ermita ruins (wiki_02.jpg)
  const westSlopeMask = smoothstep(-20, -45, x) * (1 - smoothstep(22, 65, Math.abs(z)));
  y -= westSlopeMask * 1.9;

  // Subtle organic micro-relief outside terraced zones
  const micro =
    0.28 * Math.sin(x * 0.045 + 0.4) * Math.cos(z * 0.052 - 0.3) +
    0.16 * Math.sin((x + z) * 0.09);
  y += micro * smoothstep(28, 65, r);

  // Outer Cerro del Sol / Sierra Nevada mountain ridges beyond r > 155m (gentle, max +34m)
  if (r > 155) {
    const ridgeT = smoothstep(155, 215, r);
    // Gentle ridges to East, Northeast & Southeast (Cerro del Sol & Sierra Nevada foothills)
    const eastNorthWeight = clamp((x * 0.72 - z * 0.58) / Math.max(1, r) + 0.38, 0, 1);
    const northWeight = clamp((-z / Math.max(1, r)) * 0.65 + 0.35, 0, 1);
    const ridgeWave =
      0.55 +
      0.28 * Math.sin(x * 0.024 + z * 0.019) +
      0.17 * Math.cos(x * 0.046 - z * 0.039);
    const eastRidgeBoost = (10 + 18 * ridgeWave) * eastNorthWeight;
    const northCerroBoost = (5 + 9 * ridgeWave) * northWeight * (1 - eastNorthWeight * 0.5);
    // Distant valley rim hills in the far S/SW so no flat edge is ever visible
    const farRimBoost = smoothstep(175, 212, r) * (10 + 8 * ridgeWave);
    const totalBoost = Math.min(34, Math.max(eastRidgeBoost + northCerroBoost, farRimBoost));
    y += ridgeT * totalBoost;
  }

  // Smoothly flatten Sanctuary platform footprint: x in [-18, +38], z in [-22, +24] -> y = -0.15
  const dPlat = signedBoxDist(x, z, -18, 38, -22, 24);
  if (dPlat <= 0) {
    return -0.15;
  }

  // South ceremonial stair & esplanade retaining transition (z in [24, 46], x in [-18, +38])
  const blendDist = z > 24 && x > -22 && x < 42 ? 22 : 16;
  const platBlend = smoothstep(0, blendDist, dPlat);

  // Sports court terraced platform (exact rotated footprint + 2.2m apron)
  const [clx, clz] = worldToCourtLocal(x, z);
  const dCourt = signedBoxDist(
    clx,
    clz,
    -COURT_W * 0.5 - 1.8,
    COURT_W * 0.5 + 1.8,
    -COURT_L * 0.5 - 1.8,
    COURT_L * 0.5 + 1.8
  );
  const courtTerraceY = COURT_LEVEL_Y - 0.12;
  const courtBlend = 1 - smoothstep(0, 14, dCourt);

  // Ceremonial stair corridor slope (x in [-7, +9], z in [24, 46])
  const dStair = signedBoxDist(x, z, -6.5, 8.5, 24, 46);
  const stairZone = 1 - smoothstep(0, 12, dStair);
  const stairSlopeY = lerp(-0.15, COURT_LEVEL_Y - 0.12, smoothstep(24, 45.5, z));

  // Circular Mirador pad at (-28.5, -1.5), radius 5.4m
  const dMirador = Math.hypot(x + 28.5, z + 1.5) - 5.5;
  const miradorBlend = 1 - smoothstep(0, 7.5, Math.max(0, dMirador));

  // Combine DEM with Sanctuary platform, Ceremonial Stair slope, Sports Court terrace, and Mirador
  let combined = lerp(-0.15, y, platBlend);
  combined = lerp(combined, stairSlopeY, stairZone * 0.88);
  combined = lerp(combined, courtTerraceY, courtBlend);
  combined = lerp(combined, -1.28, miradorBlend * 0.92);

  return combined;
}

// ============================================================================
// Material Lookup with Safe Fallbacks
// ============================================================================
function resolveMaterials(mats = {}) {
  const cache = new Map();
  const getFallback = (key, color, roughness = 0.88, metalness = 0.0, extra = {}) => {
    if (mats && mats[key]) return mats[key];
    if (!cache.has(key)) {
      cache.set(
        key,
        new THREE.MeshStandardMaterial({
          color,
          roughness,
          metalness,
          ...extra,
        })
      );
    }
    return cache.get(key);
  };

  return {
    hillsideOchre: getFallback('hillsideOchre', 0xb69564, 0.94),
    sierraPeaks: getFallback('sierraPeaks', 0x8e8679, 0.95),
    concretePlaza: getFallback('concretePlaza', 0xcfc8bc, 0.88),
    sierraStone: getFallback('sierraStone', 0x8b8173, 0.92),
    terraceBrick: getFallback('terraceBrick', 0xc27a58, 0.86),
    sportCourtBlue: getFallback('sportCourtBlue', 0x2c669e, 0.72),
    sidewalkTile: getFallback('sidewalkTile', 0xbeb5a8, 0.85),
    asphaltRoad: getFallback('asphaltRoad', 0x3b3f45, 0.9),
    barkPine: getFallback('barkPine', 0x563f2e, 0.94),
    pineFoliage: getFallback('pineFoliage', 0x2f4d2d, 0.9),
    cypressFoliage: getFallback('cypressFoliage', 0x253e24, 0.92),
    scrubFoliage: getFallback('scrubFoliage', 0x586b3a, 0.93),
    villageStuccoWhite: getFallback('villageStuccoWhite', 0xedeae2, 0.88),
    villageStuccoCream: getFallback('villageStuccoCream', 0xe5d3ae, 0.88),
    villageStuccoTerracotta: getFallback('villageStuccoTerracotta', 0xc97b52, 0.88),
    andalusianTile: getFallback('andalusianTile', 0xa8583b, 0.84),
    streetLampGlow: getFallback('streetLampGlow', 0xffe4ad, 0.35, 0.0, {
      emissive: new THREE.Color(0xffb45c),
      emissiveIntensity: 0.25,
    }),
    darkIron: getFallback('darkIron', 0x262a2e, 0.55, 0.65),
    courtLines: getFallback('courtLines', 0xf2f4f6, 0.7),
    shutterDark: getFallback('shutterDark', 0x2e353b, 0.78),
  };
}

// ============================================================================
// 1. Main Terrain + Outer Sierra Nevada Mountain Ring
// ============================================================================
function buildTerrain(m) {
  const terrainGroup = new THREE.Group();
  terrainGroup.name = 'terrainGroup';

  const size = 420;
  const segs = 128;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, terrainHeight(x, z));
  }
  geo.computeVertexNormals();

  // Tile hillsideOchre 42x42 across the 420m terrain so there are zero stretched blobs
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * 42, uv.getY(i) * 42);
  }

  const terrainMesh = new THREE.Mesh(geo, m.hillsideOchre);
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = false;
  terrainMesh.name = 'cerroDelSolTerrain';
  terrainGroup.add(terrainMesh);

  // Outer Sierra Nevada mountain ridge horizon ring (r = 172m .. 390m)
  const radialSegs = 72;
  const ringSegs = 8;
  const innerR = 172;
  const outerR = 390;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let j = 0; j <= ringSegs; j++) {
    const t = j / ringSegs;
    const rad = lerp(innerR, outerR, t);
    for (let i = 0; i <= radialSegs; i++) {
      const a = (i / radialSegs) * Math.PI * 2;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;

      const baseY = terrainHeight(clamp(x, -205, 205), clamp(z, -205, 205));
      // Gentle distant Sierra Nevada foothills E/NE/SE, soft natural hills all around
      const eastFactor = clamp((Math.cos(a) * 0.78 - Math.sin(a) * 0.55) + 0.45, 0.15, 1.15);
      const peakNoise =
        0.5 +
        0.3 * Math.sin(a * 5.0 + t * 2.5) +
        0.2 * Math.cos(a * 11.0 - t * 4.0);
      const lift = t * t * (10 + 24 * eastFactor * peakNoise);
      const y = baseY - (1 - t) * 1.4 + lift;

      positions.push(x, y, z);
      uvs.push((i / radialSegs) * 8, t * 2);
    }
  }

  for (let j = 0; j < ringSegs; j++) {
    for (let i = 0; i < radialSegs; i++) {
      const a = j * (radialSegs + 1) + i;
      const b = a + 1;
      const c = a + (radialSegs + 1);
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const ridgeGeo = new THREE.BufferGeometry();
  ridgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  ridgeGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  ridgeGeo.setIndex(indices);
  ridgeGeo.computeVertexNormals();

  const ridgeMesh = new THREE.Mesh(ridgeGeo, m.sierraPeaks);
  ridgeMesh.receiveShadow = false;
  ridgeMesh.castShadow = false;
  ridgeMesh.name = 'sierraNevadaRidges';
  terrainGroup.add(ridgeMesh);

  return terrainGroup;
}

// ============================================================================
// Helper: Build Perimeter Retaining Wall Ribbon along 2D Polyline
// ============================================================================
function buildRetainingWallGeoms(pts, topY, bottomYFn, thickness = 0.55, closed = false) {
  const geoms = [];
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;

    const midX = (x0 + x1) * 0.5;
    const midZ = (z0 + z1) * 0.5;
    const botY = Math.min(bottomYFn(x0, z0), bottomYFn(x1, z1), bottomYFn(midX, midZ));
    const h = Math.max(0.4, topY - botY);

    const seg = new THREE.BoxGeometry(len + thickness * 0.35, h, thickness);
    seg.rotateY(-Math.atan2(dz, dx));
    seg.translate(midX, botY + h * 0.5, midZ);
    geoms.push(seg);
  }
  return geoms;
}

function makeFlatShapeGeom(pts, y, depth = 0.25) {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], -pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], -pts[i][1]);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y - depth, 0);
  return geo;
}

// ============================================================================
// 2. Sanctuary Esplanade, Ceremonial Stairs, Mirador, Sidewalks & Sports Court
// ============================================================================
function buildHardscape(m) {
  const group = new THREE.Group();
  group.name = 'hardscapeGroup';

  const concreteGeoms = [];
  const stoneGeoms = [];
  const brickGeoms = [];
  const stuccoWhiteGeoms = [];
  const sidewalkGeoms = [];
  const courtBlueGeoms = [];
  const courtLineGeoms = [];
  const fenceGeoms = [];

  // --- A. Curved Sanctuary Esplanade Terrace (y = -0.02) ---
  const esplanadePoly = [
    [-16.5, 11.5],
    [-16.5, 24.5],
    [-6.0, 26.2],
    [6.0, 25.8],
    [18.5, 20.5],
    [28.5, 12.0],
    [35.8, 4.5],
    [36.8, -2.8],
    [26.5, -4.2],
    [18.0, 4.5],
    [2.0, 13.5],
    [-11.5, 14.2],
  ];
  concreteGeoms.push(makeFlatShapeGeom(esplanadePoly, -0.02, 0.26));

  // Warm terracotta brick outer apron along the South front (pnoa_overhead.jpg)
  const brickApronPoly = [
    [-16.5, 22.8],
    [-16.5, 25.4],
    [-6.0, 27.1],
    [6.0, 26.7],
    [18.8, 21.3],
    [26.2, 14.9],
    [24.6, 13.2],
    [17.6, 19.3],
    [5.5, 24.5],
    [-5.8, 24.9],
    [-14.8, 23.4],
    [-14.8, 22.8],
  ];
  brickGeoms.push(makeFlatShapeGeom(brickApronPoly, -0.01, 0.22));

  // Dressed sierraStone retaining wall descending from esplanade down to y = -4.5
  const esplanadeWallPts = [
    [-16.5, 11.5],
    [-16.5, 25.4],
    [-6.0, 27.1],
    [6.0, 26.7],
    [18.8, 21.3],
    [28.8, 12.3],
    [35.8, 4.5],
    [36.8, -2.8],
  ];
  stoneGeoms.push(
    ...buildRetainingWallGeoms(
      esplanadeWallPts,
      0.02,
      (x, z) => Math.min(-4.5, terrainHeight(x, z) - 0.6),
      0.65,
      false
    )
  );

  // Low whitewashed esplanade parapet walls with terracotta coping (leaving stair opening x in [-4.5, +5.5])
  const parapetLeft = [
    [-16.3, 18.0],
    [-16.3, 25.1],
    [-6.0, 26.8],
    [-4.5, 26.75],
  ];
  const parapetRight = [
    [5.5, 26.4],
    [18.5, 21.0],
    [28.5, 12.0],
    [35.4, 4.5],
  ];
  for (const chain of [parapetLeft, parapetRight]) {
    for (let i = 0; i < chain.length - 1; i++) {
      const [x0, z0] = chain[i];
      const [x1, z1] = chain[i + 1];
      const len = Math.hypot(x1 - x0, z1 - z0);
      const yaw = -Math.atan2(z1 - z0, x1 - x0);
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;

      const wall = new THREE.BoxGeometry(len + 0.25, 0.55, 0.34);
      wall.rotateY(yaw);
      wall.translate(mx, 0.26, mz);
      stuccoWhiteGeoms.push(wall);

      const cap = new THREE.BoxGeometry(len + 0.32, 0.08, 0.42);
      cap.rotateY(yaw);
      cap.translate(mx, 0.56, mz);
      brickGeoms.push(cap);
    }
  }

  // --- B. Grand Ceremonial Southern Walkway & Terracotta Stairs (x in [-4.5, +5.5], z in [25.8, 46.5]) ---
  const stairCenterX = 0.5;
  const stairWidth = 9.4;

  // Upper flight: 12 steps from z=26.2 (y=-0.02) to z=32.8 (y=-2.66)
  const upperSteps = 12;
  const uStartZ = 26.2;
  const uEndZ = 32.8;
  const uStartY = -0.02;
  const midY = -2.66;
  for (let s = 0; s < upperSteps; s++) {
    const t0 = s / upperSteps;
    const t1 = (s + 1) / upperSteps;
    const sz0 = lerp(uStartZ, uEndZ, t0);
    const sz1 = lerp(uStartZ, uEndZ, t1);
    const sy = lerp(uStartY, midY, t1);
    const treadLen = sz1 - sz0 + 0.08;

    const tread = new THREE.BoxGeometry(stairWidth, 0.08, treadLen);
    tread.translate(stairCenterX, sy + 0.02, (sz0 + sz1) * 0.5);
    brickGeoms.push(tread);

    const baseH = sy - Math.min(terrainHeight(stairCenterX, (sz0 + sz1) * 0.5) - 1.2, sy - 0.8);
    const riser = new THREE.BoxGeometry(stairWidth - 0.1, baseH, treadLen);
    riser.translate(stairCenterX, sy - baseH * 0.5, (sz0 + sz1) * 0.5);
    stoneGeoms.push(riser);
  }

  // Mid Ceremonial Landing (z in [32.8, 36.2], y = -2.66)
  const midSlab = new THREE.BoxGeometry(stairWidth, 1.4, 3.4);
  midSlab.translate(stairCenterX, midY - 0.7, 34.5);
  concreteGeoms.push(midSlab);

  const midBorder = new THREE.BoxGeometry(stairWidth + 0.4, 0.08, 0.45);
  midBorder.translate(stairCenterX, midY + 0.02, 36.05);
  brickGeoms.push(midBorder);

  // Lower flight: 16 steps from z=36.2 (y=-2.66) to z=45.4 (y=COURT_LEVEL_Y)
  const lowerSteps = 16;
  const lStartZ = 36.2;
  const lEndZ = 45.4;
  for (let s = 0; s < lowerSteps; s++) {
    const t0 = s / lowerSteps;
    const t1 = (s + 1) / lowerSteps;
    const sz0 = lerp(lStartZ, lEndZ, t0);
    const sz1 = lerp(lStartZ, lEndZ, t1);
    const sy = lerp(midY, COURT_LEVEL_Y, t1);
    const treadLen = sz1 - sz0 + 0.08;

    const tread = new THREE.BoxGeometry(stairWidth, 0.08, treadLen);
    tread.translate(stairCenterX, sy + 0.02, (sz0 + sz1) * 0.5);
    brickGeoms.push(tread);

    const baseH = sy - Math.min(terrainHeight(stairCenterX, (sz0 + sz1) * 0.5) - 1.2, sy - 0.8);
    const riser = new THREE.BoxGeometry(stairWidth - 0.1, baseH, treadLen);
    riser.translate(stairCenterX, sy - baseH * 0.5, (sz0 + sz1) * 0.5);
    stoneGeoms.push(riser);
  }

  // Bottom plaza bridge connecting stairs (z=45.4..50.5) to Sports Court north-west apron
  const bottomLandingPoly = [
    [-4.5, 45.2],
    [13.2, 43.2],
    [13.5, 46.5],
    [-4.5, 51.8],
  ];
  concreteGeoms.push(makeFlatShapeGeom(bottomLandingPoly, COURT_LEVEL_Y - 0.01, 0.6));

  // Flanking stepped whitewashed stair walls
  for (const side of [-1, 1]) {
    const wx = stairCenterX + side * (stairWidth * 0.5 + 0.28);
    for (let k = 0; k < 5; k++) {
      const z0 = lerp(26.0, 45.5, k / 5);
      const z1 = lerp(26.0, 45.5, (k + 1) / 5);
      const topY = lerp(0.55, COURT_LEVEL_Y + 0.55, (k + 0.5) / 5);
      const botY = topY - 2.4;
      const wallSeg = new THREE.BoxGeometry(0.42, topY - botY, z1 - z0 + 0.15);
      wallSeg.translate(wx, (topY + botY) * 0.5, (z0 + z1) * 0.5);
      stuccoWhiteGeoms.push(wallSeg);

      const capSeg = new THREE.BoxGeometry(0.5, 0.08, z1 - z0 + 0.18);
      capSeg.translate(wx, topY + 0.04, (z0 + z1) * 0.5);
      brickGeoms.push(capSeg);
    }
  }

  // --- C. Iconic Blue Multi-Sport Court (site_data.pitches[0]) ---
  const apronW = COURT_W + 3.2;
  const apronL = COURT_L + 3.2;
  const apronSlab = new THREE.BoxGeometry(apronW, 0.5, apronL);
  apronSlab.rotateY(COURT_YAW);
  apronSlab.translate(COURT_CX, COURT_LEVEL_Y - 0.26, COURT_CZ);
  concreteGeoms.push(apronSlab);

  // Stone retaining walls under the entire court terrace perimeter
  const hw = apronW * 0.5;
  const hl = apronL * 0.5;
  const courtLocalCorners = [
    [-hw, -hl],
    [hw, -hl],
    [hw, hl],
    [-hw, hl],
  ];
  const courtWorldCorners = courtLocalCorners.map(([lx, lz]) => [
    COURT_CX + lx * COURT_COS + lz * COURT_SIN,
    COURT_CZ - lx * COURT_SIN + lz * COURT_COS,
  ]);
  stoneGeoms.push(
    ...buildRetainingWallGeoms(
      courtWorldCorners,
      COURT_LEVEL_Y - 0.02,
      (x, z) => Math.min(-14.5, terrainHeight(x, z) - 1.5),
      0.7,
      true
    )
  );

  // Blue playing surface
  const courtSurf = new THREE.BoxGeometry(COURT_W, 0.08, COURT_L);
  courtSurf.rotateY(COURT_YAW);
  courtSurf.translate(COURT_CX, COURT_LEVEL_Y - 0.01, COURT_CZ);
  courtBlueGeoms.push(courtSurf);

  // Crisp white court lines (transformed to court local space then rotated)
  const addCourtLine = (lx, lz, w, l) => {
    const line = new THREE.BoxGeometry(w, 0.02, l);
    line.translate(lx, 0, lz);
    line.rotateY(COURT_YAW);
    line.translate(COURT_CX, COURT_LEVEL_Y + 0.04, COURT_CZ);
    courtLineGeoms.push(line);
  };
  const lw = 0.12;
  const cw = COURT_W - 1.4;
  const cl = COURT_L - 1.6;
  addCourtLine(0, -cl * 0.5, cw, lw);
  addCourtLine(0, cl * 0.5, cw, lw);
  addCourtLine(-cw * 0.5, 0, lw, cl);
  addCourtLine(cw * 0.5, 0, lw, cl);
  addCourtLine(0, 0, cw, lw); // center line

  // Center circle + 3-pt arcs (low-poly ring arcs)
  const centerCircle = new THREE.RingGeometry(2.85, 2.98, 24);
  centerCircle.rotateX(-Math.PI / 2);
  centerCircle.rotateY(COURT_YAW);
  centerCircle.translate(COURT_CX, COURT_LEVEL_Y + 0.05, COURT_CZ);
  courtLineGeoms.push(centerCircle);

  for (const endSign of [-1, 1]) {
    const endZ = endSign * (cl * 0.5);
    addCourtLine(0, endZ - endSign * 4.5, 5.2, lw);
    addCourtLine(-2.6, endZ - endSign * 2.25, lw, 4.5);
    addCourtLine(2.6, endZ - endSign * 2.25, lw, 4.5);

    const arc = new THREE.RingGeometry(5.6, 5.74, 18, 1, 0, Math.PI);
    arc.rotateX(-Math.PI / 2);
    if (endSign > 0) arc.rotateY(Math.PI);
    arc.translate(0, 0, endZ - endSign * 1.1);
    arc.rotateY(COURT_YAW);
    arc.translate(COURT_CX, COURT_LEVEL_Y + 0.05, COURT_CZ);
    courtLineGeoms.push(arc);

    // Basketball/futsal goal frame at each end
    const postL = new THREE.BoxGeometry(0.12, 2.4, 0.12);
    postL.translate(-1.5, 1.2, endZ + endSign * 0.3);
    postL.rotateY(COURT_YAW);
    postL.translate(COURT_CX, COURT_LEVEL_Y, COURT_CZ);
    fenceGeoms.push(postL);

    const postR = new THREE.BoxGeometry(0.12, 2.4, 0.12);
    postR.translate(1.5, 1.2, endZ + endSign * 0.3);
    postR.rotateY(COURT_YAW);
    postR.translate(COURT_CX, COURT_LEVEL_Y, COURT_CZ);
    fenceGeoms.push(postR);

    const crossbar = new THREE.BoxGeometry(3.12, 0.12, 0.12);
    crossbar.translate(0, 2.35, endZ + endSign * 0.3);
    crossbar.rotateY(COURT_YAW);
    crossbar.translate(COURT_CX, COURT_LEVEL_Y, COURT_CZ);
    fenceGeoms.push(crossbar);
  }

  // Perimeter fence posts & top/mid horizontal rails around court
  const fw = COURT_W * 0.5 + 0.7;
  const fl = COURT_L * 0.5 + 0.7;
  const fenceLoop = [
    [-fw, -fl],
    [fw, -fl],
    [fw, fl],
    [-fw, fl],
  ];
  for (let e = 0; e < 4; e++) {
    const [ax, az] = fenceLoop[e];
    const [bx, bz] = fenceLoop[(e + 1) % 4];
    const edgeLen = Math.hypot(bx - ax, bz - az);
    const numPosts = Math.max(2, Math.round(edgeLen / 4.2));
    for (let p = 0; p < numPosts; p++) {
      // Leave small opening at NW edge near stairs
      if (e === 0 && p === 0) continue;
      const t = p / numPosts;
      const lx = lerp(ax, bx, t);
      const lz = lerp(az, bz, t);
      const post = new THREE.CylinderGeometry(0.045, 0.05, 1.9, 6);
      post.translate(lx, 0.95, lz);
      post.rotateY(COURT_YAW);
      post.translate(COURT_CX, COURT_LEVEL_Y, COURT_CZ);
      fenceGeoms.push(post);
    }
    for (const ry of [0.95, 1.88]) {
      const rail = new THREE.BoxGeometry(edgeLen, 0.045, 0.045);
      rail.rotateY(-Math.atan2(bz - az, bx - ax));
      rail.translate((ax + bx) * 0.5, ry, (az + bz) * 0.5);
      rail.rotateY(COURT_YAW);
      rail.translate(COURT_CX, COURT_LEVEL_Y, COURT_CZ);
      fenceGeoms.push(rail);
    }
  }

  // --- D. West Circular Mirador (x = -28.5, z = -1.5, radius = 5.4m) ---
  const mirX = -28.5;
  const mirZ = -1.5;
  const mirR = 5.4;
  const mirY = -1.2;

  const mirDisc = new THREE.CylinderGeometry(mirR, mirR, 0.35, 24);
  mirDisc.translate(mirX, mirY - 0.175, mirZ);
  concreteGeoms.push(mirDisc);

  const mirCurb = new THREE.CylinderGeometry(mirR + 0.25, mirR + 0.35, 2.3, 24, 1, true);
  mirCurb.translate(mirX, mirY - 1.15, mirZ);
  stoneGeoms.push(mirCurb);

  // Decorative cross & ring brick inlay matching pnoa_overhead.jpg
  const mirRing = new THREE.RingGeometry(mirR - 0.65, mirR - 0.2, 24);
  mirRing.rotateX(-Math.PI / 2);
  mirRing.translate(mirX, mirY + 0.015, mirZ);
  brickGeoms.push(mirRing);

  for (const rot of [0, Math.PI / 2]) {
    const crossBar = new THREE.BoxGeometry(mirR * 1.9, 0.025, 0.28);
    crossBar.rotateY(rot);
    crossBar.translate(mirX, mirY + 0.015, mirZ);
    brickGeoms.push(crossBar);
  }

  // 3 stone benches on western edge of mirador
  for (const ang of [Math.PI * 0.72, Math.PI, Math.PI * 1.28]) {
    const bx = mirX + Math.cos(ang) * (mirR - 1.0);
    const bz = mirZ + Math.sin(ang) * (mirR - 1.0);
    const bench = new THREE.BoxGeometry(1.5, 0.45, 0.50);
    bench.rotateY(-ang + Math.PI / 2);
    bench.translate(bx, mirY + 0.225, bz);
    stoneGeoms.push(bench);
  }

  // Straight southern concrete walkway from Circular Mirador (pnoa_overhead.jpg)
  const mirPathPts = [
    [-28.5, 3.8],
    [-27.8, 14.0],
    [-27.0, 26.0],
    [-26.5, 38.0],
    [-26.0, 43.0],
  ];
  buildRibbonAlongPolyline(mirPathPts, 2.2, 0.06, concreteGeoms, 0.18, stoneGeoms);

  // --- E. Sloped Herringbone Sidewalk along Calle Francisco Guerrero (wiki_02.jpg) ---
  // Runs cleanly north of the Mirador (-28.5, -1.5) and past the 1947 Ermita (-46.0, -2.2)
  const sidewalkPts = [
    [-23.5, -8.2],
    [-28.5, -8.5],
    [-37.5, -9.2],
    [-46.0, -9.8],
    [-55.0, -9.8],
    [-64.5, -7.2],
    [-74.0, -1.5],
  ];
  buildRibbonAlongPolyline(sidewalkPts, 2.6, 0.1, sidewalkGeoms, 0.24, stoneGeoms);

  // Assemble hardscape meshes
  const addMesh = (geoms, mat, opts) => {
    const mesh = createMergedMesh(geoms, mat, opts);
    if (mesh) group.add(mesh);
  };
  addMesh(concreteGeoms, m.concretePlaza, { castShadow: true, receiveShadow: true, name: 'concretePlaza' });
  addMesh(stoneGeoms, m.sierraStone, { castShadow: true, receiveShadow: true, name: 'retainingWalls' });
  addMesh(brickGeoms, m.terraceBrick, { castShadow: true, receiveShadow: true, name: 'terraceBrick' });
  addMesh(stuccoWhiteGeoms, m.villageStuccoWhite, { castShadow: true, receiveShadow: true, name: 'parapets' });
  addMesh(sidewalkGeoms, m.sidewalkTile, { castShadow: false, receiveShadow: true, name: 'herringboneSidewalk' });
  addMesh(courtBlueGeoms, m.sportCourtBlue, { castShadow: false, receiveShadow: true, name: 'sportCourtBlue' });
  addMesh(courtLineGeoms, m.courtLines, { castShadow: false, receiveShadow: true, name: 'sportCourtLines' });
  addMesh(fenceGeoms, m.darkIron, { castShadow: true, receiveShadow: false, name: 'sportCourtFence' });

  return group;
}

// ============================================================================
// Helper: Drape a Ribbon Geometry Smoothly Along a 2D Polyline onto Terrain
// ============================================================================
function buildRibbonAlongPolyline(rawPts, width, yOffset, outGeoms, thickness = 0.08, curbGeoms = null) {
  // Subdivide segments longer than 4.5m so ribbon hugs terrain contours cleanly
  const pts = [];
  for (let i = 0; i < rawPts.length; i++) {
    const p0 = rawPts[i];
    pts.push(p0);
    if (i < rawPts.length - 1) {
      const p1 = rawPts[i + 1];
      const dist = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const steps = Math.floor(dist / 4.5);
      for (let s = 1; s <= steps; s++) {
        const t = s / (steps + 1);
        pts.push([lerp(p0[0], p1[0], t), lerp(p0[1], p1[1], t)]);
      }
    }
  }
  if (pts.length < 2) return;

  const hw = width * 0.5;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i];
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    let tx = next[0] - prev[0];
    let tz = next[1] - prev[1];
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    const nx = -tz;
    const nz = tx;

    const lx = x + nx * hw;
    const lz = z + nz * hw;
    const rx = x - nx * hw;
    const rz = z - nz * hw;

    const ly = terrainHeight(lx, lz) + yOffset;
    const ry = terrainHeight(rx, rz) + yOffset;
    const cy = Math.max(ly, ry, terrainHeight(x, z) + yOffset);

    positions.push(lx, cy, lz);
    positions.push(rx, cy, rz);
    uvs.push(0, i * 0.4);
    uvs.push(1, i * 0.4);

    if (curbGeoms && i < pts.length - 1) {
      const [nxp, nzp] = pts[i + 1];
      const segLen = Math.hypot(nxp - x, nzp - z);
      if (segLen > 0.1) {
        const midX = (x + nxp) * 0.5;
        const midZ = (z + nzp) * 0.5;
        const midY = terrainHeight(midX, midZ) + yOffset;
        const curb = new THREE.BoxGeometry(width + 0.25, thickness, segLen + 0.05);
        curb.rotateY(Math.atan2(nxp - x, nzp - z));
        curb.translate(midX, midY - thickness * 0.52, midZ);
        curbGeoms.push(curb);
      }
    }
  }

  for (let i = 0; i < pts.length - 1; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  outGeoms.push(geo);
}

// ============================================================================
// 3. OSM Roads Draped onto Terrain (Skipping Sanctuary Platform Overlap)
// ============================================================================
function buildRoads(m) {
  const roadGeoms = [];

  const overlapsExcludedZone = (x, z) => {
    // Sanctuary platform footprint x in [-18.5, +38.5], z in [-22.5, +25.0]
    if (x >= -18.5 && x <= 38.5 && z >= -22.5 && z <= 25.0) return true;
    // Sports court terrace footprint
    const [clx, clz] = worldToCourtLocal(x, z);
    if (Math.abs(clx) <= COURT_W * 0.5 + 2.5 && Math.abs(clz) <= COURT_L * 0.5 + 2.5) return true;
    // Circular mirador footprint (-28.5, -1.5, radius 5.4m)
    if (Math.hypot(x + 28.5, z + 1.5) < 6.4) return true;
    return false;
  };

  const mountainTrailTypes = new Set(['path', 'footway', 'track', 'steps', 'bridleway']);

  const widthByType = {
    residential: 5.2,
    service: 3.6,
    track: 3.2,
    pedestrian: 2.5,
    footway: 2.0,
    steps: 2.4,
    path: 1.6,
  };

  for (const road of roads) {
    if (!road.pts || road.pts.length < 2) continue;
    const width = widthByType[road.type] || 3.0;
    const isTrail = mountainTrailTypes.has(road.type);

    // Split polyline into contiguous runs that lie inside the 420m terrain & outside excluded zones
    let run = [];
    const flushRun = () => {
      if (run.length >= 2) {
        buildRibbonAlongPolyline(run, width, 0.08, roadGeoms);
      }
      run = [];
    };

    for (let i = 0; i < road.pts.length; i++) {
      const [x, z] = road.pts[i];
      const inBounds = Math.abs(x) <= 205 && Math.abs(z) <= 205;
      const skipDistantTrail = isTrail && Math.hypot(x, z) > 58;
      if (!inBounds || skipDistantTrail || overlapsExcludedZone(x, z)) {
        flushRun();
      } else {
        run.push([x, z]);
      }
    }
    flushRun();
  }

  return createMergedMesh(roadGeoms, m.asphaltRoad, {
    castShadow: false,
    receiveShadow: true,
    name: 'osmRoads',
  });
}

// ============================================================================
// 4. Authentic Granada Mediterranean Vegetation
// ============================================================================
function isClearForVegetation(x, z, checkRoads = true) {
  // Sanctuary platform + esplanade + front sightlines
  if (x >= -22 && x <= 42 && z >= -26 && z <= 32) return false;
  // Front South camera corridor
  if (x >= -15 && x <= 18 && z >= 22 && z <= 48) return false;
  // Sports court terrace
  const [clx, clz] = worldToCourtLocal(x, z);
  if (Math.abs(clx) <= COURT_W * 0.5 + 3.2 && Math.abs(clz) <= COURT_L * 0.5 + 3.2) return false;
  // Circular Mirador & 1947 Ermita ruins
  if (Math.hypot(x + 28.5, z + 1.5) < 7.0) return false;
  if (x >= -54 && x <= -39 && z >= -8 && z <= 4) return false;
  // West Rose window sightline
  if (x >= -30 && x <= -15 && z >= -16 && z <= 18) return false;

  if (checkRoads) {
    // Keep off Carretera de los Filtros and Calle Francisco Guerrero centerlines
    for (const road of roads) {
      if (road.type === 'path') continue;
      for (let i = 0; i < road.pts.length - 1; i++) {
        const [ax, az] = road.pts[i];
        const [bx, bz] = road.pts[i + 1];
        if (Math.abs(ax) > 130 && Math.abs(bx) > 130) continue;
        const dx = bx - ax;
        const dz = bz - az;
        const lenSq = dx * dx + dz * dz || 1;
        const t = clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1);
        const px = ax + t * dx;
        const pz = az + t * dz;
        if (Math.hypot(x - px, z - pz) < 4.2) return false;
      }
    }
  }
  return true;
}

function buildOrganicPine(x, z, rng, trunkGeoms, canopyGeoms) {
  const baseY = terrainHeight(x, z) - 0.25;
  const h = 8.0 + rng() * 4.8;
  const leanX = (rng() - 0.5) * 1.5;
  const leanZ = (rng() - 0.5) * 1.5;

  // Segmented slightly curved Aleppo pine trunk (3 low-poly segments)
  let px = x;
  let py = baseY;
  let pz = z;
  const segs = 3;
  for (let s = 0; s < segs; s++) {
    const segH = h / segs;
    const rBot = lerp(0.34, 0.15, s / segs);
    const rTop = lerp(0.34, 0.15, (s + 1) / segs);
    const nx = x + leanX * ((s + 1) / segs);
    const nz = z + leanZ * ((s + 1) / segs);
    const ny = py + segH;

    const dx = nx - px;
    const dy = ny - py;
    const dz = nz - pz;
    const len = Math.hypot(dx, dy, dz);

    const cyl = new THREE.CylinderGeometry(rTop, rBot, len + 0.12, 6);
    const dir = new THREE.Vector3(dx, dy, dz).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    cyl.applyQuaternion(q);
    cyl.translate((px + nx) * 0.5, (py + ny) * 0.5, (pz + nz) * 0.5);
    trunkGeoms.push(cyl);

    px = nx;
    py = ny;
    pz = nz;
  }

  // Fuller multi-tiered irregular Mediterranean umbrella canopy clusters (5-6 organic blobs)
  const tiers = 5 + Math.floor(rng() * 2);
  for (let c = 0; c < tiers; c++) {
    const ang = (c / tiers) * Math.PI * 2 + rng() * 0.8;
    const radOff = c === 0 ? 0.35 : 1.5 + rng() * 1.8;
    const cx = px + Math.cos(ang) * radOff;
    const cz = pz + Math.sin(ang) * radOff;
    const cy = py - 0.5 + (c === 0 ? 0.95 : (rng() - 0.3) * 1.35);

    const blobR = c === 0 ? 2.75 + rng() * 0.75 : 1.95 + rng() * 0.85;
    const blob = new THREE.IcosahedronGeometry(blobR, 1);
    const pos = blob.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const vx = pos.getX(v);
      const vy = pos.getY(v);
      const vz = pos.getZ(v);
      const n = 0.85 + 0.3 * Math.sin(vx * 1.7 + c) * Math.cos(vz * 1.5);
      pos.setXYZ(v, vx * n, vy * 0.50 * n, vz * n);
    }
    blob.computeVertexNormals();
    blob.rotateY(rng() * Math.PI);
    blob.translate(cx, cy, cz);
    canopyGeoms.push(blob);
  }
}

function addOrganicCypressParts(x, z, rng, trunkGeoms, foliageGeoms, localPivot = false) {
  const baseY = localPivot ? 0 : terrainHeight(x, z) - 0.2;
  const ox = localPivot ? 0 : x;
  const oz = localPivot ? 0 : z;
  const totalH = 6.2 + rng() * 2.8;

  const trunk = new THREE.CylinderGeometry(0.11, 0.18, 1.4, 6);
  trunk.translate(ox, baseY + 0.6, oz);
  trunkGeoms.push(trunk);

  // Stacked irregular narrow ovoids (NO sharp cones!)
  const lobes = 6;
  for (let i = 0; i < lobes; i++) {
    const t = i / (lobes - 1);
    const ly = baseY + 1.4 + t * (totalH - 1.6);
    const profile = Math.sin(clamp(t * 0.9 + 0.12, 0.1, 1.0) * Math.PI);
    const rx = (0.48 + 0.45 * profile) * (0.9 + rng() * 0.2);
    const ry = (totalH / lobes) * 0.85;

    const ovoid = new THREE.IcosahedronGeometry(1.0, 1);
    const pos = ovoid.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const vx = pos.getX(v);
      const vy = pos.getY(v);
      const vz = pos.getZ(v);
      const jitter = 0.88 + 0.24 * Math.sin(vy * 3.1 + i);
      pos.setXYZ(v, vx * rx * jitter, vy * ry, vz * rx * jitter);
    }
    ovoid.computeVertexNormals();
    ovoid.rotateY(rng() * Math.PI);
    ovoid.translate(ox + (rng() - 0.5) * 0.14, ly, oz + (rng() - 0.5) * 0.14);
    foliageGeoms.push(ovoid);
  }
}

function buildScrubBush(x, z, rng, scrubGeoms) {
  const baseY = terrainHeight(x, z) - 0.12;
  const clumps = 2 + Math.floor(rng() * 2);
  for (let c = 0; c < clumps; c++) {
    const r = 0.55 + rng() * 0.65;
    const bush = new THREE.IcosahedronGeometry(r, 1);
    const pos = bush.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const vx = pos.getX(v);
      const vy = pos.getY(v);
      const vz = pos.getZ(v);
      const w = 0.85 + 0.28 * Math.cos(vx * 2.4 + c);
      pos.setXYZ(v, vx * w, vy * 0.62 * w, vz * w);
    }
    bush.computeVertexNormals();
    bush.translate(x + (rng() - 0.5) * 0.9, baseY + r * 0.35, z + (rng() - 0.5) * 0.9);
    scrubGeoms.push(bush);
  }
}

function buildVegetation(m) {
  const group = new THREE.Group();
  group.name = 'vegetationGroup';
  const rng = mulberry32(19540513);

  const pineTrunkGeoms = [];
  const pineCanopyGeoms = [];
  const staticCypressTrunkGeoms = [];
  const staticCypressFoliageGeoms = [];
  const scrubGeoms = [];
  const heroCypresses = [];

  // 1. Aleppo Pine Grove (Pinar del Cerro del Sol): 42-48 lush pines curving North & East behind sanctuary/tower
  const pineCandidates = [
    // Inner & mid North ridge crescent behind nave/presbytery (pnoa_overhead.jpg lush green arc!)
    [-32, -38], [-23, -39], [-14, -41], [-5, -41], [4, -41], [13, -41], [22, -40], [31, -39], [40, -37],
    [-36, -47], [-26, -47], [-16, -48], [-6, -49], [5, -49], [16, -49], [27, -48], [38, -46], [48, -42],
    // Outer North-East pine hillside backing
    [-22, -57], [-10, -58], [2, -59], [15, -58], [28, -56], [41, -54], [54, -49],
    // East & Southeast pine grove behind bell tower & Carretera de los Filtros (wiki_01.jpg)
    [46, -24], [54, -14], [62, -20], [58, -32], [69, -29], [64, -5], [73, -12],
    [58, 6], [68, 12], [75, 2], [67, -38],
    [52, 22], [64, 28], [74, 19], [48, 36], [58, 44], [68, 37], [44, 52], [38, 62], [54, 56],
  ];
  let pineCount = 0;
  for (const [cx, cz] of pineCandidates) {
    if (pineCount >= 48) break;
    const px = cx + (rng() - 0.5) * 3.2;
    const pz = cz + (rng() - 0.5) * 3.2;
    if (isClearForVegetation(px, pz, true)) {
      buildOrganicPine(px, pz, rng, pineTrunkGeoms, pineCanopyGeoms);
      pineCount++;
    } else if (isClearForVegetation(cx + 5, cz - 3, true)) {
      buildOrganicPine(cx + 5, cz - 3, rng, pineTrunkGeoms, pineCanopyGeoms);
      pineCount++;
    }
  }
  // Ensure 42-48 pines if road nudged any
  for (let attempt = 0; pineCount < 45 && attempt < 60; attempt++) {
    const ang = lerp(-Math.PI * 0.78, Math.PI * 0.25, rng());
    const rad = 46 + rng() * 38;
    const px = Math.cos(ang) * rad + 12;
    const pz = Math.sin(ang) * rad - 8;
    if (isClearForVegetation(px, pz, true)) {
      buildOrganicPine(px, pz, rng, pineTrunkGeoms, pineCanopyGeoms);
      pineCount++;
    }
  }

  // 2. Andalusian Cypresses: flanking ceremonial stairs (hero animated), mirador & bell tower garden
  const heroStairCypressCoords = [
    [-6.6, 29.0],
    [7.6, 29.0],
    [-6.6, 40.5],
    [7.6, 40.5],
  ];
  for (const [cx, cz] of heroStairCypressCoords) {
    const tGeoms = [];
    const fGeoms = [];
    addOrganicCypressParts(cx, cz, rng, tGeoms, fGeoms, true);
    const pivot = new THREE.Group();
    pivot.position.set(cx, terrainHeight(cx, cz) - 0.15, cz);
    const tMesh = createMergedMesh(tGeoms, m.barkPine, { castShadow: true, receiveShadow: true });
    const fMesh = createMergedMesh(fGeoms, m.cypressFoliage, { castShadow: true, receiveShadow: true });
    if (tMesh) pivot.add(tMesh);
    if (fMesh) pivot.add(fMesh);
    pivot.userData.phase = rng() * Math.PI * 2;
    group.add(pivot);
    heroCypresses.push(pivot);
  }

  const staticCypressCoords = [
    [-6.8, 34.8],
    [7.8, 34.8],
    [-37.5, -6.0],
    [-22.2, 2.5],
    [-24.2, -12.5],
    [39.8, -8.5],
    [42.2, 6.0],
    [-19.5, 29.5],
    [23.5, 24.0],
  ];
  for (const [cx, cz] of staticCypressCoords) {
    if (isClearForVegetation(cx, cz, false)) {
      addOrganicCypressParts(cx, cz, rng, staticCypressTrunkGeoms, staticCypressFoliageGeoms, false);
    }
  }

  // 3. Mediterranean Hillside Scrub & Olive Bushes around 1947 Ermita & dry slopes (wiki_02.jpg)
  for (let i = 0; i < 54; i++) {
    const sx = i < 30 ? -75 + rng() * 54 : -40 + rng() * 115;
    const sz = i < 30 ? -24 + rng() * 58 : -58 + rng() * 115;
    if (isClearForVegetation(sx, sz, true)) {
      buildScrubBush(sx, sz, rng, scrubGeoms);
    }
  }

  const pineTrunks = createMergedMesh(pineTrunkGeoms, m.barkPine, {
    castShadow: true,
    receiveShadow: true,
    name: 'aleppoPineTrunks',
  });
  const pineCanopies = createMergedMesh(pineCanopyGeoms, m.pineFoliage, {
    castShadow: true,
    receiveShadow: true,
    name: 'aleppoPineCanopies',
  });
  const cypTrunks = createMergedMesh(staticCypressTrunkGeoms, m.barkPine, {
    castShadow: true,
    receiveShadow: true,
    name: 'cypressTrunks',
  });
  const cypFoliage = createMergedMesh(staticCypressFoliageGeoms, m.cypressFoliage, {
    castShadow: true,
    receiveShadow: true,
    name: 'cypressFoliage',
  });
  const scrubMesh = createMergedMesh(scrubGeoms, m.scrubFoliage, {
    castShadow: false,
    receiveShadow: true,
    name: 'mediterraneanScrub',
  });

  if (pineTrunks) group.add(pineTrunks);
  if (pineCanopies) group.add(pineCanopies);
  if (cypTrunks) group.add(cypTrunks);
  if (cypFoliage) group.add(cypFoliage);
  if (scrubMesh) group.add(scrubMesh);

  return { group, heroCypresses };
}

// ============================================================================
// 5. Lancha del Genil Andalusian Village Context (58 Catastro Neighbors)
// ============================================================================
function isConvexPolygon(pts) {
  const n = pts.length;
  if (n < 3) return false;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % n];
    const p2 = pts[(i + 2) % n];
    const cross = (p1[0] - p0[0]) * (p2[1] - p1[1]) - (p1[1] - p0[1]) * (p2[0] - p1[0]);
    if (Math.abs(cross) > 1e-4) {
      const s = Math.sign(cross);
      if (sign === 0) sign = s;
      else if (sign !== s) return false;
    }
  }
  return sign !== 0;
}

function buildHippedRoofGeom(pts, cx, cz, topY, roofH) {
  // Clean simple convex polygons get a true ridged/pyramidal hipped roof with overhang
  if (pts.length <= 6 && isConvexPolygon(pts)) {
    // Compute major axis for ridge line if rectangular/elongated
    let maxSpan = 0;
    let bestDirX = 1;
    let bestDirZ = 0;
    for (let i = 0; i < pts.length; i++) {
      const p0 = pts[i];
      const p1 = pts[(i + 1) % pts.length];
      const dx = p1[0] - p0[0];
      const dz = p1[1] - p0[1];
      const len = Math.hypot(dx, dz);
      if (len > maxSpan) {
        maxSpan = len;
        bestDirX = dx / len;
        bestDirZ = dz / len;
      }
    }
    const ridgeHalf = Math.min(maxSpan * 0.2, 2.2);
    const overPts = pts.map(([px, pz]) => [
      cx + (px - cx) * 1.05,
      cz + (pz - cz) * 1.05,
    ]);

    const positions = [];
    for (let i = 0; i < overPts.length; i++) {
      const [x0, z0] = overPts[i];
      const [x1, z1] = overPts[(i + 1) % overPts.length];
      const mx = (x0 + x1) * 0.5 - cx;
      const mz = (z0 + z1) * 0.5 - cz;
      const proj = clamp(mx * bestDirX + mz * bestDirZ, -ridgeHalf, ridgeHalf);
      const rx = cx + bestDirX * proj;
      const rz = cz + bestDirZ * proj;

      // Ensure upward-facing winding order
      const cross = (x1 - x0) * (rz - z0) - (z1 - z0) * (rx - x0);
      if (cross <= 0) {
        positions.push(x0, topY, z0, x1, topY, z1, rx, topY + roofH, rz);
      } else {
        positions.push(x1, topY, z1, x0, topY, z0, rx, topY + roofH, rz);
      }
    }
    // Bottom soffit cap
    for (let i = 1; i < overPts.length - 1; i++) {
      positions.push(
        overPts[0][0], topY, overPts[0][1],
        overPts[i + 1][0], topY, overPts[i + 1][1],
        overPts[i][0], topY, overPts[i][1]
      );
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.computeVertexNormals();
    return geo;
  }

  // Complex/concave multi-unit Catastro footprints use beveled ExtrudeGeometry for bug-free sloped hip roofs
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], -pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], -pts[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.18,
    bevelEnabled: true,
    bevelThickness: roofH * 0.55,
    bevelSize: 0.32,
    bevelSegments: 1,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, topY + roofH * 0.45, 0);
  return geo;
}

function buildNeighbors(m) {
  const group = new THREE.Group();
  group.name = 'lanchaDelGenilVillage';

  const buckets = {
    near: {
      white: [],
      cream: [],
      terracotta: [],
      roof: [],
      plinth: [],
      shutters: [],
    },
    far: {
      white: [],
      cream: [],
      terracotta: [],
      roof: [],
      plinth: [],
      shutters: [],
    },
  };

  for (let idx = 0; idx < neighbors.length; idx++) {
    const nb = neighbors[idx];
    if (!nb.pts || nb.pts.length < 3) continue;

    // Strip closing duplicate vertex if present
    const raw = nb.pts;
    const pts =
      raw.length > 3 &&
      Math.hypot(raw[0][0] - raw[raw.length - 1][0], raw[0][1] - raw[raw.length - 1][1]) < 0.05
        ? raw.slice(0, -1)
        : raw;
    if (pts.length < 3) continue;

    const cx = nb.cx ?? pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const cz = nb.cz ?? pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const r = nb.dist ?? Math.hypot(cx, cz);

    const bucket = r <= 55 ? buckets.near : buckets.far;
    const floors = nb.floors === 0 ? 1 : Math.max(1, nb.floors || 1);
    const baseY = terrainHeight(cx, cz) - 2.0;
    const wallH = 2.0 + floors * 3.05;
    const topY = baseY + wallH;
    const roofH = Math.min(2.1, 1.1 + floors * 0.25);

    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], -pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      shape.lineTo(pts[i][0], -pts[i][1]);
    }
    shape.closePath();

    // Stone plinth base
    const plinth = new THREE.ExtrudeGeometry(shape, { depth: 2.35, bevelEnabled: false });
    plinth.rotateX(-Math.PI / 2);
    plinth.translate(0, baseY - 0.1, 0);
    bucket.plinth.push(plinth);

    // Stucco walls
    const walls = new THREE.ExtrudeGeometry(shape, { depth: wallH - 2.1, bevelEnabled: false });
    walls.rotateX(-Math.PI / 2);
    walls.translate(0, baseY + 2.1, 0);

    // Deterministic Andalusian stucco palette (mostly white & cream, occasional terracotta per wiki_04.jpg)
    const mod = idx % 9;
    if (mod === 3) {
      bucket.terracotta.push(walls);
    } else if (mod === 1 || mod === 5 || mod === 7) {
      bucket.cream.push(walls);
    } else {
      bucket.white.push(walls);
    }

    // Hipped Andalusian tile roof
    bucket.roof.push(buildHippedRoofGeom(pts, cx, cz, topY, roofH));

    // Simple shuttered windows on major facade walls for mid/close buildings
    if (r < 140) {
      for (let i = 0; i < pts.length; i++) {
        const [x0, z0] = pts[i];
        const [x1, z1] = pts[(i + 1) % pts.length];
        const edgeLen = Math.hypot(x1 - x0, z1 - z0);
        if (edgeLen < 4.8) continue;

        const yaw = -Math.atan2(z1 - z0, x1 - x0);
        // Outward normal check relative to centroid
        const mx = (x0 + x1) * 0.5;
        const mz = (z0 + z1) * 0.5;
        let nx = -(z1 - z0) / edgeLen;
        let nz = (x1 - x0) / edgeLen;
        if (nx * (mx - cx) + nz * (mz - cz) < 0) {
          nx = -nx;
          nz = -nz;
        }

        const winCount = Math.min(3, Math.floor(edgeLen / 4.2));
        for (let f = 0; f < floors; f++) {
          const wy = baseY + 2.0 + f * 3.05 + 1.45;
          for (let w = 0; w < winCount; w++) {
            const t = (w + 1) / (winCount + 1);
            const wx = lerp(x0, x1, t) + nx * 0.05;
            const wz = lerp(z0, z1, t) + nz * 0.05;
            const shutter = new THREE.BoxGeometry(0.95, 1.15, 0.08);
            shutter.rotateY(yaw);
            shutter.translate(wx, wy, wz);
            bucket.shutters.push(shutter);
          }
        }
      }
    }
  }

  const flushBucket = (b, castShadow, tag) => {
    const entries = [
      [b.white, m.villageStuccoWhite, `${tag}White`],
      [b.cream, m.villageStuccoCream, `${tag}Cream`],
      [b.terracotta, m.villageStuccoTerracotta, `${tag}Terracotta`],
      [b.roof, m.andalusianTile, `${tag}Roofs`],
      [b.plinth, m.sierraStone, `${tag}Plinths`],
      [b.shutters, m.shutterDark, `${tag}Shutters`],
    ];
    for (const [geoms, mat, name] of entries) {
      const mesh = createMergedMesh(geoms, mat, {
        castShadow,
        receiveShadow: true,
        name,
      });
      if (mesh) group.add(mesh);
    }
  };

  flushBucket(buckets.near, true, 'nearNeighbors');
  flushBucket(buckets.far, false, 'farNeighbors');

  return group;
}

// ============================================================================
// 6. Eight Classic Granada Streetlamps
// ============================================================================
function buildStreetLamps(m) {
  const group = new THREE.Group();
  group.name = 'granadaStreetLamps';

  const poleGeoms = [];
  const glowGeoms = [];
  const streetLampLights = [];

  const lampSpots = [
    [-11.0, 23.8, -0.02],
    [-3.0, 24.8, -0.02],
    [7.0, 24.6, -0.02],
    [18.2, 18.0, -0.02],
    [-1.5, 34.4, -2.66],
    [4.6, 46.2, COURT_LEVEL_Y],
    [-28.2, 3.2, -1.2],
    [35.2, 4.2, -0.02],
  ];

  for (let i = 0; i < lampSpots.length; i++) {
    const [lx, lz, groundY] = lampSpots[i];

    // Fluted pedestal base
    const base = new THREE.CylinderGeometry(0.14, 0.2, 0.75, 8);
    base.translate(lx, groundY + 0.375, lz);
    poleGeoms.push(base);

    // Slim classic Granada post
    const shaft = new THREE.CylinderGeometry(0.055, 0.085, 2.35, 8);
    shaft.translate(lx, groundY + 1.9, lz);
    poleGeoms.push(shaft);

    // Lantern collar + crown cap
    const collar = new THREE.CylinderGeometry(0.22, 0.12, 0.12, 6);
    collar.translate(lx, groundY + 3.08, lz);
    poleGeoms.push(collar);

    const cap = new THREE.ConeGeometry(0.28, 0.26, 6);
    cap.translate(lx, groundY + 3.55, lz);
    poleGeoms.push(cap);

    // Glowing hexagonal Granada lantern glass
    const globe = new THREE.CylinderGeometry(0.2, 0.14, 0.36, 6);
    globe.translate(lx, groundY + 3.28, lz);
    glowGeoms.push(globe);

    // Lightweight PointLight (castShadow = false for Intel HD 5500 performance)
    const light = new THREE.PointLight(0xffb45c, 0, 16, 1.6);
    light.castShadow = false;
    light.position.set(lx, groundY + 3.28, lz);
    light.userData.basePhase = i * 0.85;
    group.add(light);
    streetLampLights.push(light);
  }

  const polesMesh = createMergedMesh(poleGeoms, m.darkIron, {
    castShadow: true,
    receiveShadow: true,
    name: 'streetLampPoles',
  });
  const glowMesh = createMergedMesh(glowGeoms, m.streetLampGlow, {
    castShadow: false,
    receiveShadow: false,
    name: 'streetLampLanterns',
  });
  if (polesMesh) group.add(polesMesh);
  if (glowMesh) group.add(glowMesh);

  return { group, streetLampLights };
}

// ============================================================================
// Public Builder Export
// ============================================================================
export function buildEnvironment(mats = {}) {
  const m = resolveMaterials(mats);
  const group = new THREE.Group();
  group.name = 'cerroDelSolEnvironment';

  group.add(buildTerrain(m));
  group.add(buildHardscape(m));

  const roadsMesh = buildRoads(m);
  if (roadsMesh) group.add(roadsMesh);

  const { group: vegGroup, heroCypresses } = buildVegetation(m);
  group.add(vegGroup);

  group.add(buildNeighbors(m));

  const { group: lampsGroup, streetLampLights } = buildStreetLamps(m);
  group.add(lampsGroup);

  let currentNightFactor = 0;

  function setNightMode(nightFactor = 0) {
    currentNightFactor = clamp(nightFactor, 0, 1);
    const intensity = currentNightFactor * 2.5;
    for (let i = 0; i < streetLampLights.length; i++) {
      streetLampLights[i].intensity = intensity;
    }
    if (m.streetLampGlow && 'emissiveIntensity' in m.streetLampGlow) {
      m.streetLampGlow.emissiveIntensity = 0.25 + currentNightFactor * 2.2;
    }
  }

  function update(elapsedTime = 0) {
    // Gentle Mediterranean hillside breeze on the 4 hero stair cypresses
    for (let i = 0; i < heroCypresses.length; i++) {
      const cyp = heroCypresses[i];
      const phase = cyp.userData.phase || 0;
      cyp.rotation.z = Math.sin(elapsedTime * 1.15 + phase) * 0.014;
      cyp.rotation.x = Math.cos(elapsedTime * 0.9 + phase) * 0.009;
    }

    // Subtle warm lantern shimmer when night lighting is active
    if (currentNightFactor > 0.02) {
      const base = currentNightFactor * 2.5;
      for (let i = 0; i < streetLampLights.length; i++) {
        const l = streetLampLights[i];
        const flicker = 1 + 0.035 * Math.sin(elapsedTime * 5.2 + l.userData.basePhase);
        l.intensity = base * flicker;
      }
    }
  }

  return {
    group,
    streetLampLights,
    terrainHeight,
    setNightMode,
    update,
  };
}
