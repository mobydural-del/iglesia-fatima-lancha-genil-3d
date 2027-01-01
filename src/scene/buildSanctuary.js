import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Santuario de Nuestra Señora de Fátima (Lancha del Genil, Granada)
 * — Francisco Prieto-Moreno (1961) —
 * and the 1947 stone ruins of the primitive Ermita.
 *
 * Geographic coordinate system (y = 0 at sanctuary floor / esplanade terrace):
 *   +X = East  (Galeria_Enlace + Torre_Campanario)
 *   -X = West  (Antigua_Ermita_1947 on the west hillside)
 *   -Z = North (Presbiterio_Camarin with wheel rose windows)
 *   +Z = South (Porche_Tres_Cuerpos facing the Genil valley)
 */

// ── Shared Geometry Utilities ────────────────────────────────────────────────

const _tmpMat4 = new THREE.Matrix4();
const _tmpQuat = new THREE.Quaternion();
const _tmpPos = new THREE.Vector3();
const _tmpScale = new THREE.Vector3(1, 1, 1);
const _up = new THREE.Vector3(0, 1, 0);

function assertFiniteGeo(geo, label) {
  const pos = geo.attributes.position;
  if (!pos) return geo;
  for (let i = 0; i < pos.array.length; i++) {
    if (!Number.isFinite(pos.array[i])) {
      throw new Error(`Non-finite vertex in ${label} at index ${i}`);
    }
  }
  return geo;
}

function normalizeGeoForMerge(rawGeo, label = 'geo') {
  let g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    const uv = new Float32Array(count * 2);
    const pos = g.attributes.position;
    for (let i = 0; i < count; i++) {
      uv[i * 2] = pos.getX(i) * 0.25;
      uv[i * 2 + 1] = pos.getY(i) * 0.25;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }
  // Strip any attributes outside position/normal/uv so mergeGeometries succeeds cleanly
  for (const attr of Object.keys(g.attributes)) {
    if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') {
      g.deleteAttribute(attr);
    }
  }
  // Ensure consistent Float32Arrays for normals/uvs
  if (g.attributes.normal && !(g.attributes.normal.array instanceof Float32Array)) {
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(g.attributes.normal.array), 3));
  }
  if (g.attributes.uv && !(g.attributes.uv.array instanceof Float32Array)) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.uv.array), 2));
  }
  assertFiniteGeo(g, label);
  return g;
}

/**
 * Re-projects planar UVs in meters so large masonry/whitewash walls share
 * consistent texel density without stretching.
 */
function applyBoxPlanarUVs(geo, scale = 0.22) {
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ax = Math.abs(nrm.getX(i));
    const ay = Math.abs(nrm.getY(i));
    const az = Math.abs(nrm.getZ(i));
    if (ay >= ax && ay >= az) {
      uv[i * 2] = x * scale;
      uv[i * 2 + 1] = z * scale;
    } else if (ax >= az) {
      uv[i * 2] = z * scale;
      uv[i * 2 + 1] = y * scale;
    } else {
      uv[i * 2] = x * scale;
      uv[i * 2 + 1] = y * scale;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

/**
 * Batches static geometries by material key inside a single named sub-group.
 */
class GeoBatcher {
  constructor(mats, groupName) {
    this.mats = mats;
    this.groupName = groupName;
    this.buckets = new Map();
  }

  add(matKey, rawGeo, matrix = null, opts = {}) {
    const g = normalizeGeoForMerge(rawGeo, `${this.groupName}:${matKey}`);
    if (matrix) g.applyMatrix4(matrix);
    if (opts.recomputeNormals) g.computeVertexNormals();
    if (opts.boxUV) applyBoxPlanarUVs(g, typeof opts.boxUV === 'number' ? opts.boxUV : 0.22);

    if (!this.buckets.has(matKey)) {
      this.buckets.set(matKey, {
        geos: [],
        castShadow: opts.castShadow ?? true,
        receiveShadow: opts.receiveShadow ?? true,
      });
    }
    const bucket = this.buckets.get(matKey);
    bucket.geos.push(g);
    if (opts.castShadow === false) bucket.castShadow = false;
    if (opts.receiveShadow === false) bucket.receiveShadow = false;
  }

  addBox(matKey, w, h, d, x, y, z, rotY = 0, rotX = 0, rotZ = 0, opts = {}) {
    const g = new THREE.BoxGeometry(w, h, d);
    const euler = new THREE.Euler(rotX, rotY, rotZ, 'YXZ');
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(euler),
      _tmpScale,
    );
    this.add(matKey, g, m, { boxUV: opts.boxUV ?? 0.24, ...opts });
    g.dispose();
  }

  addCylinderBetween(matKey, a, b, rTop, rBot = rTop, radialSegs = 8, opts = {}) {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 1e-4) return;
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const g = new THREE.CylinderGeometry(rTop, rBot, len, radialSegs, 1);
    const q = new THREE.Quaternion().setFromUnitVectors(_up, dir.normalize());
    const m = new THREE.Matrix4().compose(mid, q, _tmpScale);
    this.add(matKey, g, m, opts);
    g.dispose();
  }

  addRoofTri(matKey, a, b, c, eaveDir = null, tileScaleU = 0.40, tileScaleV = 0.36) {
    const v1 = new THREE.Vector3().subVectors(b, a);
    const v2 = new THREE.Vector3().subVectors(c, a);
    let n = new THREE.Vector3().crossVectors(v1, v2);
    let pA = a.clone();
    let pB = b.clone();
    let pC = c.clone();
    if (n.y < 0) {
      [pB, pC] = [pC, pB];
      n.negate();
    }
    n.normalize();

    const uAxis = eaveDir
      ? eaveDir.clone().normalize()
      : new THREE.Vector3().subVectors(pB, pA).setY(0).normalize();
    if (uAxis.lengthSq() < 1e-4) uAxis.set(1, 0, 0);
    // vAxis runs up-slope perpendicular to uAxis within the facet plane
    let vAxis = new THREE.Vector3().crossVectors(n, uAxis).normalize();
    if (vAxis.y < 0) vAxis.negate();

    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array([
      pA.x, pA.y, pA.z,
      pB.x, pB.y, pB.z,
      pC.x, pC.y, pC.z,
    ]);
    const normals = new Float32Array([
      n.x, n.y, n.z,
      n.x, n.y, n.z,
      n.x, n.y, n.z,
    ]);
    const projectUV = (p) => {
      const rel = new THREE.Vector3().subVectors(p, pA);
      return [rel.dot(uAxis) * tileScaleU, rel.dot(vAxis) * tileScaleV];
    };
    const [u0, v0] = projectUV(pA);
    const [u1, v1t] = projectUV(pB);
    const [u2, v2t] = projectUV(pC);
    const uvs = new Float32Array([u0, v0, u1, v1t, u2, v2t]);

    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.add(matKey, geo, null, { castShadow: true, receiveShadow: true });
    geo.dispose();
  }

  addRoofQuad(matKey, p0, p1, p2, p3, tileScaleU = 0.40, tileScaleV = 0.36) {
    // p0 -> p1 runs along the eaves; p3 -> p2 runs along the ridge/top
    const eaveDir = new THREE.Vector3().subVectors(p1, p0).setY(0).normalize();
    this.addRoofTri(matKey, p0, p1, p2, eaveDir, tileScaleU, tileScaleV);
    this.addRoofTri(matKey, p0, p2, p3, eaveDir, tileScaleU, tileScaleV);
  }

  /**
   * Builds a thick solid wall prism with an underside soffit and outward normal
   * given a horizontal segment (x0,z0) -> (x1,z1), bottom y0, top y1.
   */
  addWallSegment(matKey, x0, z0, x1, z1, y0, y1, thickness, opts = {}) {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return;
    const rotY = -Math.atan2(dz, dx);
    const cx = (x0 + x1) * 0.5;
    const cz = (z0 + z1) * 0.5;
    const h = y1 - y0;
    this.addBox(matKey, len + (opts.extend ?? 0), h, thickness, cx, y0 + h * 0.5, cz, rotY, 0, 0, opts);
  }

  buildGroup() {
    const group = new THREE.Group();
    group.name = this.groupName;
    for (const [matKey, bucket] of this.buckets.entries()) {
      if (bucket.geos.length === 0) continue;
      const merged = mergeGeometries(bucket.geos, false);
      for (const g of bucket.geos) g.dispose();
      if (!merged) {
        throw new Error(`mergeGeometries failed for ${this.groupName}:${matKey}`);
      }
      const mesh = new THREE.Mesh(merged, this.mats[matKey]);
      mesh.name = `${this.groupName}_${matKey}`;
      mesh.castShadow = bucket.castShadow;
      mesh.receiveShadow = bucket.receiveShadow;
      group.add(mesh);
    }
    return group;
  }
}

/**
 * Adds a delicate Andalusian wrought-iron cross finial on top of roofs/parapets.
 */
function addWroughtIronCross(batcher, matKey, baseMatKey, x, baseY, z, height = 1.75, armWidth = 0.88, thickness = 0.055) {
  // Small turned stone/iron base sphere & neck
  const basePed = new THREE.CylinderGeometry(0.11, 0.19, 0.24, 10);
  basePed.translate(x, baseY + 0.12, z);
  batcher.add(baseMatKey, basePed);
  basePed.dispose();

  const orb = new THREE.SphereGeometry(0.14, 10, 8);
  orb.translate(x, baseY + 0.30, z);
  batcher.add(matKey, orb);
  orb.dispose();

  // Vertical shaft
  const shaftH = height - 0.26;
  batcher.addCylinderBetween(
    matKey,
    new THREE.Vector3(x, baseY + 0.26, z),
    new THREE.Vector3(x, baseY + height, z),
    thickness * 0.8,
    thickness,
    8,
  );
  // Horizontal crossbar
  const armY = baseY + 0.26 + shaftH * 0.68;
  batcher.addCylinderBetween(
    matKey,
    new THREE.Vector3(x - armWidth * 0.5, armY, z),
    new THREE.Vector3(x + armWidth * 0.5, armY, z),
    thickness * 0.78,
    thickness * 0.78,
    8,
  );
  // Small forged fleur tips
  const tipGeo = new THREE.OctahedronGeometry(thickness * 1.45, 0);
  for (const [tx, ty, tz] of [
    [x, baseY + height, z],
    [x - armWidth * 0.5, armY, z],
    [x + armWidth * 0.5, armY, z],
  ]) {
    const t = tipGeo.clone();
    t.translate(tx, ty, tz);
    batcher.add(matKey, t);
    t.dispose();
  }
  tipGeo.dispose();

  // Subtle diagonal scroll rays near crossing
  const braceR = armWidth * 0.18;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      batcher.addCylinderBetween(
        matKey,
        new THREE.Vector3(x + sx * braceR * 0.9, armY, z),
        new THREE.Vector3(x, armY + sy * braceR * 0.9, z),
        thickness * 0.42,
        thickness * 0.42,
        6,
      );
    }
  }
}

/**
 * Adds a tall slender arched/rectangular Andalusian window with dressed stone frame,
 * recessed glass, wrought-iron mullions, and stone sill.
 */
function addSlenderWindow(batcher, matrix, width = 0.86, height = 3.2, arched = true) {
  const pushBox = (matKey, w, h, d, lx, ly, lz, opts = {}) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(lx, ly, lz);
    batcher.add(matKey, g, matrix, { boxUV: opts.boxUV ?? 0.35, ...opts });
    g.dispose();
  };

  // Recessed glazing plane
  const glassShape = new THREE.Shape();
  const hw = width * 0.5;
  const hh = height * 0.5;
  if (arched) {
    const springY = hh - hw;
    glassShape.moveTo(-hw, -hh);
    glassShape.lineTo(hw, -hh);
    glassShape.lineTo(hw, springY);
    glassShape.absarc(0, springY, hw, 0, Math.PI, false);
    glassShape.closePath();
  } else {
    glassShape.moveTo(-hw, -hh);
    glassShape.lineTo(hw, -hh);
    glassShape.lineTo(hw, hh);
    glassShape.lineTo(-hw, hh);
    glassShape.closePath();
  }
  const glassGeo = new THREE.ShapeGeometry(glassShape, 12);
  glassGeo.translate(0, 0, 0.03);
  batcher.add('windowGlass', glassGeo, matrix, { castShadow: false, receiveShadow: false });
  glassGeo.dispose();

  // Dark recess border / jamb frame
  pushBox('sierraStone', 0.13, height - (arched ? hw : 0) + 0.06, 0.16, -hw - 0.06, arched ? -hw * 0.5 : 0, 0.07);
  pushBox('sierraStone', 0.13, height - (arched ? hw : 0) + 0.06, 0.16, hw + 0.06, arched ? -hw * 0.5 : 0, 0.07);
  // Projecting sill
  pushBox('sierraStone', width + 0.36, 0.13, 0.24, 0, -hh - 0.06, 0.09);

  if (arched) {
    const archTrim = new THREE.Shape();
    const ro = hw + 0.13;
    const ri = hw - 0.01;
    archTrim.absarc(0, hh - hw, ro, 0, Math.PI, false);
    archTrim.lineTo(-ri, hh - hw);
    archTrim.absarc(0, hh - hw, ri, Math.PI, 0, true);
    archTrim.closePath();
    const archGeo = new THREE.ExtrudeGeometry(archTrim, { depth: 0.16, bevelEnabled: false, curveSegments: 12 });
    archGeo.translate(0, 0, -0.01);
    batcher.add('sierraStone', archGeo, matrix, { boxUV: 0.45 });
    archGeo.dispose();
  } else {
    pushBox('sierraStone', width + 0.32, 0.14, 0.19, 0, hh + 0.07, 0.08);
  }

  // Wrought-iron vertical center mullion and horizontal transoms
  pushBox('wroughtIron', 0.045, height - 0.06, 0.055, 0, 0, 0.055);
  const bars = height > 2.2 ? 3 : 2;
  for (let i = 1; i <= bars; i++) {
    const by = -hh + (height * i) / (bars + 1) - (arched && i === bars ? hw * 0.3 : 0);
    pushBox('wroughtIron', width - 0.02, 0.04, 0.055, 0, by, 0.055);
  }
}

/**
 * Adds a small wrought-iron Andalusian lantern mounted on a wall face (local +Z outward).
 */
function addWallLantern(batcher, x, y, z, rotY) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromAxisAngle(_up, rotY),
    _tmpScale,
  );
  // Wall backplate
  const plate = new THREE.BoxGeometry(0.14, 0.34, 0.04);
  plate.translate(0, 0, 0.02);
  batcher.add('wroughtIron', plate, m);
  plate.dispose();

  // Horizontal forged arm
  const arm = new THREE.BoxGeometry(0.04, 0.04, 0.34);
  arm.translate(0, 0.10, 0.18);
  batcher.add('wroughtIron', arm, m);
  arm.dispose();

  // Scroll diagonal brace
  const brace = new THREE.BoxGeometry(0.03, 0.24, 0.03);
  brace.rotateX(-0.78);
  brace.translate(0, 0.02, 0.13);
  batcher.add('wroughtIron', brace, m);
  brace.dispose();

  // Glowing glass core
  const core = new THREE.CylinderGeometry(0.11, 0.08, 0.26, 6);
  core.translate(0, -0.06, 0.32);
  batcher.add('streetLampGlow', core, m, { castShadow: false, receiveShadow: false });
  core.dispose();

  // Lantern cap & base finial
  const cap = new THREE.ConeGeometry(0.17, 0.15, 6);
  cap.translate(0, 0.12, 0.32);
  batcher.add('wroughtIron', cap, m);
  cap.dispose();

  const bot = new THREE.ConeGeometry(0.09, 0.10, 6);
  bot.rotateX(Math.PI);
  bot.translate(0, -0.22, 0.32);
  batcher.add('wroughtIron', bot, m);
  bot.dispose();
}

/**
 * Adds a smooth rounded ceramic hip ridge (limatesa) along a roof edge.
 */
function addHipRidge(batcher, matKey, a, b, radius = 0.115) {
  batcher.addCylinderBetween(matKey, a, b, radius, radius * 1.06, 7, { castShadow: true, receiveShadow: true });
}

/**
 * Resolves the shared materials map with lightweight safe fallbacks so standalone tests
 * never throw if an optional material key is omitted.
 */
function resolveMaterials(mats = {}) {
  const safe = { ...mats };
  const fallback = (key, altKey, props) => {
    if (!safe[key]) {
      safe[key] = (altKey && safe[altKey]) ? safe[altKey] : new THREE.MeshStandardMaterial(props);
    }
  };
  fallback('whitewashLime', null, { color: 0xf4efe6, roughness: 0.92, metalness: 0.0 });
  fallback('whitewashWeathered', 'whitewashLime', { color: 0xe7dfd0, roughness: 0.94, metalness: 0.0 });
  fallback('sierraStone', null, { color: 0x9b9284, roughness: 0.88, metalness: 0.0 });
  fallback('ermitaCobble', 'sierraStone', { color: 0xb18f5c, roughness: 0.95, metalness: 0.0 });
  fallback('andalusianTile', null, { color: 0xb8764b, roughness: 0.84, metalness: 0.0 });
  fallback('terraceBrick', 'andalusianTile', { color: 0xa66444, roughness: 0.88, metalness: 0.0 });
  fallback('wroughtIron', null, { color: 0x26282a, roughness: 0.55, metalness: 0.72 });
  fallback('doorWalnut', null, { color: 0x4b2f1c, roughness: 0.76, metalness: 0.05 });
  fallback('roseGlass', null, { color: 0x1b222c, roughness: 0.25, metalness: 0.35 });
  fallback('windowGlass', null, { color: 0x22303c, roughness: 0.20, metalness: 0.30 });
  fallback('azulejoFatima', null, { color: 0x2a5ea8, roughness: 0.28, metalness: 0.05 });
  fallback('bronzeBell', null, { color: 0x6b5835, roughness: 0.42, metalness: 0.78 });
  fallback('streetLampGlow', null, { color: 0xffdf9e, emissive: 0xffc663, emissiveIntensity: 1.2, roughness: 0.3 });
  return safe;
}

// ── 1. Nave_Abanico (Fan-Shaped Radial Nave & 8-Facet Polyhedral Roof) ───────

function buildNaveAbanico(mats) {
  const b = new GeoBatcher(mats, 'Nave_Abanico');

  const baseY = -1.8;
  const plinthTop = 1.1;
  const wallTop = 7.2;
  const apex = new THREE.Vector3(2.2, 11.6, 3.2);

  // Real Catastro southern arc circle fit (part2)
  const arcCx = -6.40;
  const arcCz = -20.06;
  const arcR = 36.41;

  // Perimeter corners for smooth curved whitewashed nave wall (Catastro part2)
  const wallPoly = [];
  const aStart = 44.7 * Math.PI / 180; // (19.52, 5.55)
  const aEnd = 96.6 * Math.PI / 180;   // (-10.58, 16.10)
  const arcSteps = 18;
  for (let i = 0; i <= arcSteps; i++) {
    const a = aStart + (aEnd - aStart) * (i / arcSteps);
    wallPoly.push([arcCx + arcR * Math.cos(a), arcCz + arcR * Math.sin(a)]);
  }
  // West flank & rear returns closing watertight against Presbiterio_Camarin & Annexes
  wallPoly.push([-8.10, 7.43]);
  wallPoly.push([-10.67, 1.77]);
  wallPoly.push([-8.80, -3.40]);
  wallPoly.push([8.20, -4.20]);
  wallPoly.push([11.35, -1.79]);

  // Extrude solid whitewashed nave core + dressed stone plinth
  const shape = new THREE.Shape();
  shape.moveTo(wallPoly[0][0], -wallPoly[0][1]);
  for (let i = 1; i < wallPoly.length; i++) {
    shape.lineTo(wallPoly[i][0], -wallPoly[i][1]);
  }
  shape.closePath();

  const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: wallTop - plinthTop, bevelEnabled: false });
  bodyGeo.rotateX(-Math.PI / 2);
  bodyGeo.translate(0, plinthTop, 0);
  b.add('whitewashLime', bodyGeo, null, { boxUV: 0.18 });
  bodyGeo.dispose();

  // Slightly proud sierraStone plinth base grounded down to y = -1.8m
  const plinthPts = [];
  for (let i = 0; i < wallPoly.length; i++) {
    const p = new THREE.Vector2(wallPoly[i][0], wallPoly[i][1]);
    const prev = new THREE.Vector2(wallPoly[(i - 1 + wallPoly.length) % wallPoly.length][0], wallPoly[(i - 1 + wallPoly.length) % wallPoly.length][1]);
    const next = new THREE.Vector2(wallPoly[(i + 1) % wallPoly.length][0], wallPoly[(i + 1) % wallPoly.length][1]);
    const t1 = p.clone().sub(prev).normalize();
    const t2 = next.clone().sub(p).normalize();
    // Outward normal (polygon runs clockwise in XZ -> +90° yields outward, verify via apex)
    let n = new THREE.Vector2(-t1.y, t1.x).add(new THREE.Vector2(-t2.y, t2.x)).normalize();
    if (n.dot(p.clone().sub(new THREE.Vector2(apex.x, apex.z))) < 0) n.negate();
    plinthPts.push([p.x + n.x * 0.11, p.y + n.y * 0.11]);
  }
  const plinthShape = new THREE.Shape();
  plinthShape.moveTo(plinthPts[0][0], -plinthPts[0][1]);
  for (let i = 1; i < plinthPts.length; i++) plinthShape.lineTo(plinthPts[i][0], -plinthPts[i][1]);
  plinthShape.closePath();
  const plinthGeo = new THREE.ExtrudeGeometry(plinthShape, { depth: plinthTop - baseY, bevelEnabled: false });
  plinthGeo.rotateX(-Math.PI / 2);
  plinthGeo.translate(0, baseY, 0);
  b.add('sierraStone', plinthGeo, null, { boxUV: 0.25 });
  plinthGeo.dispose();

  // Signature 8-Facet Radial Fan Roof (pnoa_overhead.jpg)
  // 9 radial eaves stations wrapping from East shoulder -> South curve -> West shoulder
  const eavesBase = [
    [8.60, -3.50],   // R0: East presbytery shoulder
    [11.35, -1.79],  // R1: East flank (pt8, near Galeria_Enlace)
    [19.52, 5.55],   // R2: East fan corner (pt9)
    [13.30, 10.55],  // R3: SE arc
    [6.11, 14.10],   // R4: SSE arc
    [-1.62, 15.99],  // R5: S center arc (behind central portico)
    [-10.58, 16.10], // R6: West fan corner (pt0)
    [-8.10, 7.43],   // R7: West flank (pt1)
    [-10.67, 1.77],  // R8: West shoulder (pt2)
  ];

  // Push eaves vertices outward by 0.62m from the apex for authentic Andalusian overhang
  const overhang = 0.62;
  const eavesPts = eavesBase.map(([x, z], idx) => {
    const dir = new THREE.Vector2(x - apex.x, z - apex.z).normalize();
    const oh = (idx === 0 || idx === 8) ? 0.35 : overhang;
    return new THREE.Vector3(x + dir.x * oh, wallTop - 0.08, z + dir.y * oh);
  });

  // Back saddle closure vertex tucked inside the Presbytery cube
  const backClosure = new THREE.Vector3(-5.8, wallTop + 0.15, -3.6);

  // Build the 8 unmistakable radiating facets + subtle pale ceramic hip ridges (limatesas)
  for (let i = 0; i < 8; i++) {
    const pA = eavesPts[i];
    const pB = eavesPts[i + 1];
    const eaveDir = new THREE.Vector3().subVectors(pB, pA).setY(0).normalize();
    b.addRoofTri('andalusianTile', apex, pA, pB, eaveDir, 0.38, 0.36);

    // Subtle terracotta eaves fascia/cornice board along each facet edge
    const edgeMid = new THREE.Vector3().addVectors(pA, pB).multiplyScalar(0.5);
    const len = pA.distanceTo(pB);
    const rotY = -Math.atan2(pB.z - pA.z, pB.x - pA.x);
    b.addBox('terraceBrick', len + 0.16, 0.22, 0.24, edgeMid.x, wallTop - 0.20, edgeMid.z, rotY);

    // Delicate whitewashed eaves bracket cornice just under the fascia
    const inward = new THREE.Vector3(-Math.sin(rotY), 0, -Math.cos(rotY));
    if (inward.dot(new THREE.Vector3(apex.x - edgeMid.x, 0, apex.z - edgeMid.z)) < 0) inward.negate();
    b.addBox(
      'whitewashWeathered',
      len + 0.04,
      0.20,
      0.34,
      edgeMid.x + inward.x * 0.24,
      wallTop - 0.38,
      edgeMid.z + inward.z * 0.24,
      rotY,
    );
  }

  // Closure saddle facets linking West shoulder (R8) & East shoulder (R0) behind the Presbytery
  b.addRoofTri('andalusianTile', apex, eavesPts[8], backClosure, new THREE.Vector3(1, 0, 0), 0.36, 0.36);
  b.addRoofTri('andalusianTile', apex, backClosure, eavesPts[0], new THREE.Vector3(1, 0, 0), 0.36, 0.36);

  // Raised cream ceramic radial hip ridges (limatesas) — signature star pattern from pnoa_overhead.jpg!
  const ridgeLift = new THREE.Vector3(0, 0.08, 0);
  const apexTop = apex.clone().add(ridgeLift);
  for (let i = 0; i <= 8; i++) {
    addHipRidge(b, 'whitewashWeathered', apexTop, eavesPts[i].clone().add(ridgeLift), i === 0 || i === 8 ? 0.09 : 0.125);
  }
  // Ceramic conical finial cap uniting all 8 limatesas at the apex
  const capCone = new THREE.CylinderGeometry(0.16, 0.44, 0.34, 8);
  capCone.translate(apex.x, apex.y + 0.17, apex.z);
  b.add('whitewashWeathered', capCone);
  capCone.dispose();
  const capOrb = new THREE.SphereGeometry(0.14, 10, 8);
  capOrb.translate(apex.x, apex.y + 0.40, apex.z);
  b.add('terraceBrick', capOrb);
  capOrb.dispose();

  // Tall slender flank windows along East & West fan walls
  const addWallWindowOnEdge = (ax, az, bx, bz, t, cy, w, h, arched = true) => {
    const px = THREE.MathUtils.lerp(ax, bx, t);
    const pz = THREE.MathUtils.lerp(az, bz, t);
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    // Outward normal away from apex
    let nx = -dz / len;
    let nz = dx / len;
    if (nx * (px - apex.x) + nz * (pz - apex.z) < 0) {
      nx = -nx;
      nz = -nz;
    }
    const rotY = Math.atan2(nx, nz);
    const mat = new THREE.Matrix4().compose(
      new THREE.Vector3(px + nx * 0.02, cy, pz + nz * 0.02),
      new THREE.Quaternion().setFromAxisAngle(_up, rotY),
      _tmpScale,
    );
    addSlenderWindow(b, mat, w, h, arched);
  };

  // East fan flank (pt8 -> pt9): 3 slender arched windows
  addWallWindowOnEdge(11.35, -1.79, 19.52, 5.55, 0.24, 4.15, 0.88, 3.35, true);
  addWallWindowOnEdge(11.35, -1.79, 19.52, 5.55, 0.50, 4.15, 0.88, 3.35, true);
  addWallWindowOnEdge(11.35, -1.79, 19.52, 5.55, 0.76, 4.15, 0.88, 3.35, true);

  // West fan flank (pt0 -> pt1 and pt1 -> pt2): 3 slender arched windows
  addWallWindowOnEdge(-10.58, 16.10, -8.10, 7.43, 0.30, 4.15, 0.88, 3.35, true);
  addWallWindowOnEdge(-10.58, 16.10, -8.10, 7.43, 0.72, 4.15, 0.88, 3.35, true);
  addWallWindowOnEdge(-8.10, 7.43, -10.67, 1.77, 0.52, 4.15, 0.84, 3.15, true);

  // Small high clerestory transom windows above the portico roof (flanking the central azulejo attic)
  for (const angDeg of [64.5, 70.5, 84.5, 90.5]) {
    const a = angDeg * Math.PI / 180;
    const wx = arcCx + (arcR + 0.03) * Math.cos(a);
    const wz = arcCz + (arcR + 0.03) * Math.sin(a);
    const rotY = Math.atan2(Math.cos(a), Math.sin(a));
    const mat = new THREE.Matrix4().compose(
      new THREE.Vector3(wx, 6.28, wz),
      new THREE.Quaternion().setFromAxisAngle(_up, rotY),
      _tmpScale,
    );
    addSlenderWindow(b, mat, 1.05, 0.76, false);
  }

  return b.buildGroup();
}

// ── 2. Porche_Tres_Cuerpos (Curved 3-Bay Segmental-Arched Front Portico) ─────

function buildPorcheTresCuerpos(mats) {
  const b = new GeoBatcher(mats, 'Porche_Tres_Cuerpos');

  const arcCx = -6.40;
  const arcCz = -20.06;
  const rWall = 36.41;
  const rFront = 40.25;
  const roofY = 5.45;
  const parapetTop = 5.82;
  const baseY = -1.8;

  // Catastro part3 lower curved terrace apron (exact polygon)
  const part3 = [
    [24.49, 6.21],
    [16.23, 16.88],
    [0.16, 22.44],
    [-12.80, 21.55],
    [-12.80, 15.77],
    [-10.58, 16.10],
    [-5.0, 16.33],
    [1.49, 15.44],
    [7.62, 13.55],
    [13.30, 10.55],
    [19.52, 5.55],
    [21.65, 3.10],
  ];
  const apronShape = new THREE.Shape();
  apronShape.moveTo(part3[0][0], -part3[0][1]);
  for (let i = 1; i < part3.length; i++) apronShape.lineTo(part3[i][0], -part3[i][1]);
  apronShape.closePath();
  const apronGeo = new THREE.ExtrudeGeometry(apronShape, { depth: 0.14 - baseY, bevelEnabled: false });
  apronGeo.rotateX(-Math.PI / 2);
  apronGeo.translate(0, baseY, 0);
  b.add('sierraStone', apronGeo, null, { boxUV: 0.22 });
  apronGeo.dispose();

  // Outer coping lip along the 3 visible terrace edges of part3
  const copingEdges = [[24.49, 6.21, 16.23, 16.88], [16.23, 16.88, 0.16, 22.44], [0.16, 22.44, -12.80, 21.55]];
  for (const [x0, z0, x1, z1] of copingEdges) {
    b.addWallSegment('terraceBrick', x0, z0, x1, z1, 0.08, 0.20, 0.32, { extend: 0.18 });
  }
  // Low stone terrace cheek parapet walls framing the East & West approach wings
  b.addWallSegment('whitewashLime', 24.1, 6.5, 16.2, 16.6, 0.12, 0.92, 0.42);
  b.addWallSegment('sierraStone', 24.2, 6.4, 16.1, 16.7, 0.92, 1.05, 0.50);
  b.addWallSegment('whitewashLime', -12.5, 21.2, -12.5, 16.0, 0.12, 0.92, 0.42);
  b.addWallSegment('sierraStone', -12.5, 21.3, -12.5, 15.9, 0.92, 1.05, 0.50);

  // Three monumental segmental-arched entrance bays spanning 62°..93° (central bay at 77.5° -> x≈2.3, z≈19.2)
  const bayAnglesDeg = [62.0, 72.33, 82.67, 93.0];
  const ptOnArc = (deg, radius) => {
    const a = deg * Math.PI / 180;
    return new THREE.Vector3(arcCx + radius * Math.cos(a), 0, arcCz + radius * Math.sin(a));
  };

  // Helper: segmental arch wall spanning between two piers in local XY, extruded depth = thickness along Z
  const buildSegmentalArchBay = (pLeft, pRight, wallH, thickness, archSpringY, archCrownY, pierHalfW) => {
    const chord = pLeft.distanceTo(pRight);
    const halfSpan = chord * 0.5;
    const clearHalf = halfSpan - pierHalfW;
    const rise = archCrownY - archSpringY;
    // Exact circular arc passing through (-clearHalf, springY), (0, crownY), (clearHalf, springY)
    const R = (clearHalf * clearHalf + rise * rise) / (2 * rise);
    const cy = archCrownY - R;
    const arcTheta = Math.asin(Math.min(0.999, clearHalf / R));

    const shape = new THREE.Shape();
    shape.moveTo(-halfSpan, 0);
    shape.lineTo(-clearHalf, 0);
    shape.lineTo(-clearHalf, archSpringY);
    // Trace segmental arch clockwise from left to right
    const segs = 16;
    for (let s = 1; s <= segs; s++) {
      const ang = (Math.PI * 0.5 + arcTheta) - (2 * arcTheta) * (s / segs);
      shape.lineTo(R * Math.cos(ang), cy + R * Math.sin(ang));
    }
    shape.lineTo(clearHalf, 0);
    shape.lineTo(halfSpan, 0);
    shape.lineTo(halfSpan, wallH);
    shape.lineTo(-halfSpan, wallH);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 12 });
    geo.translate(0, 0, -thickness * 0.5);

    const mid = new THREE.Vector3().addVectors(pLeft, pRight).multiplyScalar(0.5);
    const dir = new THREE.Vector3().subVectors(pRight, pLeft).normalize();
    // Local +X runs pLeft -> pRight; local +Z should point outward (+S / away from arc center)
    const outward = new THREE.Vector3(-dir.z, 0, dir.x);
    if (outward.dot(new THREE.Vector3(mid.x - arcCx, 0, mid.z - arcCz)) < 0) outward.negate();
    const rotY = Math.atan2(outward.x, outward.z);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(mid.x, 0.14, mid.z),
      new THREE.Quaternion().setFromAxisAngle(_up, rotY),
      _tmpScale,
    );

    b.add('whitewashLime', geo, m, { boxUV: 0.22 });
    geo.dispose();

    // Subtle proud dressed stone archivolt band framing the segmental arch
    const bandOuterR = R + 0.22;
    const bandInnerR = R - 0.01;
    const bandShape = new THREE.Shape();
    for (let s = 0; s <= segs; s++) {
      const ang = (Math.PI * 0.5 + arcTheta) - (2 * arcTheta) * (s / segs);
      const px = bandOuterR * Math.cos(ang);
      const py = cy + bandOuterR * Math.sin(ang);
      if (s === 0) bandShape.moveTo(px, py);
      else bandShape.lineTo(px, py);
    }
    for (let s = segs; s >= 0; s--) {
      const ang = (Math.PI * 0.5 + arcTheta) - (2 * arcTheta) * (s / segs);
      bandShape.lineTo(bandInnerR * Math.cos(ang), cy + bandInnerR * Math.sin(ang));
    }
    bandShape.closePath();
    const bandGeo = new THREE.ExtrudeGeometry(bandShape, { depth: thickness + 0.10, bevelEnabled: false });
    bandGeo.translate(0, 0, -(thickness + 0.10) * 0.5);
    b.add('sierraStone', bandGeo, m, { boxUV: 0.35 });
    bandGeo.dispose();

    // Keystone at crown
    const ks = new THREE.BoxGeometry(0.42, 0.56, thickness + 0.18);
    ks.translate(0, archCrownY + 0.16, 0);
    b.add('sierraStone', ks, m, { boxUV: 0.4 });
    ks.dispose();

    // Dressed stone imposts & plinths at both inner pier faces
    for (const side of [-1, 1]) {
      const imp = new THREE.BoxGeometry(pierHalfW + 0.16, 0.20, thickness + 0.18);
      imp.translate(side * (clearHalf + pierHalfW * 0.5), archSpringY - 0.08, 0);
      b.add('sierraStone', imp, m, { boxUV: 0.4 });
      imp.dispose();

      const basePl = new THREE.BoxGeometry(pierHalfW + 0.18, 0.96, thickness + 0.16);
      basePl.translate(side * (clearHalf + pierHalfW * 0.5), 0.48, 0);
      b.add('sierraStone', basePl, m, { boxUV: 0.35 });
      basePl.dispose();
    }

    // Flat porch ceiling deck bridging from front bay back to the curved nave wall
    const backLeft = ptOnArc(THREE.MathUtils.radToDeg(Math.atan2(pLeft.z - arcCz, pLeft.x - arcCx)), rWall - 0.2);
    const backRight = ptOnArc(THREE.MathUtils.radToDeg(Math.atan2(pRight.z - arcCz, pRight.x - arcCx)), rWall - 0.2);
    const frontLeft = pLeft.clone().add(outward.clone().multiplyScalar(0.75));
    const frontRight = pRight.clone().add(outward.clone().multiplyScalar(0.75));

    const roofShape = new THREE.Shape();
    roofShape.moveTo(backLeft.x, -backLeft.z);
    roofShape.lineTo(frontLeft.x, -frontLeft.z);
    roofShape.lineTo(frontRight.x, -frontRight.z);
    roofShape.lineTo(backRight.x, -backRight.z);
    roofShape.closePath();
    const slabGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 0.62, bevelEnabled: false });
    slabGeo.rotateX(-Math.PI / 2);
    slabGeo.translate(0, roofY - 0.58, 0);
    b.add('whitewashWeathered', slabGeo, null, { boxUV: 0.2 });
    slabGeo.dispose();

    // Terracotta coping edge & low parapet across bay front
    const para = new THREE.BoxGeometry(chord + 0.55, parapetTop - roofY, 0.42);
    para.translate(0, roofY + (parapetTop - roofY) * 0.5 - 0.14, 0.28);
    b.add('whitewashLime', para, m, { boxUV: 0.24 });
    para.dispose();

    const coping = new THREE.BoxGeometry(chord + 0.72, 0.15, 0.62);
    coping.translate(0, parapetTop - 0.06, 0.30);
    b.add('terraceBrick', coping, m, { boxUV: 0.35 });
    coping.dispose();

    return { mid, rotY, outward, m };
  };

  // Build the 3 curved bays (note: pLeft = higher angle = West, pRight = lower angle = East so outward = +Z = South)
  const bayInfos = [];
  for (let i = 0; i < 3; i++) {
    const pLeft = ptOnArc(bayAnglesDeg[i + 1], rFront);
    const pRight = ptOnArc(bayAnglesDeg[i], rFront);
    const info = buildSegmentalArchBay(pLeft, pRight, roofY - 0.14, 0.92, 2.75, 4.30, 0.58);
    bayInfos.push(info);
  }

  // Solid broad whitewashed buttress piers at all 4 pier joints for monumental depth
  for (let i = 0; i < 4; i++) {
    const deg = bayAnglesDeg[i];
    const p = ptOnArc(deg, rFront + 0.05);
    const a = deg * Math.PI / 180;
    const rotY = Math.atan2(Math.cos(a), Math.sin(a));
    b.addBox('sierraStone', 1.46, 1.05 - baseY, 1.24, p.x, (1.05 + baseY) * 0.5, p.z, rotY, 0, 0, { boxUV: 0.3 });
    b.addBox('whitewashLime', 1.34, roofY - 1.05, 1.12, p.x, 1.05 + (roofY - 1.05) * 0.5, p.z, rotY, 0, 0, { boxUV: 0.24 });
    b.addBox('sierraStone', 1.50, 0.20, 1.30, p.x, 2.86, p.z, rotY, 0, 0, { boxUV: 0.35 });
    b.addBox('terraceBrick', 1.58, 0.16, 1.38, p.x, parapetTop + 0.08, p.z, rotY, 0, 0, { boxUV: 0.35 });
  }

  // Open side return segmental arches on East (62°) and West (93°) ends of the porch
  for (const [deg, isEast] of [[62.0, true], [93.0, false]]) {
    const pOuter = ptOnArc(deg, rFront);
    const pInner = ptOnArc(deg, rWall);
    const pL = isEast ? pInner : pOuter;
    const pR = isEast ? pOuter : pInner;
    buildSegmentalArchBay(pL, pR, roofY - 0.14, 0.68, 2.75, 4.10, 0.42);
  }

  // Three pairs of carved Andalusian walnut double doors (normalized [0..1]×[0..1] UV!)
  // + thresholds, jambs, lintels, knockers, and flanking wrought-iron wall lanterns
  const doorSpecs = [
    { deg: 67.16, w: 2.20, h: 3.18 }, // East bay door
    { deg: 77.50, w: 2.78, h: 3.58 }, // Main central sanctuary door
    { deg: 87.84, w: 2.20, h: 3.18 }, // West bay door
  ];
  for (const spec of doorSpecs) {
    const p = ptOnArc(spec.deg, rWall + 0.14);
    const a = spec.deg * Math.PI / 180;
    const nx = Math.cos(a);
    const nz = Math.sin(a);
    const rotY = Math.atan2(nx, nz);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(p.x, 0.14, p.z),
      new THREE.Quaternion().setFromAxisAngle(_up, rotY),
      _tmpScale,
    );

    // Normalized [0..1]×[0..1] carved walnut double-door panel (proud of stone plinth!)
    const doorGeo = new THREE.PlaneGeometry(spec.w, spec.h);
    doorGeo.translate(0, spec.h * 0.5 + 0.12, 0.06);
    b.add('doorWalnut', doorGeo, m, { castShadow: false, receiveShadow: true });
    doorGeo.dispose();

    // Stone threshold, jambs & molded lintel anchored cleanly back into the nave wall
    const thresh = new THREE.BoxGeometry(spec.w + 0.54, 0.14, 0.72);
    thresh.translate(0, 0.07, 0.08);
    b.add('sierraStone', thresh, m, { boxUV: 0.35 });
    thresh.dispose();

    for (const sx of [-1, 1]) {
      const jamb = new THREE.BoxGeometry(0.24, spec.h + 0.14, 0.36);
      jamb.translate(sx * (spec.w * 0.5 + 0.12), (spec.h + 0.14) * 0.5 + 0.06, -0.02);
      b.add('sierraStone', jamb, m, { boxUV: 0.35 });
      jamb.dispose();
    }
    const lintel = new THREE.BoxGeometry(spec.w + 0.68, 0.30, 0.42);
    lintel.translate(0, spec.h + 0.26, 0.01);
    b.add('sierraStone', lintel, m, { boxUV: 0.35 });
    lintel.dispose();

    // Central dark wood/iron astragal strip & pair of bronze ring knockers
    const astragal = new THREE.BoxGeometry(0.06, spec.h, 0.05);
    astragal.translate(0, spec.h * 0.5 + 0.12, 0.085);
    b.add('wroughtIron', astragal, m);
    astragal.dispose();

    for (const sx of [-1, 1]) {
      const ring = new THREE.TorusGeometry(0.075, 0.016, 6, 12);
      ring.translate(sx * 0.20, 1.38, 0.10);
      b.add('bronzeBell', ring, m);
      ring.dispose();
    }
  }

  // Four wrought-iron wall lanterns tucked between and flanking the 3 entrance doors
  for (const deg of [63.8, 72.33, 82.67, 91.2]) {
    const p = ptOnArc(deg, rWall + 0.08);
    const a = deg * Math.PI / 180;
    addWallLantern(b, p.x, 2.58, p.z, Math.atan2(Math.cos(a), Math.sin(a)));
  }

  // Central attic pediment above the middle bay (77.5°):
  // Granada Fajalauza Azulejo Plaque (UV-normalized [0..1]×[0..1]) + Sanctuary Cross
  const attPos = ptOnArc(77.50, rFront + 0.12);
  const attAngle = 77.50 * Math.PI / 180;
  const attRotY = Math.atan2(Math.cos(attAngle), Math.sin(attAngle));
  const attMat = new THREE.Matrix4().compose(
    new THREE.Vector3(attPos.x, parapetTop, attPos.z),
    new THREE.Quaternion().setFromAxisAngle(_up, attRotY),
    _tmpScale,
  );

  // Raised whitewashed attic plaque surround
  const attic = new THREE.BoxGeometry(3.05, 1.65, 0.62);
  attic.translate(0, 0.82, 0.05);
  b.add('whitewashLime', attic, attMat, { boxUV: 0.25 });
  attic.dispose();

  const atticCap = new THREE.BoxGeometry(3.40, 0.18, 0.82);
  atticCap.translate(0, 1.72, 0.07);
  b.add('terraceBrick', atticCap, attMat, { boxUV: 0.35 });
  atticCap.dispose();

  // Molded stone frame around the Azulejo plaque
  for (const [fw, fh, fx, fy] of [
    [2.32, 0.12, 0, 1.54],
    [2.32, 0.12, 0, 0.14],
    [0.12, 1.44, -1.10, 0.84],
    [0.12, 1.44, 1.10, 0.84],
  ]) {
    const f = new THREE.BoxGeometry(fw, fh, 0.12);
    f.translate(fx, fy, 0.39);
    b.add('sierraStone', f, attMat, { boxUV: 0.4 });
    f.dispose();
  }

  // Normalized [0..1]×[0..1] Granada Fajalauza Azulejo Plaque
  const azulejoGeo = new THREE.PlaneGeometry(2.08, 1.30);
  azulejoGeo.translate(0, 0.84, 0.395);
  b.add('azulejoFatima', azulejoGeo, attMat, { castShadow: false, receiveShadow: true });
  azulejoGeo.dispose();

  // Slender Sanctuary Cross rising straight from the central attic pedestal
  addWroughtIronCross(
    b,
    'wroughtIron',
    'sierraStone',
    attPos.x,
    parapetTop + 1.80,
    attPos.z,
    2.15,
    1.12,
    0.058,
  );

  // Two broad welcoming entrance steps centered along the portico apron
  const stepAng = 77.50 * Math.PI / 180;
  const stepDir = new THREE.Vector3(Math.cos(stepAng), 0, Math.sin(stepAng));
  const stepBase = ptOnArc(77.50, rFront + 1.85);
  for (let s = 0; s < 2; s++) {
    const sp = stepBase.clone().add(stepDir.clone().multiplyScalar(s * 0.55));
    b.addBox('sierraStone', 17.5 + s * 1.1, 0.12, 0.62, sp.x, 0.08 - s * 0.10, sp.z, attRotY, 0, 0, { boxUV: 0.25 });
  }

  return b.buildGroup();
}

// ── 3. Presbiterio_Camarin (Tall Square White Presbytery + 3 Rose Windows) ───

function buildPresbiterioCamarin(mats) {
  const b = new GeoBatcher(mats, 'Presbiterio_Camarin');

  // Local group aligned with Catastro seg 4 (angle -21.7° in XZ => rotY = +21.7° in Three.js)
  const rotY = 21.7 * Math.PI / 180;
  const pCx = -2.0;
  const pCz = -7.8;
  const rootMat = new THREE.Matrix4().compose(
    new THREE.Vector3(pCx, 0, pCz),
    new THREE.Quaternion().setFromAxisAngle(_up, rotY),
    _tmpScale,
  );

  const W = 12.2; // local X width
  const D = 11.4; // local Z depth
  const hw = W * 0.5;
  const hd = D * 0.5;
  const baseY = -2.2;
  const plinthTop = 1.25;
  const corniceY = 14.6;
  const wallThick = 0.52;
  const roseY = 10.6;
  const roseR = 2.15;

  const pushBoxL = (matKey, w, h, d, lx, ly, lz, ry = 0, opts = {}) => {
    const g = new THREE.BoxGeometry(w, h, d);
    const mLocal = new THREE.Matrix4().compose(
      new THREE.Vector3(lx, ly, lz),
      new THREE.Quaternion().setFromAxisAngle(_up, ry),
      _tmpScale,
    );
    const m = rootMat.clone().multiply(mLocal);
    b.add(matKey, g, m, { boxUV: opts.boxUV ?? 0.2, ...opts });
    g.dispose();
  };

  // Solid interior backing core up to y = 7.8m + base stone plinth grounded to -2.2m
  pushBoxL('sierraStone', W + 0.28, plinthTop - baseY, D + 0.28, 0, (plinthTop + baseY) * 0.5, 0, 0, { boxUV: 0.25 });
  pushBoxL('whitewashLime', W - 0.8, 7.8 - plinthTop, D - 0.8, 0, plinthTop + (7.8 - plinthTop) * 0.5, 0, 0, { boxUV: 0.16 });
  // Dark interior backing box behind rose windows so light never leaks straight through the cube
  pushBoxL('wroughtIron', W - 1.6, 5.8, D - 1.6, 0, 10.6, 0, 0, { castShadow: false, receiveShadow: false });

  // Helper: build a full wall face with a real circular cutout (ZERO z-fighting!) + iconic 16-spoke rose window
  const buildRoseWall = (faceWidth, faceRotY, outDist) => {
    const wallLocal = new THREE.Matrix4().compose(
      new THREE.Vector3(Math.sin(faceRotY) * outDist, 0, Math.cos(faceRotY) * outDist),
      new THREE.Quaternion().setFromAxisAngle(_up, faceRotY),
      _tmpScale,
    );
    const m = rootMat.clone().multiply(wallLocal);

    // Wall slab with real circular aperture hole
    const wallShape = new THREE.Shape();
    const fhw = faceWidth * 0.5;
    wallShape.moveTo(-fhw, plinthTop);
    wallShape.lineTo(fhw, plinthTop);
    wallShape.lineTo(fhw, corniceY);
    wallShape.lineTo(-fhw, corniceY);
    wallShape.closePath();

    const hole = new THREE.Path();
    hole.absarc(0, roseY, roseR, 0, Math.PI * 2, true);
    wallShape.holes.push(hole);

    const wallGeo = new THREE.ExtrudeGeometry(wallShape, { depth: wallThick, bevelEnabled: false, curveSegments: 28 });
    wallGeo.translate(0, 0, -wallThick);
    b.add('whitewashLime', wallGeo, m, { boxUV: 0.15 });
    wallGeo.dispose();

    // Inner circular stone reveal sleeve framing the deep recessed stained glass
    const trimShape = new THREE.Shape();
    trimShape.absarc(0, roseY, roseR + 0.20, 0, Math.PI * 2, false);
    const trimHole = new THREE.Path();
    trimHole.absarc(0, roseY, roseR - 0.04, 0, Math.PI * 2, true);
    trimShape.holes.push(trimHole);
    const trimGeo = new THREE.ExtrudeGeometry(trimShape, { depth: 0.34, bevelEnabled: false, curveSegments: 28 });
    trimGeo.translate(0, 0, -0.26);
    b.add('sierraStone', trimGeo, m, { boxUV: 0.38 });
    trimGeo.dispose();

    // Recessed circular leaded stained glass disc — UV-normalized [0..1]×[0..1]!
    const glassGeo = new THREE.CircleGeometry(roseR - 0.01, 28);
    glassGeo.translate(0, roseY, -0.22);
    b.add('roseGlass', glassGeo, m, { castShadow: false, receiveShadow: false });
    glassGeo.dispose();

    // Iconic 16-spoke wrought-iron wheel tracery (wiki_02.jpg!)
    const traceryZ = -0.10;
    // Outer ring, middle ring, inner hub ring
    for (const [r, tube] of [
      [roseR - 0.12, 0.055],
      [roseR * 0.62, 0.042],
      [roseR * 0.22, 0.050],
    ]) {
      const ringGeo = new THREE.TorusGeometry(r, tube, 6, 28);
      ringGeo.translate(0, roseY, traceryZ);
      b.add('wroughtIron', ringGeo, m);
      ringGeo.dispose();
    }
    // 16 crisp radial spokes from hub to outer rim
    const spokeCount = 16;
    const spokeLen = roseR - 0.10 - roseR * 0.22;
    const spokeMidR = (roseR - 0.10 + roseR * 0.22) * 0.5;
    for (let i = 0; i < spokeCount; i++) {
      const a = (i / spokeCount) * Math.PI * 2;
      const spoke = new THREE.BoxGeometry(0.058, spokeLen, 0.065);
      spoke.translate(0, spokeMidR, 0);
      spoke.rotateZ(a);
      spoke.translate(0, roseY, traceryZ);
      b.add('wroughtIron', spoke, m);
      spoke.dispose();

      // Small outer scalloped circular petal cusps between spokes (wiki_02.jpg detail!)
      const petalAng = ((i + 0.5) / spokeCount) * Math.PI * 2;
      const pr = roseR * 0.81;
      const petal = new THREE.TorusGeometry(0.18, 0.032, 5, 10);
      petal.translate(Math.cos(petalAng) * pr, roseY + Math.sin(petalAng) * pr, traceryZ);
      b.add('wroughtIron', petal, m);
      petal.dispose();
    }
    // Center medallion ring boss
    const boss = new THREE.CylinderGeometry(0.24, 0.24, 0.08, 12);
    boss.rotateX(Math.PI / 2);
    boss.translate(0, roseY, traceryZ);
    b.add('sierraStone', boss, m);
    boss.dispose();
  };

  // Three iconic Rose Windows: West (-X), North (-Z), East (+X)
  buildRoseWall(D, -Math.PI / 2, hw); // West face (facing Calle Francisco Guerrero & Ermita — wiki_02.jpg!)
  buildRoseWall(W, Math.PI, hd);      // North face (visible on left of wiki_02.jpg!)
  buildRoseWall(D, Math.PI / 2, hw);  // East face (facing Bell Tower & Sierra)

  // Solid South (+Z) wall face above the fan roof
  pushBoxL('whitewashLime', W, corniceY - plinthTop, wallThick, 0, plinthTop + (corniceY - plinthTop) * 0.5, hd - wallThick * 0.5, 0, { boxUV: 0.15 });

  // Delicate molded eaves cornice crowning the Presbytery cube (y = 14.35..14.68m)
  pushBoxL('whitewashWeathered', W + 0.24, 0.22, D + 0.24, 0, corniceY - 0.14, 0, 0, { boxUV: 0.28 });
  pushBoxL('sierraStone', W + 0.42, 0.14, D + 0.42, 0, corniceY + 0.02, 0, 0, { boxUV: 0.30 });

  // 4-Sided Hipped Andalusian Clay-Tile Roof (y = 14.6..17.6m) with pale ceramic hip ridges
  const toWorld = (lx, ly, lz) => new THREE.Vector3(lx, ly, lz).applyMatrix4(rootMat);
  const oh = 0.50;
  const rSW = toWorld(-hw - oh, corniceY + 0.04, hd + oh);
  const rSE = toWorld(hw + oh, corniceY + 0.04, hd + oh);
  const rNE = toWorld(hw + oh, corniceY + 0.04, -hd - oh);
  const rNW = toWorld(-hw - oh, corniceY + 0.04, -hd - oh);
  // Slight rectangular ridge line matching 12.2 × 11.4m footprint
  const ridgeW = toWorld(-0.45, 17.6, 0);
  const ridgeE = toWorld(0.45, 17.6, 0);

  b.addRoofQuad('andalusianTile', rSW, rSE, ridgeE, ridgeW, 0.38, 0.38);
  b.addRoofQuad('andalusianTile', rNE, rNW, ridgeW, ridgeE, 0.38, 0.38);
  b.addRoofTri('andalusianTile', rSE, rNE, ridgeE, toWorld(0, 0, -1).sub(toWorld(0, 0, 0)), 0.38, 0.38);
  b.addRoofTri('andalusianTile', rNW, rSW, ridgeW, toWorld(0, 0, 1).sub(toWorld(0, 0, 0)), 0.38, 0.38);

  // Cream ceramic hip ridges (limatesas) + top ridge
  const rl = new THREE.Vector3(0, 0.09, 0);
  for (const [pa, pb] of [
    [rSW, ridgeW],
    [rNW, ridgeW],
    [rSE, ridgeE],
    [rNE, ridgeE],
    [ridgeW, ridgeE],
  ]) {
    addHipRidge(b, 'whitewashWeathered', pa.clone().add(rl), pb.clone().add(rl), 0.12);
  }

  // Slender Andalusian wrought-iron finial cross (y = 17.6..19.35m)
  const apexWorld = toWorld(0, 17.6, 0);
  addWroughtIronCross(b, 'wroughtIron', 'sierraStone', apexWorld.x, apexWorld.y, apexWorld.z, 1.75, 0.90, 0.05);

  // ── Lower Whitewashed Sacristy & Parish Annex Volumes (pnoa_overhead.jpg top-left!) ──
  const addAnnex = (cx, cz, w, d, lowY, highY, slopeSide = 'west') => {
    const h = lowY;
    pushBoxL('sierraStone', w + 0.16, 0.95 - baseY, d + 0.16, cx, (0.95 + baseY) * 0.5, cz, 0, { boxUV: 0.25 });
    pushBoxL('whitewashLime', w, h - 0.95, d, cx, 0.95 + (h - 0.95) * 0.5, cz, 0, { boxUV: 0.20 });

    const aoh = 0.32;
    const x0 = cx - w * 0.5 - aoh;
    const x1 = cx + w * 0.5 + aoh;
    const z0 = cz - d * 0.5 - aoh;
    const z1 = cz + d * 0.5 + aoh;
    if (slopeSide === 'west') {
      b.addRoofQuad('andalusianTile', toWorld(x0, lowY, z0), toWorld(x0, lowY, z1), toWorld(x1, highY, z1), toWorld(x1, highY, z0), 0.38, 0.38);
      addHipRidge(b, 'terraceBrick', toWorld(x0, lowY + 0.05, z0), toWorld(x0, lowY + 0.05, z1), 0.08);
    } else if (slopeSide === 'north') {
      b.addRoofQuad('andalusianTile', toWorld(x1, lowY, z0), toWorld(x0, lowY, z0), toWorld(x0, highY, z1), toWorld(x1, highY, z1), 0.38, 0.38);
      addHipRidge(b, 'terraceBrick', toWorld(x0, lowY + 0.05, z0), toWorld(x1, lowY + 0.05, z0), 0.08);
    } else {
      b.addRoofQuad('andalusianTile', toWorld(x1, lowY, z1), toWorld(x1, lowY, z0), toWorld(x0, highY, z0), toWorld(x0, highY, z1), 0.38, 0.38);
      addHipRidge(b, 'terraceBrick', toWorld(x1, lowY + 0.05, z0), toWorld(x1, lowY + 0.05, z1), 0.08);
    }
  };

  // West Parish Annex (clear below West Rose Window y = 8.45m!)
  addAnnex(-9.3, 0.8, 6.8, 12.2, 5.2, 6.45, 'west');
  // North Rear Sacristy Bays (clear below North Rose Window y = 8.45m!)
  addAnnex(-0.6, -7.4, 11.4, 3.8, 4.1, 5.25, 'north');
  // Small North-West Sacristy Corner Volume (visible top-left of pnoa_overhead.jpg)
  addAnnex(-9.1, -6.2, 5.4, 4.6, 3.8, 4.95, 'north');
  // East Side Vestry tucked toward the Cloister / Fan shoulder (clear below East Rose Window!)
  addAnnex(8.4, 2.0, 4.8, 11.4, 5.0, 6.20, 'east');

  // Small barred Andalusian windows on the Parish Annex & Sacristy walls
  const addAnnexWin = (lx, ly, lz, lRotY, w = 0.90, h = 1.35) => {
    const ml = new THREE.Matrix4().compose(
      new THREE.Vector3(lx, ly, lz),
      new THREE.Quaternion().setFromAxisAngle(_up, lRotY),
      _tmpScale,
    );
    addSlenderWindow(b, rootMat.clone().multiply(ml), w, h, false);
  };
  addAnnexWin(-12.72, 3.1, -2.0, -Math.PI / 2, 0.92, 1.45);
  addAnnexWin(-12.72, 3.1, 2.8, -Math.PI / 2, 0.92, 1.45);
  addAnnexWin(-3.4, 2.6, -9.32, Math.PI, 0.88, 1.25);
  addAnnexWin(2.2, 2.6, -9.32, Math.PI, 0.88, 1.25);
  addAnnexWin(10.82, 3.0, -1.5, Math.PI / 2, 0.86, 1.30);

  // Small rear wooden service door on North sacristy wall
  const rearDoorM = rootMat.clone().multiply(new THREE.Matrix4().compose(
    new THREE.Vector3(-8.8, 1.05, -8.54),
    new THREE.Quaternion().setFromAxisAngle(_up, Math.PI),
    _tmpScale,
  ));
  const rdGeo = new THREE.PlaneGeometry(1.15, 2.10);
  b.add('doorWalnut', rdGeo, rearDoorM, { castShadow: false, receiveShadow: true });
  rdGeo.dispose();

  return b.buildGroup();
}

// ── 4. Galeria_Enlace (East Connecting Arched Cloister Wing — part1) ─────────

function buildGaleriaEnlace(mats) {
  const b = new GeoBatcher(mats, 'Galeria_Enlace');

  const cx = 22.8;
  const cz = 2.4;
  const rotY = 24.2 * Math.PI / 180; // aligned with Catastro part1
  const len = 13.0; // embeds cleanly into BOTH Nave_Abanico East flank & Torre_Campanario
  const width = 5.4;
  const baseY = -2.0;
  const wallH = 6.2;
  const ridgeH = 7.45;

  const rootMat = new THREE.Matrix4().compose(
    new THREE.Vector3(cx, 0, cz),
    new THREE.Quaternion().setFromAxisAngle(_up, rotY),
    _tmpScale,
  );
  const toWorld = (lx, ly, lz) => new THREE.Vector3(lx, ly, lz).applyMatrix4(rootMat);

  // Solid floor & stone foundation plinth grounded down to y = -2.0m
  const fGeo = new THREE.BoxGeometry(len, 0.25 - baseY, width + 0.16);
  fGeo.translate(0, (0.25 + baseY) * 0.5, 0);
  b.add('sierraStone', fGeo, rootMat, { boxUV: 0.24 });
  fGeo.dispose();

  // Build 3 rhythmic segmental arches along both South (+Z) and North (-Z) gallery faces
  const buildCloisterArcade = (lz, flip) => {
    const faceMat = rootMat.clone().multiply(new THREE.Matrix4().compose(
      new THREE.Vector3(0, 0.20, lz),
      new THREE.Quaternion().setFromAxisAngle(_up, flip ? Math.PI : 0),
      _tmpScale,
    ));
    const shape = new THREE.Shape();
    const hl = len * 0.5;
    const h = wallH - 0.20;
    shape.moveTo(-hl, 0);
    shape.lineTo(hl, 0);
    shape.lineTo(hl, h);
    shape.lineTo(-hl, h);
    shape.closePath();

    // Three arched openings evenly spaced on the exposed cloister span
    const bayW = 1.95;
    const springY = 2.65;
    const crownY = 3.55;
    const rise = crownY - springY;
    const half = bayW * 0.5;
    const R = (half * half + rise * rise) / (2 * rise);
    const cy = crownY - R;
    const theta = Math.asin(half / R);

    for (const bx of [-0.60, 1.85, 4.30]) {
      const hole = new THREE.Path();
      hole.moveTo(bx - half, 0.05);
      hole.lineTo(bx + half, 0.05);
      hole.lineTo(bx + half, springY);
      for (let s = 1; s <= 10; s++) {
        const ang = (Math.PI * 0.5 - theta) + (2 * theta) * (s / 10);
        hole.lineTo(bx + R * Math.cos(ang), cy + R * Math.sin(ang));
      }
      hole.lineTo(bx - half, 0.05);
      shape.holes.push(hole);

      // Stone impost & sill accents
      for (const sx of [-1, 1]) {
        const imp = new THREE.BoxGeometry(0.18, 0.14, 0.72);
        imp.translate(bx + sx * half, springY, -0.28);
        b.add('sierraStone', imp, faceMat, { boxUV: 0.4 });
        imp.dispose();
      }
    }

    const wallGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.58, bevelEnabled: false });
    wallGeo.translate(0, 0, -0.58);
    b.add('whitewashLime', wallGeo, faceMat, { boxUV: 0.22 });
    wallGeo.dispose();
  };

  buildCloisterArcade(width * 0.5, false);
  buildCloisterArcade(-width * 0.5, true);

  // Inner vaulted passage slab / shadowed floor ceiling
  const deckGeo = new THREE.BoxGeometry(len, 0.48, width - 0.1);
  deckGeo.translate(0, wallH - 0.24, 0);
  b.add('whitewashWeathered', deckGeo, rootMat, { boxUV: 0.22 });
  deckGeo.dispose();

  // Pitched 2-sided Andalusian clay-tile roof with ridge
  const ohX = 0.25;
  const ohZ = 0.42;
  const pSW = toWorld(-len * 0.5 - ohX, wallH, width * 0.5 + ohZ);
  const pSE = toWorld(len * 0.5 + ohX, wallH, width * 0.5 + ohZ);
  const pNW = toWorld(-len * 0.5 - ohX, wallH, -width * 0.5 - ohZ);
  const pNE = toWorld(len * 0.5 + ohX, wallH, -width * 0.5 - ohZ);
  const rW = toWorld(-len * 0.5 - ohX, ridgeH, 0);
  const rE = toWorld(len * 0.5 + ohX, ridgeH, 0);

  b.addRoofQuad('andalusianTile', pSW, pSE, rE, rW, 0.40, 0.38);
  b.addRoofQuad('andalusianTile', pNE, pNW, rW, rE, 0.40, 0.38);
  addHipRidge(b, 'whitewashWeathered', rW.clone().setY(ridgeH + 0.08), rE.clone().setY(ridgeH + 0.08), 0.11);

  return b.buildGroup();
}

// ── 5. Torre_Campanario (24.5m Whitewashed Bell Tower + 2 Animated Bells) ────

function createBronzeBellGeometry(scale = 1.0) {
  // Classic Spanish cast-bronze bell profile via LatheGeometry
  const pts = [
    new THREE.Vector2(0.00, 0.96 * scale),
    new THREE.Vector2(0.14 * scale, 0.94 * scale),
    new THREE.Vector2(0.24 * scale, 0.86 * scale),
    new THREE.Vector2(0.28 * scale, 0.72 * scale),
    new THREE.Vector2(0.32 * scale, 0.50 * scale),
    new THREE.Vector2(0.39 * scale, 0.28 * scale),
    new THREE.Vector2(0.50 * scale, 0.11 * scale),
    new THREE.Vector2(0.56 * scale, 0.02 * scale),
    new THREE.Vector2(0.52 * scale, 0.00 * scale),
    new THREE.Vector2(0.45 * scale, 0.10 * scale),
    new THREE.Vector2(0.31 * scale, 0.35 * scale),
    new THREE.Vector2(0.24 * scale, 0.68 * scale),
    new THREE.Vector2(0.16 * scale, 0.84 * scale),
    new THREE.Vector2(0.00, 0.86 * scale),
  ];
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.computeVertexNormals();
  return geo;
}

function buildTorreCampanario(mats) {
  const b = new GeoBatcher(mats, 'Torre_Campanario');

  // Aligned with Catastro part4 (centroid ≈ 31.8, 0.25, rotY = +23.9°)
  const tCx = 31.8;
  const tCz = 0.25;
  const rotY = 23.9 * Math.PI / 180;
  const W = 6.1;
  const D = 6.5;
  const hw = W * 0.5;
  const hd = D * 0.5;
  const baseY = -2.5;
  const plinthTop = 1.65;
  const shaftTop = 19.5;
  const belfryFloor = 12.6;
  const belfryTop = 15.1;

  const rootMat = new THREE.Matrix4().compose(
    new THREE.Vector3(tCx, 0, tCz),
    new THREE.Quaternion().setFromAxisAngle(_up, rotY),
    _tmpScale,
  );
  const toWorld = (lx, ly, lz) => new THREE.Vector3(lx, ly, lz).applyMatrix4(rootMat);

  const pushBoxL = (matKey, w, h, d, lx, ly, lz, opts = {}) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(lx, ly, lz);
    b.add(matKey, g, rootMat, { boxUV: opts.boxUV ?? 0.22, ...opts });
    g.dispose();
  };

  // Grounded stone plinth (y = -2.5..1.65m)
  pushBoxL('sierraStone', W + 0.24, plinthTop - baseY, D + 0.24, 0, (plinthTop + baseY) * 0.5, 0, { boxUV: 0.25 });
  // Main lower solid whitewashed tower shaft (y = 1.65..12.6m)
  pushBoxL('whitewashWeathered', W, belfryFloor - plinthTop, D, 0, plinthTop + (belfryFloor - plinthTop) * 0.5, 0, { boxUV: 0.16 });
  // Upper solid chamber behind the 2×4 louvered slits (y = 15.1..19.5m)
  pushBoxL('whitewashWeathered', W, shaftTop - belfryTop, D, 0, belfryTop + (shaftTop - belfryTop) * 0.5, 0, { boxUV: 0.16 });

  // Open arched belfry bay on ALL 4 faces (y = 12.6..15.1m) so swinging bells read in silhouette!
  const buildBelfryFace = (faceW, faceRotY, dist) => {
    const fm = rootMat.clone().multiply(new THREE.Matrix4().compose(
      new THREE.Vector3(Math.sin(faceRotY) * dist, belfryFloor, Math.cos(faceRotY) * dist),
      new THREE.Quaternion().setFromAxisAngle(_up, faceRotY),
      _tmpScale,
    ));
    const fhw = faceW * 0.5;
    const h = belfryTop - belfryFloor;
    const shape = new THREE.Shape();
    shape.moveTo(-fhw, 0);
    shape.lineTo(fhw, 0);
    shape.lineTo(fhw, h);
    shape.lineTo(-fhw, h);
    shape.closePath();

    // Central arched opening (width 2.2m, crown 2.15m)
    const archHW = 1.10;
    const springY = 1.25;
    const hole = new THREE.Path();
    hole.moveTo(-archHW, 0.10);
    hole.lineTo(archHW, 0.10);
    hole.lineTo(archHW, springY);
    hole.absarc(0, springY, archHW, 0, Math.PI, false);
    hole.lineTo(-archHW, 0.10);
    shape.holes.push(hole);

    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.62, bevelEnabled: false, curveSegments: 14 });
    geo.translate(0, 0, -0.62);
    b.add('whitewashWeathered', geo, fm, { boxUV: 0.20 });
    geo.dispose();

    // Stone sill ledge at belfry base
    const sill = new THREE.BoxGeometry(archHW * 2 + 0.34, 0.14, 0.72);
    sill.translate(0, 0.08, -0.28);
    b.add('sierraStone', sill, fm, { boxUV: 0.35 });
    sill.dispose();

    // Signature Prieto-Moreno belfry slits (wiki_02.jpg!!):
    // TWO neat horizontal tiers of 4 vertical rectangular louvered openings on ALL 4 faces
    const tierYs = [16.0 - belfryFloor, 17.9 - belfryFloor];
    const slitW = 0.38;
    const slitH = 0.88;
    const spacing = (faceW - 1.55) / 3;
    for (const ty of tierYs) {
      for (let i = 0; i < 4; i++) {
        const sx = -1.5 * spacing + i * spacing;
        // Deep dark recessed backing box
        const back = new THREE.BoxGeometry(slitW, slitH, 0.08);
        back.translate(sx, ty, 0.02);
        b.add('wroughtIron', back, fm, { castShadow: false, receiveShadow: false });
        back.dispose();

        // Angled louvers inside slit
        for (let l = -1; l <= 1; l++) {
          const lv = new THREE.BoxGeometry(slitW - 0.04, 0.05, 0.12);
          lv.rotateX(0.45);
          lv.translate(sx, ty + l * 0.22, 0.05);
          b.add('sierraStone', lv, fm, { castShadow: false });
          lv.dispose();
        }
        // Subtle projecting stone sill
        const lsill = new THREE.BoxGeometry(slitW + 0.12, 0.08, 0.14);
        lsill.translate(sx, ty - slitH * 0.5 - 0.03, 0.05);
        b.add('sierraStone', lsill, fm, { boxUV: 0.45 });
        lsill.dispose();
      }
    }
  };

  buildBelfryFace(W, 0, hd);              // South
  buildBelfryFace(W, Math.PI, hd);        // North
  buildBelfryFace(D, Math.PI / 2, hw);    // East
  buildBelfryFace(D, -Math.PI / 2, hw);   // West (seen in wiki_02.jpg!)

  // Belfry timber/iron cross-beam supporting the two swinging bells
  pushBoxL('wroughtIron', W - 1.1, 0.22, 0.22, 0, 14.42, 0);

  // Small arched wooden access door near the South-West base of the bell tower
  const towerDoorM = rootMat.clone().multiply(new THREE.Matrix4().compose(
    new THREE.Vector3(0, 0.12, hd + 0.04),
    new THREE.Quaternion(),
    _tmpScale,
  ));
  const tdGeo = new THREE.PlaneGeometry(1.18, 2.25);
  tdGeo.translate(0, 1.125, 0);
  b.add('doorWalnut', tdGeo, towerDoorM, { castShadow: false, receiveShadow: true });
  tdGeo.dispose();
  const tdFrame = new THREE.BoxGeometry(1.42, 0.22, 0.20);
  tdFrame.translate(0, 2.34, 0.06);
  b.add('sierraStone', tdFrame, towerDoorM, { boxUV: 0.35 });
  tdFrame.dispose();

  // Subtle eaves cornice at y = 19.5m
  pushBoxL('whitewashLime', W + 0.26, 0.20, D + 0.26, 0, shaftTop - 0.10, 0, { boxUV: 0.28 });
  pushBoxL('sierraStone', W + 0.44, 0.14, D + 0.44, 0, shaftTop + 0.05, 0, { boxUV: 0.30 });

  // 4-sided pyramidal Andalusian clay-tile roof (y = 19.5..22.8m)
  const oh = 0.52;
  const cSW = toWorld(-hw - oh, shaftTop + 0.06, hd + oh);
  const cSE = toWorld(hw + oh, shaftTop + 0.06, hd + oh);
  const cNE = toWorld(hw + oh, shaftTop + 0.06, -hd - oh);
  const cNW = toWorld(-hw - oh, shaftTop + 0.06, -hd - oh);
  const apex = toWorld(0, 22.8, 0);

  b.addRoofTri('andalusianTile', cSW, cSE, apex, toWorld(1, 0, 0).sub(toWorld(0, 0, 0)), 0.38, 0.38);
  b.addRoofTri('andalusianTile', cSE, cNE, apex, toWorld(0, 0, -1).sub(toWorld(0, 0, 0)), 0.38, 0.38);
  b.addRoofTri('andalusianTile', cNE, cNW, apex, toWorld(-1, 0, 0).sub(toWorld(0, 0, 0)), 0.38, 0.38);
  b.addRoofTri('andalusianTile', cNW, cSW, apex, toWorld(0, 0, 1).sub(toWorld(0, 0, 0)), 0.38, 0.38);

  const rl = new THREE.Vector3(0, 0.09, 0);
  for (const c of [cSW, cSE, cNE, cNW]) {
    addHipRidge(b, 'whitewashWeathered', c.clone().add(rl), apex.clone().add(rl), 0.115);
  }

  // Wrought-iron cross finial crowning the bell tower (y = 22.8..24.6m)
  addWroughtIronCross(b, 'wroughtIron', 'sierraStone', apex.x, apex.y, apex.z, 1.82, 0.96, 0.055);

  const group = b.buildGroup();

  // ── Two Unmerged Animatable Bronze Bells (LatheGeometry) ──────────────────
  const animatableBells = [];
  const bellRig = new THREE.Group();
  bellRig.name = 'Torre_Campanario_Bells';
  bellRig.applyMatrix4(rootMat);

  const bellConfigs = [
    { name: 'Campana_Fatima_Mayor', lx: -0.95, ly: 14.35, lz: 0.0, scale: 1.05, phase: 0.0, amp: 0.56 },
    { name: 'Campana_Fatima_Menor', lx: 0.95, ly: 14.35, lz: 0.0, scale: 0.80, phase: Math.PI * 0.92, amp: 0.68 },
  ];
  for (const cfg of bellConfigs) {
    const pivot = new THREE.Group();
    pivot.name = cfg.name;
    pivot.position.set(cfg.lx, cfg.ly, cfg.lz);

    // Forged headstock yoke
    const yoke = new THREE.Mesh(
      new THREE.BoxGeometry(0.95 * cfg.scale, 0.20 * cfg.scale, 0.26 * cfg.scale),
      mats.wroughtIron,
    );
    yoke.position.set(0, -0.02, 0);
    yoke.castShadow = true;
    pivot.add(yoke);

    // Cast bronze bell body
    const bellMesh = new THREE.Mesh(createBronzeBellGeometry(cfg.scale), mats.bronzeBell);
    bellMesh.position.set(0, -1.04 * cfg.scale, 0);
    bellMesh.castShadow = true;
    bellMesh.receiveShadow = true;
    pivot.add(bellMesh);

    // Inner bronze clapper rod & ball
    const clapper = new THREE.Mesh(
      new THREE.SphereGeometry(0.08 * cfg.scale, 8, 6),
      mats.wroughtIron,
    );
    clapper.position.set(0, -0.98 * cfg.scale, 0);
    pivot.add(clapper);

    bellRig.add(pivot);
    animatableBells.push({
      pivot,
      baseRotZ: 0,
      phase: cfg.phase,
      amp: cfg.amp,
    });
  }
  group.add(bellRig);

  return { group, animatableBells };
}

// ── 6. Antigua_Ermita_1947 (Stone Ruins — West Hillside, wiki_02.jpg!) ──────

function buildAntiguaErmita1947(mats) {
  const b = new GeoBatcher(mats, 'Antigua_Ermita_1947');

  const rootMat = new THREE.Matrix4().compose(
    new THREE.Vector3(-46.0, -2.6, -2.2),
    new THREE.Quaternion().setFromAxisAngle(_up, 0.24),
    _tmpScale,
  );

  const L = 12.6; // local X length
  const W = 6.2;  // local Z width
  const hl = L * 0.5;
  const hw = W * 0.5;
  const baseY = -3.5; // deeply grounded into the west hillside slope
  const wallT = 0.65;

  const pushWallShape = (shape, depth, localMat, matKey = 'ermitaCobble') => {
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 10 });
    geo.translate(0, 0, -depth * 0.5);
    b.add(matKey, geo, rootMat.clone().multiply(localMat), { boxUV: 0.30 });
    geo.dispose();
  };

  // South street-facing long wall (+Z, seen directly in wiki_02.jpg!)
  // Ragged ruined crest y = 3.2..4.0m + small round-arched window pierced between 2nd & 3rd buttresses
  const southCrest = [
    [-hl, 3.85], [-5.2, 3.65], [-3.9, 3.72], [-2.8, 3.45], [-1.7, 3.68],
    [-0.4, 3.75], [0.9, 3.55], [2.1, 3.72], [3.5, 3.48], [4.9, 3.62], [hl, 3.78],
  ];
  const southShape = new THREE.Shape();
  southShape.moveTo(-hl, baseY);
  southShape.lineTo(hl, baseY);
  for (let i = southCrest.length - 1; i >= 0; i--) southShape.lineTo(southCrest[i][0], southCrest[i][1]);
  southShape.closePath();

  // Small round-arched stone window hole (between 2nd buttress at x≈-0.4 and 3rd buttress at x≈+3.4)
  const winX = 1.45;
  const winSillY = 1.72;
  const winW = 0.68;
  const winH = 1.38;
  const winHole = new THREE.Path();
  winHole.moveTo(winX - winW * 0.5, winSillY);
  winHole.lineTo(winX + winW * 0.5, winSillY);
  winHole.lineTo(winX + winW * 0.5, winSillY + winH - winW * 0.5);
  winHole.absarc(winX, winSillY + winH - winW * 0.5, winW * 0.5, 0, Math.PI, false);
  winHole.lineTo(winX - winW * 0.5, winSillY);
  southShape.holes.push(winHole);

  const southMat = new THREE.Matrix4().makeTranslation(0, 0, hw - wallT * 0.5);
  pushWallShape(southShape, wallT, southMat);

  // Subtle river-stone voussoir arch collar around the arched window opening
  const vShape = new THREE.Shape();
  vShape.absarc(winX, winSillY + winH - winW * 0.5, winW * 0.5 + 0.16, 0, Math.PI, false);
  vShape.lineTo(winX - winW * 0.5, winSillY + winH - winW * 0.5);
  vShape.absarc(winX, winSillY + winH - winW * 0.5, winW * 0.5, Math.PI, 0, true);
  vShape.closePath();
  pushWallShape(vShape, wallT + 0.08, southMat, 'sierraStone');

  // 3 signature thick tapered exterior stone buttresses projecting from the +Z wall (wiki_02.jpg!)
  for (const bx of [-3.3, 0.0, 3.45]) {
    const bShape = new THREE.Shape();
    bShape.moveTo(0, baseY);
    bShape.lineTo(1.22, baseY);
    bShape.lineTo(1.16, 0.35);
    bShape.lineTo(0.88, 2.25);
    bShape.lineTo(0.56, 3.30);
    bShape.lineTo(0, 3.48);
    bShape.closePath();
    // Local XY profile extruded along X thickness, rotated so +X projects outward along +Z
    const bm = new THREE.Matrix4().compose(
      new THREE.Vector3(bx, 0, hw - 0.08),
      new THREE.Quaternion().setFromAxisAngle(_up, -Math.PI / 2),
      _tmpScale,
    );
    pushWallShape(bShape, 0.94, bm, 'ermitaCobble');
  }

  // North rear ruined long wall (-Z) with small weathered doorway gap
  const northLeft = new THREE.Shape();
  northLeft.moveTo(-hl, baseY);
  northLeft.lineTo(-1.1, baseY);
  northLeft.lineTo(-1.1, 2.35);
  northLeft.lineTo(-1.8, 3.45);
  northLeft.lineTo(-3.6, 3.70);
  northLeft.lineTo(-5.0, 3.42);
  northLeft.lineTo(-hl, 3.72);
  northLeft.closePath();
  const northMat = new THREE.Matrix4().makeTranslation(0, 0, -hw + wallT * 0.5);
  pushWallShape(northLeft, wallT, northMat);

  const northRight = new THREE.Shape();
  northRight.moveTo(0.45, baseY);
  northRight.lineTo(hl, baseY);
  northRight.lineTo(hl, 3.65);
  northRight.lineTo(4.6, 3.38);
  northRight.lineTo(2.7, 3.55);
  northRight.lineTo(1.2, 3.12);
  northRight.lineTo(0.45, 2.20);
  northRight.closePath();
  pushWallShape(northRight, wallT, northMat);

  // Two surviving triangular stone gable end-walls rising raggedly to ~5.4m (wiki_02.jpg!)
  const westGable = new THREE.Shape();
  westGable.moveTo(-hw, baseY);
  westGable.lineTo(hw, baseY);
  westGable.lineTo(hw, 3.85);
  westGable.lineTo(1.8, 4.75);
  westGable.lineTo(0.7, 5.38);
  westGable.lineTo(-0.5, 5.32); // slightly blunted weathered peak like wiki_02.jpg
  westGable.lineTo(-1.9, 4.65);
  westGable.lineTo(-hw, 3.72);
  westGable.closePath();
  pushWallShape(
    westGable,
    0.68,
    new THREE.Matrix4().compose(new THREE.Vector3(-hl + 0.34, 0, 0), new THREE.Quaternion().setFromAxisAngle(_up, Math.PI / 2), _tmpScale),
  );

  const eastGable = new THREE.Shape();
  eastGable.moveTo(-hw, baseY);
  eastGable.lineTo(hw, baseY);
  eastGable.lineTo(hw, 3.65);
  eastGable.lineTo(1.6, 4.55);
  eastGable.lineTo(0.15, 5.42);
  eastGable.lineTo(-0.9, 4.95);
  eastGable.lineTo(-2.1, 4.22);
  eastGable.lineTo(-hw, 3.78);
  eastGable.closePath();
  pushWallShape(
    eastGable,
    0.68,
    new THREE.Matrix4().compose(new THREE.Vector3(hl - 0.34, 0, 0), new THREE.Quaternion().setFromAxisAngle(_up, Math.PI / 2), _tmpScale),
  );

  // Interior stone floor slab grounded down into the hillside
  const floorGeo = new THREE.BoxGeometry(L - 0.6, 0.12 - baseY, W - 0.6);
  floorGeo.translate(0, (0.12 + baseY) * 0.5, 0);
  b.add('sierraStone', floorGeo, rootMat, { boxUV: 0.28 });
  floorGeo.dispose();

  // Small commemorative altar / stone plinth inside near the East gable
  const altarBase = new THREE.BoxGeometry(1.15, 0.22, 1.55);
  altarBase.translate(hl - 1.65, 0.22, 0);
  b.add('sierraStone', altarBase, rootMat, { boxUV: 0.4 });
  altarBase.dispose();
  const altarBody = new THREE.BoxGeometry(0.86, 0.78, 1.24);
  altarBody.translate(hl - 1.65, 0.72, 0);
  b.add('sierraStone', altarBody, rootMat, { boxUV: 0.4 });
  altarBody.dispose();
  const altarTop = new THREE.BoxGeometry(0.98, 0.12, 1.38);
  altarTop.translate(hl - 1.65, 1.17, 0);
  b.add('sierraStone', altarTop, rootMat, { boxUV: 0.4 });
  altarTop.dispose();

  // Scattered fallen weathered masonry blocks inside the roofless ruin + loose crest stones
  const rubbleSpecs = [
    [-3.6, 0.26, -1.4, 0.58, 0.34, 0.44, 0.4],
    [-2.7, 0.24, 1.1, 0.48, 0.30, 0.52, -0.6],
    [-1.4, 0.22, -0.3, 0.44, 0.26, 0.38, 1.1],
    [-0.5, 0.28, 1.6, 0.62, 0.36, 0.46, 0.2],
    [0.8, 0.21, -1.5, 0.46, 0.24, 0.40, -0.3],
    [1.9, 0.24, 0.9, 0.54, 0.30, 0.42, 0.9],
    [2.8, 0.22, -0.8, 0.42, 0.25, 0.36, 1.4],
    [-4.3, 0.23, 1.3, 0.50, 0.28, 0.38, -0.8],
    // Perched crest stones along the ruined south/north wall tops
    [-4.6, 3.74, hw - 0.30, 0.52, 0.22, 0.44, 0.12],
    [-0.8, 3.82, hw - 0.32, 0.48, 0.24, 0.48, -0.08],
    [3.1, 3.58, hw - 0.34, 0.56, 0.22, 0.46, 0.15],
    [-3.8, 3.76, -hw + 0.32, 0.50, 0.20, 0.46, -0.10],
    [2.6, 3.60, -hw + 0.30, 0.48, 0.22, 0.42, 0.18],
  ];
  for (const [rx, ry, rz, rw, rh, rd, rrot] of rubbleSpecs) {
    const rg = new THREE.BoxGeometry(rw, rh, rd);
    rg.rotateY(rrot);
    rg.translate(rx, ry, rz);
    b.add('ermitaCobble', rg, rootMat, { boxUV: 0.45 });
    rg.dispose();
  }

  return b.buildGroup();
}

// ── Public Builder Export ────────────────────────────────────────────────────

export function buildSanctuary(rawMats) {
  const mats = resolveMaterials(rawMats);
  const group = new THREE.Group();
  group.name = 'Santuario_Fatima_Complex';

  group.add(buildNaveAbanico(mats));
  group.add(buildPorcheTresCuerpos(mats));
  group.add(buildPresbiterioCamarin(mats));
  group.add(buildGaleriaEnlace(mats));

  const { group: towerGroup, animatableBells } = buildTorreCampanario(mats);
  group.add(towerGroup);

  group.add(buildAntiguaErmita1947(mats));

  const hotspots = [
    { id: 'portada', position: new THREE.Vector3(2.5, 4.8, 17.5), cameraPos: new THREE.Vector3(6.0, 6.2, 33.5), target: new THREE.Vector3(2.0, 4.8, 14.0) },
    { id: 'abanico', position: new THREE.Vector3(2.2, 11.8, 3.2), cameraPos: new THREE.Vector3(-18.0, 19.5, 29.0), target: new THREE.Vector3(2.0, 7.5, 3.0) },
    { id: 'presbiterio', position: new THREE.Vector3(-7.5, 11.0, -7.0), cameraPos: new THREE.Vector3(-25.0, 11.5, 4.0), target: new THREE.Vector3(-2.0, 10.2, -7.5) },
    { id: 'campanario', position: new THREE.Vector3(31.8, 17.5, 0.2), cameraPos: new THREE.Vector3(48.0, 15.5, 22.0), target: new THREE.Vector3(30.5, 13.5, 0.5) },
    { id: 'ermita', position: new THREE.Vector3(-46.0, 2.0, -2.2), cameraPos: new THREE.Vector3(-59.0, 4.5, 14.0), target: new THREE.Vector3(-42.5, 1.8, -2.2) },
    { id: 'explanada', position: new THREE.Vector3(0.0, 1.5, 24.0), cameraPos: new THREE.Vector3(-22.0, 8.5, 42.0), target: new THREE.Vector3(4.0, 7.0, 6.0) },
    { id: 'sierra', position: new THREE.Vector3(16.0, 8.5, -14.0), cameraPos: new THREE.Vector3(-48.0, 32.0, 48.0), target: new THREE.Vector3(5.0, 6.0, -2.0) },
  ];

  function update(elapsedTime, bellEnergy = 0) {
    const energy = THREE.MathUtils.clamp(bellEnergy, 0, 1.5);
    for (const bell of animatableBells) {
      if (energy > 0.01) {
        const swing = Math.sin(elapsedTime * 5.2 + bell.phase) * bell.amp * Math.min(1, energy);
        bell.pivot.rotation.z = bell.baseRotZ + swing;
      } else {
        // Gentle idle breeze micro-sway in the open belfry
        bell.pivot.rotation.z = bell.baseRotZ + Math.sin(elapsedTime * 0.85 + bell.phase) * 0.018;
      }
    }
  }

  return { group, animatableBells, hotspots, update };
}
