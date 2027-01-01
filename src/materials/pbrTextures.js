import * as THREE from 'three';

/**
 * Procedural PBR Material & Texture Library
 * Santuario de Nuestra Señora de Fátima (Lancha del Genil, Granada — Francisco Prieto-Moreno, 1961)
 * + 1947 primitive Ermita stone ruins.
 *
 * Strictly uses THREE.MeshStandardMaterial (no MeshPhysicalMaterial/transmission) for Intel HD 5500.
 * Packed ORM textures: R = AO, G = Roughness, B = Metalness (THREE.NoColorSpace, channel = 0).
 * Albedo & emissive maps: THREE.SRGBColorSpace.
 * Sobel tangent-space normal maps: OpenGL Y-up, N = normalize(-dX*s, +dY*s, 1).
 */

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const INV_U32 = 1 / 4294967296;

// Precomputed 256x256 deterministic noise table for fast seamless tiling on i5-5200U
const NOISE_MASK = 255;
const NOISE_LUT = new Float32Array(256 * 256);
{
  const r = mulberry32(0xfa71a961);
  for (let i = 0; i < NOISE_LUT.length; i++) NOISE_LUT[i] = r();
}

function hash2(ix, iy, seed) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) * INV_U32;
}

function tileNoise(u, v, px, py, seed) {
  const x = u * px;
  const y = v * py;
  const ix = x | 0;
  const iy = y | 0;
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const x0 = ix >= px ? ix % px : ix < 0 ? ((ix % px) + px) % px : ix;
  const y0 = iy >= py ? iy % py : iy < 0 ? ((iy % py) + py) % py : iy;
  const x1 = x0 + 1 === px ? 0 : x0 + 1;
  const y1 = y0 + 1 === py ? 0 : y0 + 1;
  // Seeded periodic offset into LUT (exact wrap at px, py because (x0+sx) wraps identically at 0 and px)
  const ox = (seed * 37) & NOISE_MASK;
  const oy = (seed * 73) & NOISE_MASK;
  const ry0 = ((y0 + oy) & NOISE_MASK) << 8;
  const ry1 = ((y1 + oy) & NOISE_MASK) << 8;
  const cx0 = (x0 + ox) & NOISE_MASK;
  const cx1 = (x1 + ox) & NOISE_MASK;
  const n00 = NOISE_LUT[ry0 | cx0];
  const n10 = NOISE_LUT[ry0 | cx1];
  const n01 = NOISE_LUT[ry1 | cx0];
  const n11 = NOISE_LUT[ry1 | cx1];
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function tileFbm(u, v, basePx, basePy, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePx;
  let py = basePy;
  for (let i = 0; i < octaves; i++) {
    sum += tileNoise(u, v, px, py, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    px *= 2;
    py *= 2;
  }
  return sum / norm;
}

function hexToRgb(hex) {
  const n = typeof hex === 'number' ? hex : parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Generates an OpenGL Y-up tangent-space normal map from a height buffer [0..1]
 * using the 3x3 Sobel operator: N = normalize(-dX*s, +dY*s, 1).
 */
function buildNormalCanvas(heightBuf, width, height, strength = 2.5, wrap = true) {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const dst = img.data;

  for (let y = 0; y < height; y++) {
    const ym1 = y === 0 ? (wrap ? height - 1 : 0) : y - 1;
    const yp1 = y === height - 1 ? (wrap ? 0 : height - 1) : y + 1;
    const rm1 = ym1 * width;
    const r0 = y * width;
    const rp1 = yp1 * width;

    for (let x = 0; x < width; x++) {
      const xm1 = x === 0 ? (wrap ? width - 1 : 0) : x - 1;
      const xp1 = x === width - 1 ? (wrap ? 0 : width - 1) : x + 1;

      const tl = heightBuf[rm1 + xm1];
      const t = heightBuf[rm1 + x];
      const tr = heightBuf[rm1 + xp1];
      const l = heightBuf[r0 + xm1];
      const r = heightBuf[r0 + xp1];
      const bl = heightBuf[rp1 + xm1];
      const b = heightBuf[rp1 + x];
      const br = heightBuf[rp1 + xp1];

      const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);

      // OpenGL Y-up with CanvasTexture flipY = true
      let nx = -dX * strength;
      let ny = dY * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (r0 + x) * 4;
      const rr = (nx * 127.5 + 128) | 0;
      const gg = (ny * 127.5 + 128) | 0;
      const bb = (nz * 127.5 + 128) | 0;
      dst[idx] = rr < 0 ? 0 : rr > 255 ? 255 : rr;
      dst[idx + 1] = gg < 0 ? 0 : gg > 255 ? 255 : gg;
      dst[idx + 2] = bb < 0 ? 0 : bb > 255 ? 255 : bb;
      dst[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function buildNormalFromCanvas(heightCanvas, strength = 2.5, wrap = true) {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const ctx = heightCanvas.getContext('2d');
  const data = ctx.getImageData(0, 0, w, h).data;
  const buf = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    buf[i] = data[i * 4] / 255;
  }
  return buildNormalCanvas(buf, w, h, strength, wrap);
}

function makeTexture(canvas, {
  colorSpace = THREE.NoColorSpace,
  wrap = THREE.RepeatWrapping,
  anisotropy = 4,
  flipY = true,
  channel = 0,
} = {}, registry) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.anisotropy = anisotropy;
  tex.flipY = flipY;
  tex.channel = channel;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  if (registry) registry.add(tex);
  return tex;
}

function createBuffers(w, h) {
  const albedo = makeCanvas(w, h);
  const orm = makeCanvas(w, h);
  const ctxA = albedo.getContext('2d');
  const ctxO = orm.getContext('2d');
  return {
    w,
    h,
    albedo,
    orm,
    ctxA,
    ctxO,
    imgA: ctxA.createImageData(w, h),
    imgO: ctxO.createImageData(w, h),
    height: new Float32Array(w * h),
  };
}

function commitBuffers(buf, normalStrength, wrap, anisotropy, texRegistry) {
  buf.ctxA.putImageData(buf.imgA, 0, 0);
  buf.ctxO.putImageData(buf.imgO, 0, 0);
  const normalCanvas = buildNormalCanvas(buf.height, buf.w, buf.h, normalStrength, wrap === THREE.RepeatWrapping);
  return {
    map: makeTexture(buf.albedo, { colorSpace: THREE.SRGBColorSpace, wrap, anisotropy }, texRegistry),
    normalMap: makeTexture(normalCanvas, { colorSpace: THREE.NoColorSpace, wrap, anisotropy }, texRegistry),
    ormMap: makeTexture(buf.orm, { colorSpace: THREE.NoColorSpace, wrap, anisotropy, channel: 0 }, texRegistry),
  };
}

function setPixel(buf, idx, r, g, b, hVal, ao, rough, metal) {
  const p = idx * 4;
  const ad = buf.imgA.data;
  const od = buf.imgO.data;
  ad[p] = r < 0 ? 0 : r > 255 ? 255 : (r + 0.5) | 0;
  ad[p + 1] = g < 0 ? 0 : g > 255 ? 255 : (g + 0.5) | 0;
  ad[p + 2] = b < 0 ? 0 : b > 255 ? 255 : (b + 0.5) | 0;
  ad[p + 3] = 255;

  const aoB = ao * 255 + 0.5;
  const rgB = rough * 255 + 0.5;
  const mtB = metal * 255 + 0.5;
  od[p] = aoB < 0 ? 0 : aoB > 255 ? 255 : aoB | 0;
  od[p + 1] = rgB < 0 ? 0 : rgB > 255 ? 255 : rgB | 0;
  od[p + 2] = mtB < 0 ? 0 : mtB > 255 ? 255 : mtB | 0;
  od[p + 3] = 255;

  buf.height[idx] = hVal < 0 ? 0 : hVal > 1 ? 1 : hVal;
}

/* -------------------------------------------------------------------------- */
/* Individual Procedural Generators                                           */
/* -------------------------------------------------------------------------- */

function genWhitewashMaps(size, { baseA, baseB, warmDust, rainStreaks = false, seed = 101 }, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const cA = hexToRgb(baseA);
  const cB = hexToRgb(baseB);
  const cD = hexToRgb(warmDust);
  const { w, h } = buf;

  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const macro = tileFbm(u, v, 4, 4, 3, seed);
      const grain = tileFbm(u, v, 24, 24, 2, seed + 17);
      // Hand-troweled lime brush arcs (soft low-frequency directional ripple)
      const trowelPhase = u * Math.PI * 6 + Math.sin(v * Math.PI * 4) * 0.7 + macro * 2.2;
      const trowel = Math.sin(trowelPhase) * 0.5 + 0.5;
      const dustMask = smoothstep(0.55, 0.90, tileFbm(u, v, 6, 6, 3, seed + 43));

      let streak = 0;
      if (rainStreaks) {
        const sNoise = tileFbm(u, v, 14, 2, 3, seed + 89);
        const topFade = smoothstep(0.0, 0.25, v) * (1 - smoothstep(0.55, 1.0, v) * 0.45);
        streak = smoothstep(0.52, 0.85, sNoise) * topFade * 0.42;
      }

      const mixAB = clamp(macro * 0.65 + trowel * 0.22 + (grain - 0.5) * 0.25, 0, 1);
      let r = lerp(cA[0], cB[0], mixAB);
      let g = lerp(cA[1], cB[1], mixAB);
      let b = lerp(cA[2], cB[2], mixAB);

      const dMix = clamp(dustMask * 0.28 + streak, 0, 0.65);
      r = lerp(r, cD[0], dMix);
      g = lerp(g, cD[1], dMix);
      b = lerp(b, cD[2], dMix);

      const hVal = 0.5 + (trowel - 0.5) * 0.16 + (grain - 0.5) * 0.22 + (macro - 0.5) * 0.12;
      const ao = clamp(0.92 + (grain - 0.5) * 0.08 - streak * 0.08, 0.80, 1.0);
      const rough = clamp(0.92 + (grain - 0.5) * 0.12 + dustMask * 0.05, 0.82, 1.0);
      setPixel(buf, y * w + x, r, g, b, hVal, ao, rough, 0.0);
    }
  }
  return commitBuffers(buf, 1.5, THREE.RepeatWrapping, anisotropy, texRegistry);
}

function genSierraStoneMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const { w, h } = buf;
  const rows = 6;
  const rowH = h / rows;
  const colsPerRow = 4;
  const mortarRgb = hexToRgb('#928b7e'); // Soft warm sandy-grey lime mortar (~63% of stone)
  const palette = [
    hexToRgb('#b6ae9d'),
    hexToRgb('#a69e8e'),
    hexToRgb('#9d978c'),
    hexToRgb('#c0b59e'),
    hexToRgb('#a89d89'),
    hexToRgb('#96938a'),
  ];

  for (let y = 0; y < h; y++) {
    const v = y / h;
    const rowIdx = Math.floor(y / rowH);
    const localY = (y - rowIdx * rowH) / rowH;
    const offset = (rowIdx % 2) * 0.5;

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const wobble = (tileFbm(u, v, 16, 16, 2, 211) - 0.5) * 0.032;
      const fCol = u * colsPerRow + offset;
      const colIdx = Math.floor(fCol) % colsPerRow;
      const localX = fCol - Math.floor(fCol);

      const ly = clamp(localY + wobble, 0, 1);
      const lx = clamp(localX + wobble * 0.8, 0, 1);
      const distY = Math.min(ly, 1 - ly);
      const distX = Math.min(lx, 1 - lx);
      const edgeY = distY * rowH;
      const edgeX = distX * (w / colsPerRow);
      const minEdge = Math.min(edgeX, edgeY);

      const jointHalf = 2.6;
      const bevelSpan = 7.5;
      const blockMask = smoothstep(jointHalf, bevelSpan, minEdge);

      const grain = tileFbm(u, v, 32, 32, 3, 223);
      const fine = tileFbm(u, v, 64, 64, 2, 241);
      const blockHash = hash2(colIdx, rowIdx, 257);
      const stoneCol = palette[Math.floor(blockHash * palette.length) % palette.length];
      const shade = 0.90 + hash2(colIdx, rowIdx, 263) * 0.16;

      // Limestone/slate micro-veining
      const strata = Math.sin(v * Math.PI * 18 + grain * 2.5) * 0.04;
      const sr = stoneCol[0] * (shade + strata + (grain - 0.5) * 0.16 + (fine - 0.5) * 0.08);
      const sg = stoneCol[1] * (shade + strata * 0.8 + (grain - 0.5) * 0.15 + (fine - 0.5) * 0.08);
      const sb = stoneCol[2] * (shade + strata * 0.5 + (grain - 0.5) * 0.13 + (fine - 0.5) * 0.08);

      const mr = mortarRgb[0] * (0.92 + (fine - 0.5) * 0.16);
      const mg = mortarRgb[1] * (0.92 + (fine - 0.5) * 0.16);
      const mb = mortarRgb[2] * (0.92 + (fine - 0.5) * 0.16);

      const r = lerp(mr, sr, blockMask);
      const g = lerp(mg, sg, blockMask);
      const b = lerp(mb, sb, blockMask);

      const hVal = lerp(0.32 + fine * 0.10, 0.72 + (grain - 0.5) * 0.18 + (fine - 0.5) * 0.10, blockMask);
      const ao = lerp(0.76, 0.98, smoothstep(jointHalf * 0.7, bevelSpan * 1.3, minEdge));
      const rough = lerp(1.0, 0.88 + (grain - 0.5) * 0.14, blockMask);
      setPixel(buf, y * w + x, r, g, b, hVal, ao, rough, 0.0);
    }
  }
  return commitBuffers(buf, 3.0, THREE.RepeatWrapping, anisotropy, texRegistry);
}

/**
 * Authentic 1947 Ermita ruins masonry directly matching references/wiki_02.jpg:
 * Irregular golden-ochre, honey-buff, grey-slate, and warm russet Sierra Nevada river cobbles
 * set in pale sandy lime mortar (NO black outlines!).
 */
function genErmitaCobbleMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const { w, h } = buf;
  const rng = mulberry32(1947);
  const mortarBase = hexToRgb('#aa9b81'); // Pale warm sandy-ochre lime mortar (~64% brightness)

  // Weighted stone palette matching wiki_02.jpg foreground ruins
  const stonePalette = [
    // Golden-ochre / amber (~32%)
    { c: hexToRgb('#c89a56'), w: 12 },
    { c: hexToRgb('#d4aa64'), w: 10 },
    { c: hexToRgb('#ba8d4c'), w: 10 },
    // Honey-buff / warm cream limestone (~24%)
    { c: hexToRgb('#cfb788'), w: 10 },
    { c: hexToRgb('#d9c89f'), w: 7 },
    { c: hexToRgb('#bfb08d'), w: 7 },
    // Grey-slate / Sierra schist (~22%)
    { c: hexToRgb('#878881'), w: 8 },
    { c: hexToRgb('#99978e'), w: 8 },
    { c: hexToRgb('#787a73'), w: 6 },
    // Warm russet / sienna (~12%)
    { c: hexToRgb('#ab754a'), w: 7 },
    { c: hexToRgb('#b6845a'), w: 5 },
    // Cool weathered ochre-grey (~10%)
    { c: hexToRgb('#aca592'), w: 6 },
    { c: hexToRgb('#9c9583'), w: 4 },
  ];
  const totalWeight = stonePalette.reduce((s, p) => s + p.w, 0);
  const pickStoneColor = () => {
    let r = rng() * totalWeight;
    for (let i = 0; i < stonePalette.length; i++) {
      r -= stonePalette[i].w;
      if (r <= 0) return stonePalette[i].c;
    }
    return stonePalette[0].c;
  };

  // Precompute mortar bed + reusable mineral rock noise arrays once (huge speedup)
  const occ = new Float32Array(w * h);
  const rockNoise = new Float32Array(w * h);
  const microNoise = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const g1 = tileFbm(u, v, 20, 20, 2, 1947);
      const g2 = tileNoise(u, v, 64, 64, 1951);
      const idx = y * w + x;
      rockNoise[idx] = g1;
      microNoise[idx] = g2;
      const mr = mortarBase[0] * (0.90 + (g1 - 0.5) * 0.18 + (g2 - 0.5) * 0.12);
      const mg = mortarBase[1] * (0.90 + (g1 - 0.5) * 0.18 + (g2 - 0.5) * 0.12);
      const mb = mortarBase[2] * (0.90 + (g1 - 0.5) * 0.18 + (g2 - 0.5) * 0.12);
      const hVal = 0.24 + g1 * 0.10 + g2 * 0.05;
      setPixel(buf, idx, mr, mg, mb, hVal, 0.72 + g1 * 0.08, 0.98, 0.0);
    }
  }

  // Generate irregular semi-coursed river cobbles & fractured stones wrapped seamlessly
  const gridX = 13;
  const gridY = 15;
  const stones = [];
  for (let gy = 0; gy < gridY; gy++) {
    const rowShift = (gy % 2) * (0.45 / gridX);
    for (let gx = 0; gx < gridX; gx++) {
      const cx = ((gx + 0.16 + rng() * 0.68) / gridX + rowShift) % 1.0;
      const cy = (gy + 0.16 + rng() * 0.68) / gridY;
      // Natural mix of elongated flat schist slabs & rounded river cobbles
      const isSlab = rng() < 0.42;
      const rx = isSlab ? (21 + rng() * 14) : (13 + rng() * 11);
      const ry = isSlab ? (11 + rng() * 7) : (11 + rng() * 9);
      const angle = (rng() - 0.5) * (isSlab ? 0.34 : 0.95);
      const pFreq1 = 2 + Math.floor(rng() * 3);
      const pFreq2 = 4 + Math.floor(rng() * 4);
      const pPhase1 = rng() * Math.PI * 2;
      const pPhase2 = rng() * Math.PI * 2;
      const pAmp1 = 0.08 + rng() * 0.10;
      const pAmp2 = 0.04 + rng() * 0.07;
      const col = pickStoneColor();
      const tone = 0.88 + rng() * 0.24;
      const elev = 0.64 + rng() * 0.28;
      stones.push({ cx: cx * w, cy: cy * h, rx, ry, angle, pFreq1, pFreq2, pPhase1, pPhase2, pAmp1, pAmp2, col, tone, elev });
    }
  }

  // Add smaller filler chinking stones (ripios) common in Granada stone walls
  for (let i = 0; i < 65; i++) {
    stones.push({
      cx: rng() * w,
      cy: rng() * h,
      rx: 6 + rng() * 7,
      ry: 5 + rng() * 5.5,
      angle: rng() * Math.PI,
      pFreq1: 3,
      pFreq2: 5,
      pPhase1: rng() * 6.28,
      pPhase2: rng() * 6.28,
      pAmp1: 0.11,
      pAmp2: 0.06,
      col: pickStoneColor(),
      tone: 0.85 + rng() * 0.26,
      elev: 0.56 + rng() * 0.22,
    });
  }

  for (let s = 0; s < stones.length; s++) {
    const st = stones[s];
    const cosA = Math.cos(-st.angle);
    const sinA = Math.sin(-st.angle);
    const boundR = Math.ceil(Math.max(st.rx, st.ry) * 1.32);

    for (let dy = -boundR; dy <= boundR; dy++) {
      let py = Math.floor(st.cy + dy);
      py = ((py % h) + h) % h;
      const v = py / h;
      for (let dx = -boundR; dx <= boundR; dx++) {
        let px = Math.floor(st.cx + dx);
        px = ((px % w) + w) % w;
        const u = px / w;

        const lx = (dx * cosA - dy * sinA) / st.rx;
        const ly = (dx * sinA + dy * cosA) / st.ry;
        const theta = Math.atan2(ly, lx);
        const radMod = 1.0
          + Math.sin(theta * st.pFreq1 + st.pPhase1) * st.pAmp1
          + Math.cos(theta * st.pFreq2 + st.pPhase2) * st.pAmp2;
        const normDist = Math.sqrt(lx * lx + ly * ly) / radMod;

        if (normDist >= 1.0) continue;

        const idx = py * w + px;
        // Soft rounded stone profile entering pale lime mortar cleanly
        const profile = smoothstep(1.0, 0.72, normDist);
        const pillow = Math.pow(clamp(1 - normDist * normDist, 0, 1), 0.42);
        const rockGrain = rockNoise[idx];
        const micro = microNoise[idx];

        const hCand = lerp(0.28, st.elev * (0.62 + 0.38 * pillow) + (rockGrain - 0.5) * 0.12 + (micro - 0.5) * 0.05, profile);
        if (hCand < buf.height[idx] && occ[idx] > 0.65) continue;

        // Slight top-light warm mineral nuance, dusty mortar bleed at outer skirt
        const rimDust = (1 - smoothstep(0.68, 0.98, normDist)) * 0.25 + smoothstep(0.75, 1.0, normDist) * 0.30;
        const mod = st.tone * (0.86 + 0.16 * pillow + (rockGrain - 0.5) * 0.18 + (micro - 0.5) * 0.08);
        let r = st.col[0] * mod;
        let g = st.col[1] * mod;
        let b = st.col[2] * mod;
        const p = idx * 4;
        const mr = buf.imgA.data[p];
        const mg = buf.imgA.data[p + 1];
        const mb = buf.imgA.data[p + 2];

        const blend = clamp(profile * (1 - rimDust * 0.42), 0, 1);
        r = lerp(mr, r, blend);
        g = lerp(mg, g, blend);
        b = lerp(mb, b, blend);

        const ao = lerp(0.74, 0.99, smoothstep(0.98, 0.60, normDist));
        const rough = lerp(0.97, 0.84 + (rockGrain - 0.5) * 0.14, profile);

        setPixel(buf, idx, r, g, b, Math.max(buf.height[idx], hCand), ao, rough, 0.0);
        occ[idx] = Math.max(occ[idx], profile);
      }
    }
  }

  return commitBuffers(buf, 4.2, THREE.RepeatWrapping, anisotropy, texRegistry);
}

/**
 * Sun-baked Granada curved Arab clay roof tiles (teja árabe).
 * Matches references/pnoa_overhead.jpg and wiki_02.jpg: pale sandy-ochre / honey-terracotta / light sienna!
 */
function genAndalusianTileMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const { w, h } = buf;
  const cols = 10;
  const courses = 7;

  // Distinctly lighter, warmer honey-sand-ochre Granada palette
  const tilePalette = [
    hexToRgb('#ccb086'),
    hexToRgb('#c3a273'),
    hexToRgb('#d4bc96'),
    hexToRgb('#b89464'),
    hexToRgb('#c9a778'),
    hexToRgb('#c0a27a'),
    hexToRgb('#d1b489'),
    hexToRgb('#b58d5f'),
  ];
  const dustCol = hexToRgb('#d8cbb3');
  const lichenCol = hexToRgb('#8e8b65');
  const lipShadeCol = hexToRgb('#876c4a'); // Warm sienna underlap shadow (~64%, never black!)

  for (let y = 0; y < h; y++) {
    const v = y / h;
    const fRow = v * courses;
    const rowIdx = Math.floor(fRow) % courses;
    const rowT = fRow - Math.floor(fRow); // 0 = top under upper overlap, 1 = bottom lip

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const fCol = u * cols;
      const colIdx = Math.floor(fCol) % cols;
      const colT = fCol - Math.floor(fCol); // [0..1) per barrel period

      // Curved barrel profile: cobija (ridge arch) + canal (valley trough)
      const isCobija = colT < 0.56;
      let archH;
      let inTrough;
      if (isCobija) {
        const a = (colT / 0.56) * Math.PI;
        archH = 0.42 + Math.sin(a) * 0.50;
        inTrough = 0;
      } else {
        const a = ((colT - 0.56) / 0.44) * Math.PI;
        archH = 0.42 - Math.sin(a) * 0.24;
        inTrough = Math.sin(a);
      }

      // Slight horizontal tile overlap lip along course boundary
      const slopeLift = rowT * 0.12;
      const lipSoft = smoothstep(0.0, 0.08, rowT); // Soft step below upper tile lip
      const underLipShadow = 1 - smoothstep(0.0, 0.12, rowT);

      const tileHash = hash2(colIdx, rowIdx, 401);
      const baseCol = tilePalette[Math.floor(tileHash * tilePalette.length) % tilePalette.length];
      const varMul = 0.90 + hash2(colIdx, rowIdx, 409) * 0.20;

      const clayGrain = tileFbm(u, v, 32, 32, 3, 419);
      const weather = tileFbm(u, v, 10, 10, 2, 431);
      const lichen = smoothstep(0.76, 0.92, tileFbm(u, v, 18, 18, 2, 443)) * (0.3 + inTrough * 0.7);

      // Sun-bleached crests & dusty troughs
      const crestBleach = isCobija ? Math.sin((colT / 0.56) * Math.PI) * 0.14 : 0;
      let r = baseCol[0] * varMul * (0.93 + (clayGrain - 0.5) * 0.14);
      let g = baseCol[1] * varMul * (0.93 + (clayGrain - 0.5) * 0.14);
      let b = baseCol[2] * varMul * (0.93 + (clayGrain - 0.5) * 0.14);

      const dustAmt = clamp(inTrough * 0.22 + crestBleach * 0.5 + (weather - 0.5) * 0.10, 0, 0.35);
      r = lerp(r, dustCol[0], dustAmt);
      g = lerp(g, dustCol[1], dustAmt);
      b = lerp(b, dustCol[2], dustAmt);

      r = lerp(r, lichenCol[0], lichen * 0.38);
      g = lerp(g, lichenCol[1], lichen * 0.38);
      b = lerp(b, lichenCol[2], lichen * 0.38);

      // Soft warm shadow beneath overlapping tile lip
      const shAmt = underLipShadow * 0.42 + inTrough * 0.14;
      r = lerp(r, lipShadeCol[0], shAmt);
      g = lerp(g, lipShadeCol[1], shAmt);
      b = lerp(b, lipShadeCol[2], shAmt);

      const hVal = clamp((archH + slopeLift) * lerp(0.55, 1.0, lipSoft) + (clayGrain - 0.5) * 0.05, 0, 1);
      const ao = clamp(0.98 - inTrough * 0.20 - underLipShadow * 0.22, 0.68, 1.0);
      const rough = clamp(0.86 + (clayGrain - 0.5) * 0.14 + inTrough * 0.08, 0.78, 1.0);

      setPixel(buf, y * w + x, r, g, b, hVal, ao, rough, 0.0);
    }
  }
  return commitBuffers(buf, 4.6, THREE.RepeatWrapping, anisotropy, texRegistry);
}

function genTerraceBrickMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const { w, h } = buf;
  const rows = 8;
  const cols = 4;
  const groutCol = hexToRgb('#a7917c'); // Soft sandy-buff grout (~68% of tile)
  const palette = [
    hexToRgb('#ca9371'),
    hexToRgb('#bf8664'),
    hexToRgb('#d19f7d'),
    hexToRgb('#c58e6b'),
  ];

  for (let y = 0; y < h; y++) {
    const v = y / h;
    const fRow = v * rows;
    const rowIdx = Math.floor(fRow) % rows;
    const ly = fRow - Math.floor(fRow);
    const shift = (rowIdx % 2) * 0.5;

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const fCol = u * cols + shift;
      const colIdx = Math.floor(fCol) % cols;
      const lx = fCol - Math.floor(fCol);

      const edgeX = Math.min(lx, 1 - lx) * (w / cols);
      const edgeY = Math.min(ly, 1 - ly) * (h / rows);
      const minEdge = Math.min(edgeX, edgeY);
      const tileMask = smoothstep(2.0, 5.2, minEdge);

      const grain = tileFbm(u, v, 28, 28, 3, 503);
      const wear = tileFbm(u, v, 6, 6, 2, 509);
      const bHash = hash2(colIdx, rowIdx, 521);
      const base = palette[Math.floor(bHash * palette.length) % palette.length];
      const shade = 0.92 + hash2(colIdx, rowIdx, 523) * 0.16;

      const tr = base[0] * shade * (0.94 + (grain - 0.5) * 0.12 + (wear - 0.5) * 0.08);
      const tg = base[1] * shade * (0.94 + (grain - 0.5) * 0.12 + (wear - 0.5) * 0.08);
      const tb = base[2] * shade * (0.94 + (grain - 0.5) * 0.11 + (wear - 0.5) * 0.08);

      const r = lerp(groutCol[0] * (0.94 + (grain - 0.5) * 0.14), tr, tileMask);
      const g = lerp(groutCol[1] * (0.94 + (grain - 0.5) * 0.14), tg, tileMask);
      const b = lerp(groutCol[2] * (0.94 + (grain - 0.5) * 0.14), tb, tileMask);

      const hVal = lerp(0.30, 0.72 + (grain - 0.5) * 0.08, tileMask);
      const ao = lerp(0.78, 0.98, smoothstep(1.5, 6.5, minEdge));
      const rough = lerp(0.98, 0.85 + (grain - 0.5) * 0.12, tileMask);
      setPixel(buf, y * w + x, r, g, b, hVal, ao, rough, 0.0);
    }
  }
  return commitBuffers(buf, 2.4, THREE.RepeatWrapping, anisotropy, texRegistry);
}

function genConcretePlazaMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const { w, h } = buf;
  const grid = 4;
  const jointCol = hexToRgb('#a49d90'); // Soft warm travertine joint (~72% brightness)
  const baseA = hexToRgb('#dad3c6');
  const baseB = hexToRgb('#cdc6b8');

  for (let y = 0; y < h; y++) {
    const v = y / h;
    const fRow = v * grid;
    const rowIdx = Math.floor(fRow) % grid;
    const ly = fRow - Math.floor(fRow);

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const fCol = u * grid;
      const colIdx = Math.floor(fCol) % grid;
      const lx = fCol - Math.floor(fCol);

      const edgeX = Math.min(lx, 1 - lx) * (w / grid);
      const edgeY = Math.min(ly, 1 - ly) * (h / grid);
      const minEdge = Math.min(edgeX, edgeY);
      const slabMask = smoothstep(1.6, 4.2, minEdge);

      const fine = tileFbm(u, v, 40, 40, 3, 601);
      const macro = tileFbm(u, v, 6, 6, 2, 607);
      const slabVar = hash2(colIdx, rowIdx, 613);
      const mix = clamp(slabVar * 0.55 + macro * 0.45, 0, 1);

      const sr = lerp(baseA[0], baseB[0], mix) * (0.95 + (fine - 0.5) * 0.10);
      const sg = lerp(baseA[1], baseB[1], mix) * (0.95 + (fine - 0.5) * 0.10);
      const sb = lerp(baseA[2], baseB[2], mix) * (0.95 + (fine - 0.5) * 0.10);

      const r = lerp(jointCol[0], sr, slabMask);
      const g = lerp(jointCol[1], sg, slabMask);
      const b = lerp(jointCol[2], sb, slabMask);

      const hVal = lerp(0.32, 0.68 + (fine - 0.5) * 0.10, slabMask);
      const ao = lerp(0.80, 0.99, smoothstep(1.2, 5.5, minEdge));
      const rough = lerp(0.98, 0.88 + (fine - 0.5) * 0.12, slabMask);
      setPixel(buf, y * w + x, r, g, b, hVal, ao, rough, 0.0);
    }
  }
  return commitBuffers(buf, 2.0, THREE.RepeatWrapping, anisotropy, texRegistry);
}

/**
 * Herringbone beige/warm-grey pedestrian sidewalk pavers matching references/wiki_02.jpg foreground.
 * Seamless integer period tiling (cell = 32px, 2:1 paver aspect => 64x32 blocks).
 */
function genSidewalkTileMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const { w, h } = buf;
  const cells = 16; // 32px square sub-cells when size = 512; period of herringbone = 4 sub-cells
  const cellPx = w / cells;
  const jointCol = hexToRgb('#908878'); // Soft warm-grey sandy joint (~68% of tile)
  const pal = [
    hexToRgb('#d2c6b1'),
    hexToRgb('#c7bba5'),
    hexToRgb('#d6ccba'),
    hexToRgb('#c2b59e'),
  ];

  for (let y = 0; y < h; y++) {
    const v = y / h;
    const cy = Math.floor(y / cellPx);
    const fy = (y - cy * cellPx) / cellPx;

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const cx = Math.floor(x / cellPx);
      const fx = (x - cx * cellPx) / cellPx;

      // Canonical seamless 2:1 herringbone assignment using integer lattice (cx, cy)
      const diag = ((cx + cy) % 4 + 4) % 4;
      let localU;
      let localV;
      let brickIdX;
      let brickIdY;
      let lenU;
      let lenV;

      if (diag === 0) {
        // Horizontal brick, left half
        localU = fx * 0.5;
        localV = fy;
        brickIdX = cx;
        brickIdY = cy;
        lenU = 2;
        lenV = 1;
      } else if (diag === 1) {
        // Horizontal brick, right half
        localU = 0.5 + fx * 0.5;
        localV = fy;
        brickIdX = (cx - 1 + cells) % cells;
        brickIdY = cy;
        lenU = 2;
        lenV = 1;
      } else if (diag === 2) {
        // Vertical brick, bottom/top pair
        localU = fx;
        localV = fy * 0.5;
        brickIdX = cx;
        brickIdY = cy;
        lenU = 1;
        lenV = 2;
      } else {
        // Vertical brick, second half (connects upward to cx+1? Wait: keep aligned with (cx, cy-1)!)
        // Wait: (cx, cy-1) has diag = (cx+cy-1)%4 = 2! So (cx, cy) and (cx, cy-1) share vertical brick!
        localU = fx;
        localV = 0.5 + fy * 0.5;
        brickIdX = cx;
        brickIdY = (cy - 1 + cells) % cells;
        lenU = 1;
        lenV = 2;
      }

      const dX = Math.min(localU, 1 - localU) * (lenU * cellPx);
      const dY = Math.min(localV, 1 - localV) * (lenV * cellPx);
      const minEdge = Math.min(dX, dY);
      const tileMask = smoothstep(1.3, 3.6, minEdge);

      const grain = tileFbm(u, v, 36, 36, 2, 709);
      const bh = hash2(brickIdX, brickIdY, 719);
      const base = pal[Math.floor(bh * pal.length) % pal.length];
      const shade = 0.93 + hash2(brickIdX, brickIdY, 727) * 0.14;

      const r = lerp(jointCol[0] * (0.94 + (grain - 0.5) * 0.12), base[0] * shade * (0.95 + (grain - 0.5) * 0.11), tileMask);
      const g = lerp(jointCol[1] * (0.94 + (grain - 0.5) * 0.12), base[1] * shade * (0.95 + (grain - 0.5) * 0.11), tileMask);
      const b = lerp(jointCol[2] * (0.94 + (grain - 0.5) * 0.12), base[2] * shade * (0.95 + (grain - 0.5) * 0.11), tileMask);

      const hVal = lerp(0.32, 0.72 + (grain - 0.5) * 0.09, tileMask);
      const ao = lerp(0.76, 0.98, smoothstep(1.0, 4.5, minEdge));
      const rough = lerp(0.98, 0.87 + (grain - 0.5) * 0.10, tileMask);
      setPixel(buf, y * w + x, r, g, b, hVal, ao, rough, 0.0);
    }
  }
  return commitBuffers(buf, 2.5, THREE.RepeatWrapping, anisotropy, texRegistry);
}

/**
 * Dedicated 512x512 hero carved Andalusian dark walnut sanctuary double doors
 * with Mudéjar/regionalist recessed coffered panels, central astragal, bronze studs & ring knockers.
 */
function genDoorWalnutMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const { w, h } = buf;

  const paintPanelBevel = (x, y, x0, y0, x1, y1, margin, outerH, innerH, depth) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return null;
    const d = Math.min(x - x0, x1 - x, y - y0, y1 - y);
    if (d < margin) {
      const t = d / margin;
      return { h: lerp(outerH, innerH, t), shade: lerp(0.84, 0.74, t), ao: lerp(0.92, 0.74, t) };
    }
    if (d < margin * 1.7) {
      const t = (d - margin) / (margin * 0.7);
      return { h: lerp(innerH, innerH + depth, t), shade: lerp(0.78, 0.98, t), ao: lerp(0.76, 0.92, t) };
    }
    return { h: innerH + depth, shade: 0.96, ao: 0.92 };
  };

  const leafPanels = (leafX0, leafX1) => [
    // Upper Mudéjar square coffer
    [leafX0 + 28, 52, leafX1 - 28, 178, 12],
    // Middle tall coffer
    [leafX0 + 28, 206, leafX1 - 28, 354, 14],
    // Lower kick panel
    [leafX0 + 28, 382, leafX1 - 28, 466, 11],
  ];
  const allPanels = [...leafPanels(24, 248), ...leafPanels(264, 488)];

  // Base wood grain + recessed carved panels
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      // Frame orientation: horizontal grain on cross-rails, vertical on stiles
      const onRail = (y < 52 || (y > 178 && y < 206) || (y > 354 && y < 382) || y > 466) && (x > 24 && x < 488);
      const gu = onRail ? v * 28 : u * 28;
      const gv = onRail ? u * 3 : v * 3;
      const grain = tileFbm(gu % 1, gv % 1, 16, 4, 3, 809);
      const fiber = Math.sin((onRail ? y : x) * 0.55 + grain * 5.0) * 0.5 + 0.5;
      const plankSeam = 0.90 + fiber * 0.14 + (grain - 0.5) * 0.16;

      let r = 92 * plankSeam;
      let g = 60 * plankSeam;
      let b = 39 * plankSeam;
      let hVal = 0.62 + (grain - 0.5) * 0.08 + (fiber - 0.5) * 0.04;
      let ao = 0.95;
      let rough = 0.88 + (grain - 0.5) * 0.14;
      let metal = 0.0;

      // Outer door casing jambs
      if (x < 22 || x > 490 || y < 20) {
        r *= 0.78; g *= 0.76; b *= 0.76;
        hVal = 0.78;
        ao = 0.88;
      }

      // Recessed carved panels + inner raised diamond/octagonal Mudéjar boss
      for (let i = 0; i < allPanels.length; i++) {
        const [x0, y0, x1, y1, margin] = allPanels[i];
        const hit = paintPanelBevel(x, y, x0, y0, x1, y1, margin, 0.62, 0.28, 0.22);
        if (!hit) continue;
        r *= hit.shade;
        g *= hit.shade;
        b *= hit.shade;
        hVal = hit.h + (grain - 0.5) * 0.04;
        ao = hit.ao;

        // Inner raised diamond carving
        const cx = (x0 + x1) * 0.5;
        const cy = (y0 + y1) * 0.5;
        const rx = (x1 - x0) * 0.34;
        const ry = (y1 - y0) * 0.34;
        const manh = Math.abs(x - cx) / rx + Math.abs(y - cy) / ry;
        if (manh < 1.0) {
          const boss = 1.0 - manh;
          hVal += boss * 0.20;
          r *= 1.0 + boss * 0.08;
          g *= 1.0 + boss * 0.06;
          b *= 1.0 + boss * 0.04;
        }
        // Subtle Mudéjar octagonal diagonal groove on upper panels
        if (y1 < 190) {
          const octDist = Math.abs(Math.abs(x - cx) - Math.abs(y - cy));
          const rad = Math.hypot(x - cx, y - cy);
          if (octDist < 2.2 && rad > 18 && rad < 52) {
            hVal -= 0.09;
            ao *= 0.85;
          }
        }
        break;
      }

      // Central meeting stile (astragal) & center leaf seam
      if (x >= 247 && x <= 265) {
        const distC = Math.abs(x - 256);
        if (distC < 1.4) {
          r *= 0.42; g *= 0.40; b *= 0.40;
          hVal = 0.20;
          ao = 0.62;
        } else {
          const cap = smoothstep(9.0, 2.0, distC);
          r *= 0.90 + cap * 0.14;
          g *= 0.89 + cap * 0.12;
          b *= 0.88 + cap * 0.10;
          hVal = 0.66 + cap * 0.16;
          ao = 0.92;
        }
      }

      setPixel(buf, y * w + x, r, g, b, hVal, ao, rough, metal);
    }
  }

  // Aged bronze studs (clavos de bronce) along rails
  const studYs = [36, 192, 368, 480];
  const studXs = [44, 96, 148, 200, 236, 276, 312, 364, 416, 468];
  const drawMetallicDisc = (cx, cy, radius, innerCol, outerCol, heightPeak, metalVal, roughVal) => {
    const rCeil = Math.ceil(radius + 2);
    for (let dy = -rCeil; dy <= rCeil; dy++) {
      const py = Math.round(cy + dy);
      if (py < 0 || py >= h) continue;
      for (let dx = -rCeil; dx <= rCeil; dx++) {
        const px = Math.round(cx + dx);
        if (px < 0 || px >= w) continue;
        const d = Math.hypot(dx, dy);
        if (d > radius + 1.2) continue;
        const idx = py * w + px;
        if (d > radius) {
          // Soft contact shadow ring around bronze hardware
          const sh = lerp(0.75, 1.0, (d - radius) / 1.2);
          const p = idx * 4;
          buf.imgA.data[p] *= sh;
          buf.imgA.data[p + 1] *= sh;
          buf.imgA.data[p + 2] *= sh;
          buf.imgO.data[p] = Math.min(buf.imgO.data[p], Math.round(255 * 0.78));
          continue;
        }
        const t = d / radius;
        const dome = Math.sqrt(Math.max(0, 1 - t * t));
        const r = lerp(innerCol[0], outerCol[0], t * t);
        const g = lerp(innerCol[1], outerCol[1], t * t);
        const b = lerp(innerCol[2], outerCol[2], t * t);
        setPixel(buf, idx, r, g, b, buf.height[idx] + dome * heightPeak, 0.96, roughVal, metalVal);
      }
    }
  };

  const bronzeLight = hexToRgb('#ba8e4d');
  const bronzeDark = hexToRgb('#644726');
  for (const sy of studYs) {
    for (const sx of studXs) {
      drawMetallicDisc(sx, sy, 6.2, bronzeLight, bronzeDark, 0.24, 0.88, 0.44);
    }
  }

  // Two ornate ring pull knockers (aldabas) centered in middle panels
  for (const kx of [136, 376]) {
    const ky = 278;
    // Backplate rosette
    drawMetallicDisc(kx, ky, 15, bronzeLight, bronzeDark, 0.14, 0.86, 0.48);
    // Hanging ring (torus arc)
    const ringR = 20;
    const tubeR = 4.2;
    for (let dy = -28; dy <= 28; dy++) {
      const py = Math.round(ky + 14 + dy);
      if (py < 0 || py >= h) continue;
      for (let dx = -28; dx <= 28; dx++) {
        const px = Math.round(kx + dx);
        if (px < 0 || px >= w) continue;
        const dr = Math.abs(Math.hypot(dx, dy) - ringR);
        if (dr > tubeR) continue;
        const dome = Math.sqrt(Math.max(0, 1 - (dr / tubeR) ** 2));
        const idx = py * w + px;
        setPixel(
          buf,
          idx,
          lerp(bronzeDark[0], bronzeLight[0], dome),
          lerp(bronzeDark[1], bronzeLight[1], dome),
          lerp(bronzeDark[2], bronzeLight[2], dome),
          buf.height[idx] + dome * 0.22,
          0.95,
          0.42,
          0.88
        );
      }
    }
  }

  return commitBuffers(buf, 3.8, THREE.ClampToEdgeWrapping, anisotropy, texRegistry);
}

/**
 * Dedicated 512x512 Granada Fajalauza ceramic tile plaque (azulejoFatima).
 * Upright flipY = true, ClampToEdgeWrapping.
 */
function genAzulejoFatimaMaps(size, anisotropy, texRegistry) {
  const albedo = makeCanvas(size, size);
  const ctx = albedo.getContext('2d');
  const hCanvas = makeCanvas(size, size);
  const hCtx = hCanvas.getContext('2d');
  const orm = makeCanvas(size, size);
  const oCtx = orm.getContext('2d');

  // Cream tin-glaze base
  ctx.fillStyle = '#f3ede0';
  ctx.fillRect(0, 0, size, size);

  // Subtle glaze tonal variation
  const grad = ctx.createRadialGradient(size * 0.5, size * 0.45, 20, size * 0.5, size * 0.5, size * 0.68);
  grad.addColorStop(0, 'rgba(255, 252, 244, 0.45)');
  grad.addColorStop(1, 'rgba(218, 208, 189, 0.35)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Height & ORM base (glossy ceramic glaze ~0.24 roughness)
  hCtx.fillStyle = '#b4b4b4';
  hCtx.fillRect(0, 0, size, size);
  oCtx.fillStyle = 'rgb(245, 62, 0)'; // AO=0.96, Rough=0.24, Metal=0
  oCtx.fillRect(0, 0, size, size);

  const cobalt = '#1d428a';
  const cobaltDeep = '#153068';
  const ochre = '#cf9228';
  const olive = '#467342';
  const granada = '#b44c34';
  const skyBlue = '#3e73a8';

  // Outer cobalt framing bands
  ctx.strokeStyle = cobalt;
  ctx.lineWidth = 8;
  ctx.strokeRect(14, 14, size - 28, size - 28);
  ctx.lineWidth = 3;
  ctx.strokeRect(26, 26, size - 52, size - 52);

  // Ochre accent stripe
  ctx.strokeStyle = ochre;
  ctx.lineWidth = 4;
  ctx.strokeRect(66, 66, size - 132, size - 132);
  ctx.strokeStyle = cobalt;
  ctx.lineWidth = 3;
  ctx.strokeRect(74, 74, size - 148, size - 148);

  // Fajalauza floral border motif (alternating cobalt flowers & ochre diamonds)
  const drawFlower = (cx, cy, r, petalCol, centerCol) => {
    ctx.fillStyle = petalCol;
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * r * 0.65, cy + Math.sin(a) * r * 0.65, r * 0.42, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = centerCol;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.36, 0, Math.PI * 2);
    ctx.fill();
  };

  const drawLeaf = (cx, cy, angle, len) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.fillStyle = olive;
    ctx.beginPath();
    ctx.ellipse(len * 0.5, 0, len * 0.5, len * 0.24, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const borderStep = 56;
  for (let i = 96; i <= size - 96; i += borderStep) {
    // Top & bottom borders
    const alt = ((i - 96) / borderStep) % 2 === 0;
    for (const yPos of [46, size - 46]) {
      drawLeaf(i - 16, yPos, -0.4, 16);
      drawLeaf(i + 16, yPos, Math.PI + 0.4, 16);
      drawFlower(i, yPos, 11, alt ? cobalt : skyBlue, ochre);
    }
    // Left & right borders
    for (const xPos of [46, size - 46]) {
      drawLeaf(xPos, i - 16, Math.PI * 0.5 - 0.4, 16);
      drawLeaf(xPos, i + 16, -Math.PI * 0.5 + 0.4, 16);
      drawFlower(xPos, i, 11, alt ? skyBlue : cobalt, ochre);
    }
  }

  // Corner Granada pomegranates (symbol of Granada!)
  for (const [cx, cy] of [[46, 46], [size - 46, 46], [46, size - 46], [size - 46, size - 46]]) {
    ctx.fillStyle = granada;
    ctx.beginPath();
    ctx.arc(cx, cy, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = cobalt;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = ochre;
    ctx.beginPath();
    ctx.arc(cx, cy, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle corner scallops inside inner panel
  ctx.strokeStyle = skyBlue;
  ctx.lineWidth = 2;
  ctx.strokeRect(84, 84, size - 168, size - 168);

  // Marian Crown & Radiant Rosette Emblem (upper center)
  const ex = size * 0.5;
  const ey = 174;
  // Soft cobalt sunburst rays
  ctx.save();
  ctx.translate(ex, ey);
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI * 2) / 16;
    ctx.strokeStyle = i % 2 === 0 ? ochre : skyBlue;
    ctx.lineWidth = i % 2 === 0 ? 3.0 : 1.6;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 34, Math.sin(a) * 34);
    ctx.lineTo(Math.cos(a) * (i % 2 === 0 ? 58 : 48), Math.sin(a) * (i % 2 === 0 ? 58 : 48));
    ctx.stroke();
  }
  // Golden Marian Crown silhouette
  ctx.fillStyle = ochre;
  ctx.strokeStyle = cobaltDeep;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(-34, 16);
  ctx.lineTo(-40, -14);
  ctx.lineTo(-18, -2);
  ctx.lineTo(0, -28);
  ctx.lineTo(18, -2);
  ctx.lineTo(40, -14);
  ctx.lineTo(34, 16);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Crown cross & jewels
  ctx.fillStyle = cobalt;
  ctx.fillRect(-36, 12, 72, 10);
  ctx.strokeRect(-36, 12, 72, 10);
  for (const jx of [-22, 0, 22]) {
    ctx.fillStyle = jx === 0 ? granada : '#f3ede0';
    ctx.beginPath();
    ctx.arc(jx, 17, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = ochre;
  ctx.fillRect(-2.5, -46, 5, 18);
  ctx.fillRect(-7, -41, 14, 4.5);

  // Subtle rosette ring of 12 stars beneath
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI * 2) / 12;
    ctx.fillStyle = cobalt;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * 64, Math.sin(a) * 64, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Crisp serif lettering
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = cobaltDeep;
  ctx.font = 'bold 21px Georgia, "Times New Roman", serif';
  ctx.fillText('SANTUARIO DE', ex, 272);

  ctx.font = 'bold 26px Georgia, "Times New Roman", serif';
  ctx.fillText('NTRA. SRA. DE FÁTIMA', ex, 310);

  // Decorative divider
  ctx.strokeStyle = ochre;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(ex - 92, 342);
  ctx.lineTo(ex + 92, 342);
  ctx.stroke();
  drawFlower(ex, 342, 7, cobalt, ochre);

  ctx.fillStyle = '#a86e18';
  ctx.font = 'bold 28px Georgia, "Times New Roman", serif';
  ctx.fillText('· 1961 ·', ex, 378);

  ctx.fillStyle = cobalt;
  ctx.font = '15px Georgia, "Times New Roman", serif';
  ctx.fillText('LANCHA DEL GENIL · GRANADA', ex, 408);

  // 4x4 physical ceramic tile grout seams (soft pale warm grey, matte in ORM)
  const tileN = 4;
  const tilePx = size / tileN;
  for (let i = 1; i < tileN; i++) {
    const p = i * tilePx;
    // Vertical seam
    ctx.fillStyle = 'rgba(182, 174, 158, 0.78)';
    ctx.fillRect(p - 1.5, 0, 3, size);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.30)';
    ctx.fillRect(p + 1.5, 0, 1.2, size);
    // Horizontal seam
    ctx.fillStyle = 'rgba(182, 174, 158, 0.78)';
    ctx.fillRect(0, p - 1.5, size, 3);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.30)';
    ctx.fillRect(0, p + 1.5, size, 1.2);

    // Recessed height & matte roughness inside grout
    hCtx.fillStyle = '#505050';
    hCtx.fillRect(p - 2, 0, 4, size);
    hCtx.fillRect(0, p - 2, size, 4);

    oCtx.fillStyle = 'rgb(200, 224, 0)';
    oCtx.fillRect(p - 2, 0, 4, size);
    oCtx.fillRect(0, p - 2, size, 4);
  }

  const normalCanvas = buildNormalFromCanvas(hCanvas, 2.2, false);
  return {
    map: makeTexture(albedo, { colorSpace: THREE.SRGBColorSpace, wrap: THREE.ClampToEdgeWrapping, anisotropy, flipY: true }, texRegistry),
    normalMap: makeTexture(normalCanvas, { colorSpace: THREE.NoColorSpace, wrap: THREE.ClampToEdgeWrapping, anisotropy, flipY: true }, texRegistry),
    ormMap: makeTexture(orm, { colorSpace: THREE.NoColorSpace, wrap: THREE.ClampToEdgeWrapping, anisotropy, flipY: true, channel: 0 }, texRegistry),
  };
}

/**
 * Dedicated 512x512 radial leaded stained glass for the iconic 16-spoke Rose Windows (wiki_02.jpg).
 * Includes matching emissiveMap where glass panes glow warmly at night while iron spokes stay pure #000.
 */
function genRoseGlassMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const emissive = makeCanvas(size, size);
  const ctxE = emissive.getContext('2d');
  const imgE = ctxE.createImageData(size, size);
  const { w, h } = buf;
  const cx = w * 0.5;
  const cy = h * 0.5;
  const maxR = w * 0.486;

  // Delicate pearl-amber-sapphire daylight colors matching wiki_02.jpg
  const outerDay = [
    hexToRgb('#dcd8cf'),
    hexToRgb('#d7c7aa'),
    hexToRgb('#b6c2cf'),
    hexToRgb('#d5d1c6'),
  ];
  const outerGlow = [
    hexToRgb('#ffd896'),
    hexToRgb('#ffc670'),
    hexToRgb('#9cc1eb'),
    hexToRgb('#ffe5b4'),
  ];
  const midDay = [
    hexToRgb('#cfb285'),
    hexToRgb('#a6b6c9'),
    hexToRgb('#d5be9e'),
    hexToRgb('#c8a28c'),
  ];
  const midGlow = [
    hexToRgb('#ffb95e'),
    hexToRgb('#8bb6ea'),
    hexToRgb('#ffda96'),
    hexToRgb('#f5a670'),
  ];
  const ironCol = hexToRgb('#242931');
  const spokes = 16;

  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.hypot(dx, dy);
      const rNorm = r / maxR;
      const idx = y * w + x;
      const p = idx * 4;

      const angle = Math.atan2(dy, dx) + Math.PI; // [0..2PI)
      const sectorF = (angle / (Math.PI * 2)) * spokes;
      const sectorIdx = Math.floor(sectorF) % spokes;
      const sectorT = sectorF - Math.floor(sectorF);
      const distSpokePx = Math.min(sectorT, 1 - sectorT) * (2 * Math.PI * r / spokes);

      const isOuterSurround = rNorm > 0.945;
      const isOuterRim = rNorm > 0.91 && rNorm <= 0.945;
      const isMidRing = Math.abs(rNorm - 0.56) < 0.022;
      const isHubRing = Math.abs(rNorm - 0.23) < 0.020;
      const isCenterBoss = rNorm < 0.06;
      const isSpoke = rNorm >= 0.05 && rNorm <= 0.945 && distSpokePx < (rNorm > 0.56 ? 3.8 : 3.2);
      const isSubArc = rNorm > 0.72 && Math.abs(rNorm - 0.75) < 0.008;

      if (isOuterSurround || isOuterRim || isMidRing || isHubRing || isCenterBoss || isSpoke || isSubArc) {
        const shade = isOuterSurround ? 0.78 : isSubArc ? 1.15 : 1.0;
        setPixel(
          buf,
          idx,
          ironCol[0] * shade,
          ironCol[1] * shade,
          ironCol[2] * shade,
          isOuterSurround ? 0.90 : 0.80,
          0.90,
          0.45,
          0.80
        );
        // Spokes & iron rings stay crisp black silhouettes at night
        imgE.data[p] = 0;
        imgE.data[p + 1] = 0;
        imgE.data[p + 2] = 0;
        imgE.data[p + 3] = 255;
        continue;
      }

      // Mottled cathedral stained glass panes
      const mottle = tileFbm(u, v, 20, 20, 3, 911);
      const ripple = Math.sin(rNorm * 38 + mottle * 3.0) * 0.03;
      let dc;
      let gc;
      if (rNorm > 0.56) {
        const pick = sectorIdx % outerDay.length;
        dc = outerDay[pick];
        gc = outerGlow[pick];
      } else if (rNorm > 0.23) {
        const pick = (sectorIdx + 1) % midDay.length;
        dc = midDay[pick];
        gc = midGlow[pick];
      } else {
        dc = hexToRgb('#e2d4b5');
        gc = hexToRgb('#ffe49e');
      }

      // Subtle bevel/shading near iron cames inside each pane
      const cameShadow = smoothstep(3.0, 12.0, distSpokePx);
      const radShadow = 0.88 + 0.12 * cameShadow;
      const dMul = radShadow * (0.86 + mottle * 0.26 + ripple);
      setPixel(buf, idx, dc[0] * dMul, dc[1] * dMul, dc[2] * dMul, 0.34 + (mottle - 0.5) * 0.09, 0.84 + 0.14 * cameShadow, 0.20, 0.0);

      const gMul = (0.78 + 0.22 * cameShadow) * (0.85 + mottle * 0.28);
      imgE.data[p] = clamp(Math.round(gc[0] * gMul), 0, 255);
      imgE.data[p + 1] = clamp(Math.round(gc[1] * gMul), 0, 255);
      imgE.data[p + 2] = clamp(Math.round(gc[2] * gMul), 0, 255);
      imgE.data[p + 3] = 255;
    }
  }

  ctxE.putImageData(imgE, 0, 0);
  const res = commitBuffers(buf, 2.8, THREE.ClampToEdgeWrapping, anisotropy, texRegistry);
  res.emissiveMap = makeTexture(emissive, { colorSpace: THREE.SRGBColorSpace, wrap: THREE.ClampToEdgeWrapping, anisotropy }, texRegistry);
  return res;
}

/**
 * Seamless leaded church window glass with warm night glow emissiveMap and black lead cames.
 */
function genWindowGlassMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const emissive = makeCanvas(size, size);
  const ctxE = emissive.getContext('2d');
  const imgE = ctxE.createImageData(size, size);
  const { w, h } = buf;
  const cols = 4;
  const rows = 6;
  const leadCol = hexToRgb('#252a31');
  const paneCols = [hexToRgb('#4f6477'), hexToRgb('#5f6d78'), hexToRgb('#6c6c68'), hexToRgb('#4a5c70')];
  const glowCols = [hexToRgb('#ffd082'), hexToRgb('#ffda9a'), hexToRgb('#ffbf6a'), hexToRgb('#ffe2ad')];

  for (let y = 0; y < h; y++) {
    const v = y / h;
    const fRow = v * rows;
    const rowIdx = Math.floor(fRow) % rows;
    const ly = fRow - Math.floor(fRow);

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const fCol = u * cols;
      const colIdx = Math.floor(fCol) % cols;
      const lx = fCol - Math.floor(fCol);
      const idx = y * w + x;
      const p = idx * 4;

      const edgePx = Math.min(Math.min(lx, 1 - lx) * (w / cols), Math.min(ly, 1 - ly) * (h / rows));
      if (edgePx < 2.3) {
        setPixel(buf, idx, leadCol[0], leadCol[1], leadCol[2], 0.78, 0.90, 0.48, 0.78);
        imgE.data[p] = 0;
        imgE.data[p + 1] = 0;
        imgE.data[p + 2] = 0;
        imgE.data[p + 3] = 255;
        continue;
      }

      const mottle = tileFbm(u, v, 14, 14, 2, 1009);
      const pick = Math.floor(hash2(colIdx, rowIdx, 1013) * paneCols.length) % paneCols.length;
      const dc = paneCols[pick];
      const gc = glowCols[pick];
      const edgeSoft = smoothstep(2.3, 8.0, edgePx);
      const mul = (0.85 + 0.15 * edgeSoft) * (0.86 + mottle * 0.24);
      setPixel(buf, idx, dc[0] * mul, dc[1] * mul, dc[2] * mul, 0.36 + (mottle - 0.5) * 0.08, 0.85 + 0.14 * edgeSoft, 0.20, 0.0);

      imgE.data[p] = clamp(Math.round(gc[0] * mul), 0, 255);
      imgE.data[p + 1] = clamp(Math.round(gc[1] * mul), 0, 255);
      imgE.data[p + 2] = clamp(Math.round(gc[2] * mul), 0, 255);
      imgE.data[p + 3] = 255;
    }
  }

  ctxE.putImageData(imgE, 0, 0);
  const res = commitBuffers(buf, 2.0, THREE.RepeatWrapping, anisotropy, texRegistry);
  res.emissiveMap = makeTexture(emissive, { colorSpace: THREE.SRGBColorSpace, wrap: THREE.RepeatWrapping, anisotropy }, texRegistry);
  return res;
}

function genBronzeBellMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const { w, h } = buf;
  const base = hexToRgb('#745e40');
  const patina = hexToRgb('#506d60');
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const lathe = Math.sin(v * Math.PI * 36) * 0.5 + 0.5;
      const pit = tileFbm(u, v, 24, 24, 3, 1103);
      const patMask = smoothstep(0.62, 0.88, tileFbm(u, v, 8, 8, 2, 1109)) * 0.32;
      const mul = 0.86 + pit * 0.22 + (lathe - 0.5) * 0.08;
      const r = lerp(base[0] * mul, patina[0], patMask);
      const g = lerp(base[1] * mul, patina[1], patMask);
      const b = lerp(base[2] * mul, patina[2], patMask);
      setPixel(buf, y * w + x, r, g, b, 0.5 + (lathe - 0.5) * 0.14 + (pit - 0.5) * 0.16, 0.90 + pit * 0.10, clamp(0.88 + patMask * 0.25 + (pit - 0.5) * 0.14, 0.72, 1.0), 1.0);
    }
  }
  return commitBuffers(buf, 1.8, THREE.RepeatWrapping, anisotropy, texRegistry);
}

function genWroughtIronMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const { w, h } = buf;
  const base = hexToRgb('#242930');
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const hammer = tileFbm(u, v, 16, 16, 3, 1201);
      const fine = tileFbm(u, v, 40, 40, 1, 1213);
      const mul = 0.86 + hammer * 0.26 + (fine - 0.5) * 0.10;
      setPixel(buf, y * w + x, base[0] * mul, base[1] * mul, base[2] * mul, 0.45 + hammer * 0.30, 0.90 + hammer * 0.10, clamp(0.86 + (hammer - 0.5) * 0.22, 0.72, 1.0), 1.0);
    }
  }
  return commitBuffers(buf, 2.0, THREE.RepeatWrapping, anisotropy, texRegistry);
}

/**
 * Dedicated 512x512 painted blue multi-sport court surface with crisp white basketball markings
 * matching references/pnoa_overhead.jpg bottom!
 */
function genSportCourtBlueMaps(size, anisotropy, texRegistry) {
  const albedo = makeCanvas(size, size);
  const ctx = albedo.getContext('2d');
  const hCanvas = makeCanvas(size, size);
  const hCtx = hCanvas.getContext('2d');
  const orm = makeCanvas(size, size);
  const oCtx = orm.getContext('2d');

  // Sunlit cerulean/cobalt painted acrylic base
  ctx.fillStyle = '#3671a8';
  ctx.fillRect(0, 0, size, size);

  // Add subtle acrylic wear & silica grip grain via ImageData
  const img = ctx.getImageData(0, 0, size, size);
  const hImg = hCtx.createImageData(size, size);
  const oImg = oCtx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const g1 = tileFbm(u, v, 40, 40, 2, 1301);
      const wear = tileFbm(u, v, 6, 6, 2, 1307);
      const idx = y * size + x;
      const p = idx * 4;
      const mul = 0.94 + (g1 - 0.5) * 0.10 + (wear - 0.5) * 0.09;
      img.data[p] = clamp(Math.round(54 * mul), 0, 255);
      img.data[p + 1] = clamp(Math.round(113 * mul), 0, 255);
      img.data[p + 2] = clamp(Math.round(168 * mul), 0, 255);
      img.data[p + 3] = 255;

      const hv = clamp(Math.round((0.5 + (g1 - 0.5) * 0.25) * 255), 0, 255);
      hImg.data[p] = hv; hImg.data[p + 1] = hv; hImg.data[p + 2] = hv; hImg.data[p + 3] = 255;

      oImg.data[p] = 245;
      oImg.data[p + 1] = clamp(Math.round((0.92 + (g1 - 0.5) * 0.12) * 255), 185, 255);
      oImg.data[p + 2] = 0;
      oImg.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  hCtx.putImageData(hImg, 0, 0);
  oCtx.putImageData(oImg, 0, 0);

  // Deeper cobalt painted keys (lanes)
  const left = 40;
  const right = size - 40;
  const top = 46;
  const bottom = size - 46;
  const midX = size * 0.5;
  const midY = size * 0.5;
  const keyW = 116;
  const keyH = 122;

  ctx.fillStyle = 'rgba(34, 79, 128, 0.58)';
  ctx.fillRect(midX - keyW * 0.5, top, keyW, keyH);
  ctx.fillRect(midX - keyW * 0.5, bottom - keyH, keyW, keyH);

  // Crisp slightly sun-softened white basketball lines
  ctx.strokeStyle = 'rgba(238, 236, 228, 0.94)';
  ctx.lineWidth = 4.5;
  ctx.lineCap = 'square';

  // Outer sidelines & baselines
  ctx.strokeRect(left, top, right - left, bottom - top);

  // Half-court line & center circles
  ctx.beginPath();
  ctx.moveTo(left, midY);
  ctx.lineTo(right, midY);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(midX, midY, 50, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(midX, midY, 18, 0, Math.PI * 2);
  ctx.stroke();

  // Top key, free-throw semicircle, and 3-point arc
  const drawHalfCourt = (isTop) => {
    const baseY = isTop ? top : bottom;
    const dir = isTop ? 1 : -1;
    const ftY = baseY + dir * keyH;
    const rimY = baseY + dir * 32;

    // Key box
    ctx.strokeRect(midX - keyW * 0.5, isTop ? top : bottom - keyH, keyW, keyH);

    // Free-throw outer solid semicircle
    ctx.beginPath();
    ctx.arc(midX, ftY, 44, isTop ? 0 : Math.PI, isTop ? Math.PI : Math.PI * 2, false);
    ctx.stroke();

    // Free-throw inner dashed semicircle
    ctx.save();
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.arc(midX, ftY, 44, isTop ? Math.PI : 0, isTop ? Math.PI * 2 : Math.PI, false);
    ctx.stroke();
    ctx.restore();

    // Lane tick marks
    ctx.lineWidth = 3.5;
    for (const off of [42, 66, 90]) {
      const ty = baseY + dir * off;
      ctx.beginPath();
      ctx.moveTo(midX - keyW * 0.5 - 7, ty);
      ctx.lineTo(midX - keyW * 0.5, ty);
      ctx.moveTo(midX + keyW * 0.5, ty);
      ctx.lineTo(midX + keyW * 0.5 + 7, ty);
      ctx.stroke();
    }
    ctx.lineWidth = 4.5;

    // 3-point arc clipped inside sidelines
    ctx.save();
    ctx.beginPath();
    ctx.rect(left + 16, Math.min(baseY, baseY + dir * 200), right - left - 32, 200);
    ctx.clip();
    ctx.beginPath();
    ctx.arc(midX, rimY, 152, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Straight corner 3-point sidelines
    ctx.beginPath();
    ctx.moveTo(left + 16, baseY);
    ctx.lineTo(left + 16, baseY + dir * 48);
    ctx.moveTo(right - 16, baseY);
    ctx.lineTo(right - 16, baseY + dir * 48);
    ctx.stroke();

    // Backboard & rim ring hint
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(midX - 18, baseY + dir * 22);
    ctx.lineTo(midX + 18, baseY + dir * 22);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(midX, rimY, 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 4.5;
  };

  drawHalfCourt(true);
  drawHalfCourt(false);

  const normalCanvas = buildNormalFromCanvas(hCanvas, 1.5, false);
  return {
    map: makeTexture(albedo, { colorSpace: THREE.SRGBColorSpace, wrap: THREE.ClampToEdgeWrapping, anisotropy, flipY: true }, texRegistry),
    normalMap: makeTexture(normalCanvas, { colorSpace: THREE.NoColorSpace, wrap: THREE.ClampToEdgeWrapping, anisotropy, flipY: true }, texRegistry),
    ormMap: makeTexture(orm, { colorSpace: THREE.NoColorSpace, wrap: THREE.ClampToEdgeWrapping, anisotropy, flipY: true, channel: 0 }, texRegistry),
  };
}

/**
 * Dry Mediterranean Cerro del Sol hillside earth matching wiki_02.jpg & pnoa_overhead.jpg.
 * Fine, calm olive-ochre earth & dry scrub grain with low relief (zero large pebble blobs).
 */
function genHillsideOchreMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const { w, h } = buf;
  const soilA = hexToRgb('#b39a6f');
  const soilB = hexToRgb('#a1885f');
  const grass = hexToRgb('#717952');
  const straw = hexToRgb('#bfa97c');

  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const macro = tileFbm(u, v, 8, 8, 3, 1409);
      const mid = tileFbm(u, v, 24, 24, 2, 1423);
      const fine = tileFbm(u, v, 64, 64, 2, 1427);
      const scrubMask = smoothstep(0.52, 0.84, tileFbm(u, v, 12, 12, 3, 1433));
      const strawMask = smoothstep(0.55, 0.85, mid) * (1 - scrubMask * 0.45) * 0.24;

      let r = lerp(soilA[0], soilB[0], macro);
      let g = lerp(soilA[1], soilB[1], macro);
      let b = lerp(soilA[2], soilB[2], macro);

      r = lerp(r, straw[0], strawMask);
      g = lerp(g, straw[1], strawMask);
      b = lerp(b, straw[2], strawMask);

      r = lerp(r, grass[0], scrubMask * 0.46);
      g = lerp(g, grass[1], scrubMask * 0.46);
      b = lerp(b, grass[2], scrubMask * 0.46);

      const grain = 0.94 + fine * 0.12;
      const hVal = 0.48 + (macro - 0.5) * 0.08 + (mid - 0.5) * 0.08 + (fine - 0.5) * 0.10;
      const ao = clamp(0.88 + macro * 0.08 - scrubMask * 0.04, 0.82, 1.0);
      setPixel(buf, y * w + x, r * grain, g * grain, b * grain, hVal, ao, clamp(0.95 + (fine - 0.5) * 0.06, 0.89, 1.0), 0.0);
    }
  }
  return commitBuffers(buf, 1.1, THREE.RepeatWrapping, anisotropy, texRegistry);
}

function genAsphaltRoadMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const { w, h } = buf;
  const baseA = hexToRgb('#5c6066');
  const baseB = hexToRgb('#6d7075');

  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const macro = tileFbm(u, v, 6, 6, 2, 1511);
      const agg = tileFbm(u, v, 64, 64, 2, 1523);
      const speckle = hash2(x, y, 1531);
      const mix = clamp(macro * 0.55 + agg * 0.45, 0, 1);
      const sp = 0.90 + speckle * 0.20;
      const r = lerp(baseA[0], baseB[0], mix) * sp;
      const g = lerp(baseA[1], baseB[1], mix) * sp;
      const b = lerp(baseA[2], baseB[2], mix) * sp;
      const hVal = 0.45 + agg * 0.30 + (speckle - 0.5) * 0.14;
      setPixel(buf, y * w + x, r, g, b, hVal, 0.88 + agg * 0.12, clamp(0.90 + (agg - 0.5) * 0.16, 0.78, 1.0), 0.0);
    }
  }
  return commitBuffers(buf, 2.2, THREE.RepeatWrapping, anisotropy, texRegistry);
}

function genFoliageMaps(size, { colA, colB, colC, verticalBias = false, seed = 1601 }, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const { w, h } = buf;
  const cA = hexToRgb(colA);
  const cB = hexToRgb(colB);
  const cC = hexToRgb(colC);

  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const px = verticalBias ? 28 : 18;
      const py = verticalBias ? 12 : 18;
      const cluster = tileFbm(u, v, px, py, 3, seed);
      const detail = tileFbm(u, v, px * 2, py * 2, 2, seed + 19);
      const mix = clamp(cluster * 0.7 + detail * 0.3, 0, 1);
      let r; let g; let b;
      if (mix < 0.5) {
        const t = mix * 2;
        r = lerp(cA[0], cB[0], t);
        g = lerp(cA[1], cB[1], t);
        b = lerp(cA[2], cB[2], t);
      } else {
        const t = (mix - 0.5) * 2;
        r = lerp(cB[0], cC[0], t);
        g = lerp(cB[1], cC[1], t);
        b = lerp(cB[2], cC[2], t);
      }
      // Avoid crushed black spots — keep AO gentle in [0.76, 1.0]
      setPixel(buf, y * w + x, r, g, b, 0.35 + mix * 0.55, 0.76 + mix * 0.24, clamp(0.95 + (detail - 0.5) * 0.10, 0.88, 1.0), 0.0);
    }
  }
  return commitBuffers(buf, 2.8, THREE.RepeatWrapping, anisotropy, texRegistry);
}

function genBarkPineMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const { w, h } = buf;
  const ridge = hexToRgb('#8b725e');
  const plate = hexToRgb('#9d8b79');
  const furrow = hexToRgb('#59473a');

  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const warp = tileFbm(u, v, 8, 6, 2, 1709) * 0.08;
      const fissure = tileFbm((u + warp) % 1, v, 20, 6, 3, 1721);
      const flake = tileFbm(u, v, 14, 14, 2, 1723);
      const mask = smoothstep(0.28, 0.72, fissure);

      let r = lerp(furrow[0], ridge[0], mask);
      let g = lerp(furrow[1], ridge[1], mask);
      let b = lerp(furrow[2], ridge[2], mask);
      const pMix = smoothstep(0.62, 0.88, flake) * mask * 0.48;
      r = lerp(r, plate[0], pMix);
      g = lerp(g, plate[1], pMix);
      b = lerp(b, plate[2], pMix);

      setPixel(buf, y * w + x, r, g, b, 0.22 + mask * 0.65 + (flake - 0.5) * 0.12, 0.74 + mask * 0.24, 0.96, 0.0);
    }
  }
  return commitBuffers(buf, 3.8, THREE.RepeatWrapping, anisotropy, texRegistry);
}

function genSierraPeaksMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const { w, h } = buf;
  const baseSlope = hexToRgb('#7b7d6a'); // Muted Andalusian olive-grey-ochre lower foothills
  const midRock = hexToRgb('#9c947d');   // Warm muted ochre-grey mountain rock (wiki_02.jpg)
  const highCrest = hexToRgb('#8a8e8a'); // Subtle atmospheric cool-grey ridge crest

  for (let y = 0; y < h; y++) {
    const vTop = 1.0 - y / h; // flipY=true => y=0 is peak top (v=1)
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const strata = tileFbm(u, y / h, 10, 6, 3, 1801);
      const ridge = tileFbm(u, y / h, 18, 12, 2, 1811);
      const t = clamp(vTop + (strata - 0.5) * 0.22, 0, 1);

      let r; let g; let b;
      if (t < 0.52) {
        const s = smoothstep(0.08, 0.52, t);
        r = lerp(baseSlope[0], midRock[0], s);
        g = lerp(baseSlope[1], midRock[1], s);
        b = lerp(baseSlope[2], midRock[2], s);
      } else {
        const s = smoothstep(0.52, 0.96, t);
        r = lerp(midRock[0], highCrest[0], s);
        g = lerp(midRock[1], highCrest[1], s);
        b = lerp(midRock[2], highCrest[2], s);
      }
      const mod = 0.90 + ridge * 0.18;
      setPixel(buf, y * w + x, r * mod, g * mod, b * mod, 0.35 + strata * 0.45 + ridge * 0.20, 0.92 + ridge * 0.08, 0.98, 0.0);
    }
  }
  return commitBuffers(buf, 2.0, THREE.ClampToEdgeWrapping, anisotropy, texRegistry);
}

function genStreetLampGlowMaps(size, anisotropy, texRegistry) {
  const buf = createBuffers(size, size);
  const { w, h } = buf;
  const centerCol = hexToRgb('#fff5d9');
  const edgeCol = hexToRgb('#f0d8a8');

  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const dist = Math.hypot(u - 0.5, v - 0.5) * 2;
      const frost = tileFbm(u, v, 14, 14, 2, 1901);
      const t = smoothstep(0.0, 1.0, dist);
      const r = lerp(centerCol[0], edgeCol[0], t) * (0.94 + frost * 0.10);
      const g = lerp(centerCol[1], edgeCol[1], t) * (0.94 + frost * 0.10);
      const b = lerp(centerCol[2], edgeCol[2], t) * (0.94 + frost * 0.10);
      setPixel(buf, y * w + x, r, g, b, 0.5 + (frost - 0.5) * 0.12, 0.98, 0.90 + frost * 0.10, 0.0);
    }
  }
  return commitBuffers(buf, 0.8, THREE.ClampToEdgeWrapping, anisotropy, texRegistry);
}

/* -------------------------------------------------------------------------- */
/* Material Builder Helper                                                    */
/* -------------------------------------------------------------------------- */

function makeStdMat(maps, props, wetCfg, matRegistry) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: maps.map,
    normalMap: maps.normalMap,
    aoMap: maps.ormMap,
    roughnessMap: maps.ormMap,
    metalnessMap: maps.ormMap,
    aoMapIntensity: props.aoMapIntensity ?? 0.65,
    normalScale: props.normalScale ?? new THREE.Vector2(1.0, 1.0),
    roughness: props.roughness ?? 0.85,
    metalness: props.metalness ?? 0.0,
    side: props.side ?? THREE.FrontSide,
    ...(props.emissive !== undefined ? { emissive: new THREE.Color(props.emissive) } : {}),
    ...(maps.emissiveMap ? { emissiveMap: maps.emissiveMap } : {}),
    ...(props.emissiveIntensity !== undefined ? { emissiveIntensity: props.emissiveIntensity } : {}),
  });

  if (props.envMapIntensity !== undefined) {
    mat.envMapIntensity = props.envMapIntensity;
  }

  mat.userData.dryColor = mat.color.clone();
  mat.userData.dryRoughness = mat.roughness;
  mat.userData.baseEnvMapIntensity = mat.envMapIntensity;
  mat.userData.wetCfg = wetCfg;

  matRegistry.add(mat);
  return mat;
}

/* -------------------------------------------------------------------------- */
/* Public Contract                                                            */
/* -------------------------------------------------------------------------- */

export function createMaterialLibrary(options = {}) {
  const maxHardwareAniso = options.renderer?.capabilities?.getMaxAnisotropy?.()
    ?? options.maxAnisotropy
    ?? 4;
  const anisotropy = Math.max(1, Math.min(4, maxHardwareAniso));

  const texRegistry = new Set();
  const matRegistry = new Set();

  // 1-2. Andalusian lime plaster (512 hero + 256 weathered)
  const whitewashMaps = genWhitewashMaps(512, {
    baseA: '#f2ede3',
    baseB: '#e6dfd2',
    warmDust: '#d3c5ad',
    rainStreaks: false,
    seed: 101,
  }, anisotropy, texRegistry);

  const whitewashWeatheredMaps = genWhitewashMaps(256, {
    baseA: '#eae2d3',
    baseB: '#d9ceb9',
    warmDust: '#beaf95',
    rainStreaks: true,
    seed: 131,
  }, anisotropy, texRegistry);

  // 3-8. Stone, 1947 Ermita cobble, Arab tiles, terraces, esplanade, sidewalk
  const sierraStoneMaps = genSierraStoneMaps(512, anisotropy, texRegistry);
  const ermitaCobbleMaps = genErmitaCobbleMaps(512, anisotropy, texRegistry);
  const andalusianTileMaps = genAndalusianTileMaps(512, anisotropy, texRegistry);
  const terraceBrickMaps = genTerraceBrickMaps(512, anisotropy, texRegistry);
  const concretePlazaMaps = genConcretePlazaMaps(512, anisotropy, texRegistry);
  const sidewalkTileMaps = genSidewalkTileMaps(512, anisotropy, texRegistry);

  // 9-12. Dedicated sanctuary hero surfaces (doors, Fajalauza plaque, stained glass)
  const doorWalnutMaps = genDoorWalnutMaps(512, anisotropy, texRegistry);
  const azulejoFatimaMaps = genAzulejoFatimaMaps(512, anisotropy, texRegistry);
  const roseGlassMaps = genRoseGlassMaps(512, anisotropy, texRegistry);
  const windowGlassMaps = genWindowGlassMaps(256, anisotropy, texRegistry);

  // 13-17. Metals, sports court, terrain, tarmac
  const bronzeBellMaps = genBronzeBellMaps(256, anisotropy, texRegistry);
  const wroughtIronMaps = genWroughtIronMaps(256, anisotropy, texRegistry);
  const sportCourtBlueMaps = genSportCourtBlueMaps(512, anisotropy, texRegistry);
  const hillsideOchreMaps = genHillsideOchreMaps(512, anisotropy, texRegistry);
  const asphaltRoadMaps = genAsphaltRoadMaps(256, anisotropy, texRegistry);

  // 18-21. Mediterranean foliage & pine bark (256)
  const pineFoliageMaps = genFoliageMaps(256, {
    colA: '#3e4e31',
    colB: '#4e5f3c',
    colC: '#617149',
    seed: 1601,
  }, anisotropy, texRegistry);

  const cypressFoliageMaps = genFoliageMaps(256, {
    colA: '#34422d',
    colB: '#435339',
    colC: '#546447',
    verticalBias: true,
    seed: 1621,
  }, anisotropy, texRegistry);

  const scrubFoliageMaps = genFoliageMaps(256, {
    colA: '#5b6142',
    colB: '#6d7350',
    colC: '#83845e',
    seed: 1649,
  }, anisotropy, texRegistry);

  const barkPineMaps = genBarkPineMaps(256, anisotropy, texRegistry);

  // 22-24. Lancha del Genil neighborhood stuccos (256, wiki_04.jpg)
  const villageCreamMaps = genWhitewashMaps(256, {
    baseA: '#ddc48f',
    baseB: '#cbb079',
    warmDust: '#b49862',
    rainStreaks: true,
    seed: 1663,
  }, anisotropy, texRegistry);

  const villageWhiteMaps = genWhitewashMaps(256, {
    baseA: '#efebe2',
    baseB: '#e1dbd0',
    warmDust: '#cac1b0',
    rainStreaks: false,
    seed: 1693,
  }, anisotropy, texRegistry);

  const villageTerracottaMaps = genWhitewashMaps(256, {
    baseA: '#ce7d4c',
    baseB: '#bc6c3d',
    warmDust: '#9e5832',
    rainStreaks: true,
    seed: 1699,
  }, anisotropy, texRegistry);

  // 25-26. Distant Sierra peaks & glowing streetlamp glass (256)
  const sierraPeaksMaps = genSierraPeaksMaps(256, anisotropy, texRegistry);
  const streetLampGlowMaps = genStreetLampGlowMaps(256, anisotropy, texRegistry);

  const mats = {
    whitewashLime: makeStdMat(whitewashMaps, {
      roughness: 0.85,
      metalness: 0.0,
      aoMapIntensity: 0.45,
      normalScale: new THREE.Vector2(0.28, 0.28),
    }, { darken: 0.12, wetRoughness: 0.56, envBoost: 0.10 }, matRegistry),

    whitewashWeathered: makeStdMat(whitewashWeatheredMaps, {
      roughness: 0.88,
      metalness: 0.0,
      aoMapIntensity: 0.55,
      normalScale: new THREE.Vector2(0.32, 0.32),
    }, { darken: 0.14, wetRoughness: 0.56, envBoost: 0.10 }, matRegistry),

    sierraStone: makeStdMat(sierraStoneMaps, {
      roughness: 0.88,
      metalness: 0.0,
      aoMapIntensity: 0.72,
      normalScale: new THREE.Vector2(1.0, 1.0),
    }, { darken: 0.30, wetRoughness: 0.30, envBoost: 0.25 }, matRegistry),

    ermitaCobble: makeStdMat(ermitaCobbleMaps, {
      roughness: 0.90,
      metalness: 0.0,
      aoMapIntensity: 0.78,
      normalScale: new THREE.Vector2(1.25, 1.25),
    }, { darken: 0.30, wetRoughness: 0.32, envBoost: 0.22 }, matRegistry),

    andalusianTile: makeStdMat(andalusianTileMaps, {
      roughness: 0.84,
      metalness: 0.0,
      aoMapIntensity: 0.76,
      normalScale: new THREE.Vector2(1.25, 1.25),
    }, { darken: 0.28, wetRoughness: 0.26, envBoost: 0.28 }, matRegistry),

    terraceBrick: makeStdMat(terraceBrickMaps, {
      roughness: 0.82,
      metalness: 0.0,
      aoMapIntensity: 0.68,
      normalScale: new THREE.Vector2(0.85, 0.85),
    }, { darken: 0.28, wetRoughness: 0.24, envBoost: 0.30 }, matRegistry),

    concretePlaza: makeStdMat(concretePlazaMaps, {
      roughness: 0.84,
      metalness: 0.0,
      aoMapIntensity: 0.60,
      normalScale: new THREE.Vector2(0.75, 0.75),
    }, { darken: 0.30, wetRoughness: 0.22, envBoost: 0.34 }, matRegistry),

    sidewalkTile: makeStdMat(sidewalkTileMaps, {
      roughness: 0.86,
      metalness: 0.0,
      aoMapIntensity: 0.68,
      normalScale: new THREE.Vector2(0.90, 0.90),
    }, { darken: 0.30, wetRoughness: 0.24, envBoost: 0.32 }, matRegistry),

    doorWalnut: makeStdMat(doorWalnutMaps, {
      roughness: 0.68,
      metalness: 1.0, // Driven by ORM B channel (0 on wood, 0.86-0.88 on bronze studs & knockers)
      aoMapIntensity: 0.78,
      normalScale: new THREE.Vector2(1.2, 1.2),
    }, { darken: 0.18, wetRoughness: 0.30, envBoost: 0.18 }, matRegistry),

    azulejoFatima: makeStdMat(azulejoFatimaMaps, {
      roughness: 0.92, // Multiplied by ORM G (0.24 glossy glaze, 0.88 matte grout)
      metalness: 0.0,
      aoMapIntensity: 0.45,
      normalScale: new THREE.Vector2(0.85, 0.85),
    }, { darken: 0.0, wetRoughness: 0.14, envBoost: 0.28 }, matRegistry),

    roseGlass: makeStdMat(roseGlassMaps, {
      roughness: 0.96, // Driven by ORM G (0.20 glass panes, 0.45 iron spokes)
      metalness: 1.0,  // Driven by ORM B (0.0 glass panes, 0.80 iron spokes)
      aoMapIntensity: 0.55,
      normalScale: new THREE.Vector2(1.0, 1.0),
      emissive: 0xffd28a,
      emissiveIntensity: 0.08,
      side: THREE.DoubleSide,
    }, { darken: 0.0, wetRoughness: 0.42, envBoost: 0.25 }, matRegistry),

    windowGlass: makeStdMat(windowGlassMaps, {
      roughness: 0.96, // Driven by ORM G (0.20 glass panes, 0.48 lead cames)
      metalness: 1.0,  // Driven by ORM B (0.0 glass panes, 0.78 lead cames)
      aoMapIntensity: 0.55,
      normalScale: new THREE.Vector2(0.80, 0.80),
      emissive: 0xffc872,
      emissiveIntensity: 0.04,
      side: THREE.DoubleSide,
    }, { darken: 0.0, wetRoughness: 0.42, envBoost: 0.25 }, matRegistry),

    bronzeBell: makeStdMat(bronzeBellMaps, {
      roughness: 0.36,
      metalness: 0.85,
      aoMapIntensity: 0.65,
      normalScale: new THREE.Vector2(0.75, 0.75),
    }, { darken: 0.06, wetRoughness: 0.20, envBoost: 0.25 }, matRegistry),

    wroughtIron: makeStdMat(wroughtIronMaps, {
      roughness: 0.44,
      metalness: 0.82,
      aoMapIntensity: 0.65,
      normalScale: new THREE.Vector2(0.70, 0.70),
    }, { darken: 0.06, wetRoughness: 0.22, envBoost: 0.22 }, matRegistry),

    sportCourtBlue: makeStdMat(sportCourtBlueMaps, {
      roughness: 0.76,
      metalness: 0.0,
      aoMapIntensity: 0.35,
      normalScale: new THREE.Vector2(0.55, 0.55),
    }, { darken: 0.24, wetRoughness: 0.18, envBoost: 0.36 }, matRegistry),

    hillsideOchre: makeStdMat(hillsideOchreMaps, {
      roughness: 0.94,
      metalness: 0.0,
      aoMapIntensity: 0.65,
      normalScale: new THREE.Vector2(0.32, 0.32),
    }, { darken: 0.28, wetRoughness: 0.56, envBoost: 0.08 }, matRegistry),

    asphaltRoad: makeStdMat(asphaltRoadMaps, {
      roughness: 0.88,
      metalness: 0.0,
      aoMapIntensity: 0.55,
      normalScale: new THREE.Vector2(0.80, 0.80),
    }, { darken: 0.42, wetRoughness: 0.16, envBoost: 0.42 }, matRegistry),

    pineFoliage: makeStdMat(pineFoliageMaps, {
      roughness: 0.90,
      metalness: 0.0,
      aoMapIntensity: 0.60,
      normalScale: new THREE.Vector2(0.95, 0.95),
    }, { darken: 0.16, wetRoughness: 0.54, envBoost: 0.10 }, matRegistry),

    cypressFoliage: makeStdMat(cypressFoliageMaps, {
      roughness: 0.90,
      metalness: 0.0,
      aoMapIntensity: 0.62,
      normalScale: new THREE.Vector2(0.95, 0.95),
    }, { darken: 0.16, wetRoughness: 0.54, envBoost: 0.10 }, matRegistry),

    scrubFoliage: makeStdMat(scrubFoliageMaps, {
      roughness: 0.92,
      metalness: 0.0,
      aoMapIntensity: 0.60,
      normalScale: new THREE.Vector2(0.90, 0.90),
    }, { darken: 0.18, wetRoughness: 0.56, envBoost: 0.08 }, matRegistry),

    barkPine: makeStdMat(barkPineMaps, {
      roughness: 0.93,
      metalness: 0.0,
      aoMapIntensity: 0.72,
      normalScale: new THREE.Vector2(1.15, 1.15),
    }, { darken: 0.28, wetRoughness: 0.56, envBoost: 0.06 }, matRegistry),

    villageStuccoCream: makeStdMat(villageCreamMaps, {
      roughness: 0.86,
      metalness: 0.0,
      aoMapIntensity: 0.48,
      normalScale: new THREE.Vector2(0.60, 0.60),
    }, { darken: 0.14, wetRoughness: 0.56, envBoost: 0.10 }, matRegistry),

    villageStuccoWhite: makeStdMat(villageWhiteMaps, {
      roughness: 0.85,
      metalness: 0.0,
      aoMapIntensity: 0.45,
      normalScale: new THREE.Vector2(0.55, 0.55),
    }, { darken: 0.12, wetRoughness: 0.56, envBoost: 0.10 }, matRegistry),

    villageStuccoTerracotta: makeStdMat(villageTerracottaMaps, {
      roughness: 0.87,
      metalness: 0.0,
      aoMapIntensity: 0.50,
      normalScale: new THREE.Vector2(0.60, 0.60),
    }, { darken: 0.16, wetRoughness: 0.54, envBoost: 0.10 }, matRegistry),

    sierraPeaks: makeStdMat(sierraPeaksMaps, {
      roughness: 0.95,
      metalness: 0.0,
      aoMapIntensity: 0.40,
      normalScale: new THREE.Vector2(0.65, 0.65),
    }, { darken: 0.08, wetRoughness: 0.84, envBoost: 0.04 }, matRegistry),

    streetLampGlow: makeStdMat(streetLampGlowMaps, {
      roughness: 0.30,
      metalness: 0.0,
      aoMapIntensity: 0.15,
      normalScale: new THREE.Vector2(0.35, 0.35),
      emissive: 0xffbe66,
      emissiveIntensity: 0.22,
    }, { darken: 0.0, wetRoughness: 0.16, envBoost: 0.12 }, matRegistry),
  };

  mats.dispose = function dispose() {
    for (const tex of texRegistry) {
      tex.dispose();
    }
    for (const mat of matRegistry) {
      mat.dispose();
    }
    texRegistry.clear();
    matRegistry.clear();
  };

  return mats;
}

/**
 * Smoothly darkens & increases specular sheen on exterior masonry, concrete, tiles, asphalt, etc.
 * during Sierra rain (wetness01 in [0..1]). Idempotent.
 */
export function setWetness(mats, wetness01) {
  const w = clamp(Number.isFinite(wetness01) ? wetness01 : 0, 0, 1);
  for (const key of Object.keys(mats)) {
    const mat = mats[key];
    if (!mat || !mat.isMeshStandardMaterial) continue;
    const cfg = mat.userData?.wetCfg;
    const dryColor = mat.userData?.dryColor;
    const dryRough = mat.userData?.dryRoughness;
    if (!cfg || !dryColor || dryRough === undefined) continue;

    const shade = 1.0 - cfg.darken * w;
    mat.color.setRGB(dryColor.r * shade, dryColor.g * shade, dryColor.b * shade);
    mat.roughness = lerp(dryRough, cfg.wetRoughness, w);
    mat.envMapIntensity = (mat.userData.baseEnvMapIntensity ?? 1.0) + (cfg.envBoost ?? 0) * w;
  }
}

/**
 * Smoothly illuminates roseGlass, windowGlass, and streetLampGlow at night (glow01 in [0..1]).
 * Preserves dark iron radial spokes via pure-black emissiveMap silhouettes.
 */
export function setNightGlassGlow(mats, glow01) {
  const g = clamp(Number.isFinite(glow01) ? glow01 : 0, 0, 1);

  if (mats.roseGlass) {
    mats.roseGlass.emissiveIntensity = lerp(0.08, 2.05, g);
  }
  if (mats.windowGlass) {
    mats.windowGlass.emissiveIntensity = lerp(0.04, 1.65, g);
  }
  if (mats.streetLampGlow) {
    mats.streetLampGlow.emissiveIntensity = lerp(0.22, 2.40, g);
    const bright = lerp(0.95, 1.15, g);
    const dry = mats.streetLampGlow.userData?.dryColor;
    if (dry) {
      mats.streetLampGlow.color.setRGB(
        Math.min(1, dry.r * bright),
        Math.min(1, dry.g * lerp(0.94, 1.06, g)),
        Math.min(1, dry.b * lerp(0.92, 0.90, g))
      );
    }
  }
}
