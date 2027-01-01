import * as THREE from 'three';

// Sanctuary of Our Lady of Fátima, Lancha del Genil (Granada)
// Lat: 37.1635° N | Front curved portico faces South (+Z, azimuth 180°)
const GRANADA_LAT_RAD = THREE.MathUtils.degToRad(37.1635);
const SOLAR_DECL_RAD = THREE.MathUtils.degToRad(2.0);
const SOLAR_NOON_HOURS = 12.8;
const FACADE_AZIMUTH_RAD = THREE.MathUtils.degToRad(180.0);

const DEFAULT_HOURS = 16.4;
const RAIN_MAX_COUNT = 2800;
const RAIN_BALANCED_COUNT = 1200;

const WEATHER_PRESETS = {
  clear: {
    fogColorDay: 0xb9d6ee,
    fogColorTwilight: 0x5d678c,
    fogColorNight: 0x0b1326,
    fogDensityDay: 0.0018,
    fogDensityNight: 0.0020,
    sunAttenuation: 1.0,
    hemiBoost: 1.0,
    cloudCoverage: 0.22,
    haze: 0.14,
    rainOpacity: 0.0,
    wetness: 0.0,
  },
  calima: {
    fogColorDay: 0xdfc196,
    fogColorTwilight: 0xc28a59,
    fogColorNight: 0x261e19,
    fogDensityDay: 0.0055,
    fogDensityNight: 0.0052,
    sunAttenuation: 0.72,
    hemiBoost: 1.04,
    cloudCoverage: 0.34,
    haze: 0.78,
    rainOpacity: 0.0,
    wetness: 0.0,
  },
  rain: {
    fogColorDay: 0x7b8da3,
    fogColorTwilight: 0x46556e,
    fogColorNight: 0x101829,
    fogDensityDay: 0.0095,
    fogDensityNight: 0.0112,
    sunAttenuation: 0.30,
    hemiBoost: 1.12,
    cloudCoverage: 0.92,
    haze: 0.66,
    rainOpacity: 0.56,
    wetness: 0.88,
  },
};

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uMoonDir;
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunColor;
  uniform vec3 uCloudColor;
  uniform vec3 uCloudShadowColor;
  uniform float uCloudCoverage;
  uniform float uNightFactor;
  uniform float uHaze;
  uniform float uTime;

  varying vec3 vWorldDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float hash31(vec3 p) {
    p = fract(p * vec3(443.897, 441.423, 437.195));
    p += dot(p, p.yzx + 19.19);
    return fract((p.x + p.y) * p.z);
  }

  float noise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbmClouds(vec2 p) {
    float v = 0.0;
    float amp = 0.55;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      v += amp * noise2D(p);
      p = rot * p * 2.08 + vec2(11.3, 5.9);
      amp *= 0.48;
    }
    return v;
  }

  float starLayer(vec3 dir, float scale, float threshold, float time) {
    vec3 cell = floor(dir * scale);
    float r = hash31(cell);
    if (r < threshold) return 0.0;
    vec3 local = fract(dir * scale) - 0.5;
    float dist = length(local);
    float radius = mix(0.07, 0.21, fract(r * 19.7));
    float core = smoothstep(radius, 0.0, dist);
    float twinkle = 0.76 + 0.24 * sin(time * (1.2 + 2.4 * fract(r * 29.3)) + r * 62.83);
    return core * twinkle;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float y = dir.y;
    float up = max(y, 0.0);

    // Crystal-clear Granada Rayleigh sky gradient
    float horizonCurve = pow(1.0 - clamp(up, 0.0, 1.0), 2.45);
    vec3 sky = mix(uZenithColor, uHorizonColor, horizonCurve);

    // Mie forward-scattering + warm Sierra Nevada golden-hour solar aureole
    float sunDot = max(dot(dir, uSunDir), 0.0);
    float sunVisibility = smoothstep(-0.08, 0.14, uSunDir.y);
    float mieWide = pow(sunDot, 4.5) * (0.30 + 0.24 * (1.0 - uHaze)) * sunVisibility;
    float mieTight = pow(sunDot, 46.0) * 0.58 * (1.0 - 0.62 * uHaze) * sunVisibility;
    float sunDisk = smoothstep(0.99925, 0.99978, sunDot) * 2.4 * (1.0 - 0.85 * uHaze) * sunVisibility;
    sky += uSunColor * (mieWide + mieTight + sunDisk);

    // Subtle below-horizon wrap
    if (y < 0.0) {
      vec3 groundTint = mix(uHorizonColor * 0.65, vec3(0.03, 0.05, 0.10), uNightFactor);
      sky = mix(uHorizonColor, groundTint, smoothstep(0.0, -0.22, y));
    }

    // Drifting high Mediterranean cirrus & mountain clouds
    float cloudMask = 0.0;
    if (y > 0.006) {
      vec2 cloudUV = dir.xz / (y + 0.24);
      vec2 drift = vec2(0.012, 0.005) * uTime;
      float n = fbmClouds(cloudUV * 0.38 + drift);
      float nDetail = noise2D(cloudUV * 1.18 - drift * 1.35);
      float density = n * 0.76 + nDetail * 0.24;
      float threshold = mix(0.72, 0.26, uCloudCoverage);
      cloudMask = smoothstep(threshold, threshold + 0.26, density);
      cloudMask *= smoothstep(0.006, 0.20, y);

      float sunLit = 0.48 + 0.52 * pow(sunDot, 2.0) * sunVisibility;
      vec3 cloudCol = mix(uCloudShadowColor, uCloudColor, sunLit);
      sky = mix(sky, cloudCol, cloudMask * mix(0.84, 0.50, uNightFactor));
    }

    // Brilliant Andalusian high-altitude starfield & moon
    if (uNightFactor > 0.01 && y > 0.01) {
      float starFade = uNightFactor * smoothstep(0.02, 0.24, y) * (1.0 - cloudMask * 0.94) * (1.0 - uHaze * 0.85);
      float s1 = starLayer(dir, 170.0, 0.984, uTime);
      float s2 = starLayer(dir, 290.0, 0.990, uTime * 1.2) * 0.75;
      float s3 = starLayer(dir, 110.0, 0.994, uTime * 0.8) * 1.15;
      vec3 starCol = vec3(0.90, 0.94, 1.0) * (s1 + s2 + s3) * starFade;
      sky += starCol;

      float moonDot = max(dot(dir, uMoonDir), 0.0);
      float moonUp = smoothstep(-0.05, 0.16, uMoonDir.y);
      float moonHalo = pow(moonDot, 16.0) * 0.22 * uNightFactor * moonUp * (1.0 - cloudMask * 0.65);
      float moonDisk = smoothstep(0.99930, 0.99968, moonDot) * 1.55 * uNightFactor * moonUp * (1.0 - cloudMask * 0.88);
      sky += vec3(0.78, 0.87, 1.0) * (moonHalo + moonDisk);
    }

    // Valley haze / Calima / Storm horizon blend
    float horizonMist = pow(1.0 - clamp(abs(y), 0.0, 1.0), mix(4.6, 1.25, uHaze));
    sky = mix(sky, uHorizonColor, horizonMist * (0.22 + 0.74 * uHaze));

    gl_FragColor = vec4(sky, 1.0);
  }
`;

const RAIN_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aVelocity;
  attribute float aSeed;

  uniform float uTime;
  uniform float uPixelRatio;

  varying float vAlpha;

  void main() {
    // Covers 1947 Ermita Ruins (-42.5), Sanctuary (0), and Bell Tower (+31.8)
    vec3 boxSize = vec3(94.0, 30.0, 64.0);
    vec3 boxMin = vec3(-52.0, 0.0, -30.0);

    vec3 pos = position + aVelocity * uTime;
    pos = boxMin + mod(pos - boxMin, boxSize);

    // Sierra mountain storm gust modulation
    pos.x += sin(uTime * 1.9 + aSeed * 6.2831) * 0.24;

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    float dist = max(-mvPosition.z, 1.0);

    float heightFade = smoothstep(0.0, 1.2, pos.y) * smoothstep(30.0, 26.0, pos.y);
    float distFade = smoothstep(82.0, 14.0, dist);
    vAlpha = heightFade * distFade;

    gl_PointSize = clamp((30.0 * uPixelRatio) / dist, 1.6, 7.2);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const RAIN_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;

  varying float vAlpha;

  void main() {
    // Slanted Sierra storm streak
    vec2 p = gl_PointCoord - 0.5;
    float slantX = p.x + p.y * 0.22;
    float streak = smoothstep(0.16, 0.0, abs(slantX)) * smoothstep(0.5, 0.08, abs(p.y));
    float alpha = streak * vAlpha * uOpacity;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

function smoothstep(edge0, edge1, x) {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Computes Granada (37.1635° N) solar vector in scene coordinates
 * where +Z faces South (180°), +X is East (90°), -X is West (270°), and +Y is zenith.
 */
function computeGranadaSolarPosition(hours) {
  const hourAngle = THREE.MathUtils.degToRad((hours - SOLAR_NOON_HOURS) * 15);
  const sinLat = Math.sin(GRANADA_LAT_RAD);
  const cosLat = Math.cos(GRANADA_LAT_RAD);
  const sinDec = Math.sin(SOLAR_DECL_RAD);
  const cosDec = Math.cos(SOLAR_DECL_RAD);

  const sinEl = THREE.MathUtils.clamp(
    sinLat * sinDec + cosLat * cosDec * Math.cos(hourAngle),
    -1,
    1
  );
  const elevationRad = Math.asin(sinEl);
  const cosEl = Math.max(Math.cos(elevationRad), 1e-4);

  const cosAz = THREE.MathUtils.clamp(
    (sinDec - sinLat * sinEl) / (cosLat * cosEl),
    -1,
    1
  );
  let azimuthRad = Math.acos(cosAz);
  if (Math.sin(hourAngle) > 0) {
    azimuthRad = Math.PI * 2 - azimuthRad;
  }

  const relAz = azimuthRad - FACADE_AZIMUTH_RAD;
  const dir = new THREE.Vector3(
    -Math.sin(relAz) * Math.cos(elevationRad),
    Math.sin(elevationRad),
    Math.cos(relAz) * Math.cos(elevationRad)
  ).normalize();

  return {
    direction: dir,
    elevationDeg: THREE.MathUtils.radToDeg(elevationRad),
    azimuthDeg: THREE.MathUtils.radToDeg(azimuthRad),
  };
}

function createSeededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createLightingAndWeather(scene, renderer) {
  if (!scene) {
    throw new Error('createLightingAndWeather requires a valid THREE.Scene.');
  }

  const state = {
    hours: DEFAULT_HOURS,
    weather: 'clear',
    quality: 'balanced',
    nightFactor: 0,
    sunElevation: 0,
    wetness: 0,
  };

  // Scratch objects to avoid per-call allocations
  const _c1 = new THREE.Color();
  const _c2 = new THREE.Color();
  const _c3 = new THREE.Color();
  const _zenith = new THREE.Color();
  const _horizon = new THREE.Color();
  const _sunCol = new THREE.Color();
  const _cloudCol = new THREE.Color();
  const _cloudShadow = new THREE.Color();
  const _fogCol = new THREE.Color();
  const _sunDir = new THREE.Vector3();
  const _moonDir = new THREE.Vector3();
  const _sanctuaryFocus = new THREE.Vector3(-4, 4, 0);

  // 1. Custom Lightweight GLSL Atmospheric Sky Dome
  const skyGeo = new THREE.SphereGeometry(380, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
      uZenithColor: { value: new THREE.Color(0x1b5ec2) },
      uHorizonColor: { value: new THREE.Color(0x9bc7ed) },
      uSunColor: { value: new THREE.Color(0xffd08f) },
      uCloudColor: { value: new THREE.Color(0xfff7ec) },
      uCloudShadowColor: { value: new THREE.Color(0x889bb8) },
      uCloudCoverage: { value: 0.22 },
      uNightFactor: { value: 0.0 },
      uHaze: { value: 0.14 },
      uTime: { value: 0.0 },
    },
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.name = 'GranadaSkyDome';
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -10;
  scene.add(skyDome);

  // 2. Scene Fog (Exp2 blending Sierra Nevada peaks & Genil valley)
  const fog = new THREE.FogExp2(0xb9d6ee, 0.0018);
  scene.fog = fog;

  // 3. Primary Daylight, Moonlight & Ambient Rig
  // Frustum ±46m around (-4, 4, 0) covers 1947 Ermita (-42.5), Sanctuary (0), and Bell Tower (+31.8)
  const sunLight = new THREE.DirectionalLight(0xffe7c4, 2.5);
  sunLight.castShadow = true;
  sunLight.target.position.copy(_sanctuaryFocus);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 185;
  sunLight.shadow.camera.left = -46;
  sunLight.shadow.camera.right = 46;
  sunLight.shadow.camera.top = 46;
  sunLight.shadow.camera.bottom = -46;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.035;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Generous cool silver-blue moonlight fill (non-shadow-casting)
  const moonLight = new THREE.DirectionalLight(0x84a8ed, 0.0);
  moonLight.castShadow = false;
  moonLight.target.position.copy(_sanctuaryFocus);
  scene.add(moonLight);
  scene.add(moonLight.target);

  const hemiLight = new THREE.HemisphereLight(0x8ec2f2, 0x6b6254, 0.82);
  hemiLight.position.set(0, 55, 0);
  scene.add(hemiLight);

  const ambientLight = new THREE.AmbientLight(0xd2dfef, 0.18);
  scene.add(ambientLight);

  // 4. Silky Monumental Night Architectural Uplights
  // Ultra-soft penumbra = 0.94, wide angle = Math.PI * 0.36, soft decay = 1.2, castShadow = false
  const nightLightSpecs = [
    {
      name: 'PorticoAzulejoUplight',
      color: 0xffbe74,
      baseIntensity: 78,
      position: [3.2, 0.75, 27.5],
      target: [2.0, 4.5, 16.5],
      angle: Math.PI * 0.36,
      penumbra: 0.94,
      distance: 44,
      decay: 1.2,
    },
    {
      name: 'PresbyteryRoseUplight',
      color: 0xffc47d,
      baseIntensity: 88,
      position: [-14.5, 1.2, 4.5],
      target: [-2.5, 10.5, -7.5],
      angle: Math.PI * 0.36,
      penumbra: 0.94,
      distance: 46,
      decay: 1.2,
    },
    {
      name: 'BellTowerBelfryUplight',
      color: 0xffd69e,
      baseIntensity: 96,
      position: [26.0, 0.85, 12.5],
      target: [31.8, 15.0, 0.2],
      angle: Math.PI * 0.36,
      penumbra: 0.94,
      distance: 48,
      decay: 1.2,
    },
    {
      name: 'BellTowerUpperRoofWash',
      color: 0xffd69e,
      baseIntensity: 78,
      position: [37.5, 5.5, 12.0],
      target: [31.8, 20.5, 0.2],
      angle: Math.PI * 0.36,
      penumbra: 0.94,
      distance: 46,
      decay: 1.2,
    },
    {
      name: 'ErmitaRuinsHeritageWash',
      color: 0xffbe74,
      baseIntensity: 36,
      position: [-36.5, 0.65, 8.5],
      target: [-42.5, 2.2, -1.5],
      angle: Math.PI * 0.36,
      penumbra: 0.94,
      distance: 34,
      decay: 1.2,
    },
  ];

  const nightLights = nightLightSpecs.map((spec) => {
    const spot = new THREE.SpotLight(
      spec.color,
      0,
      spec.distance,
      spec.angle,
      spec.penumbra,
      spec.decay
    );
    spot.name = spec.name;
    spot.castShadow = false;
    spot.position.set(spec.position[0], spec.position[1], spec.position[2]);
    spot.target.position.set(spec.target[0], spec.target[1], spec.target[2]);
    scene.add(spot);
    scene.add(spot.target);
    return { spot, baseIntensity: spec.baseIntensity };
  });

  // 5. Tormenta de Sierra Slanted Rain Particle System (deterministic shader-driven THREE.Points)
  const rng = createSeededRng(371635);
  const rainPositions = new Float32Array(RAIN_MAX_COUNT * 3);
  const rainVelocities = new Float32Array(RAIN_MAX_COUNT * 3);
  const rainSeeds = new Float32Array(RAIN_MAX_COUNT);

  for (let i = 0; i < RAIN_MAX_COUNT; i++) {
    const i3 = i * 3;
    rainPositions[i3] = -52 + rng() * 94;
    rainPositions[i3 + 1] = rng() * 30;
    rainPositions[i3 + 2] = -30 + rng() * 64;

    rainVelocities[i3] = -2.2 - rng() * 1.0;
    rainVelocities[i3 + 1] = -(11.5 + rng() * 3.5);
    rainVelocities[i3 + 2] = 1.1 + rng() * 0.7;
    rainSeeds[i] = rng();
  }

  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  rainGeo.setAttribute('aVelocity', new THREE.BufferAttribute(rainVelocities, 3));
  rainGeo.setAttribute('aSeed', new THREE.BufferAttribute(rainSeeds, 1));
  rainGeo.setDrawRange(0, RAIN_BALANCED_COUNT);

  const rainMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0.0 },
      uPixelRatio: { value: 1.0 },
      uColor: { value: new THREE.Color(0xc5d8eb) },
      uOpacity: { value: 0.0 },
    },
    vertexShader: RAIN_VERTEX_SHADER,
    fragmentShader: RAIN_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });

  const rainPoints = new THREE.Points(rainGeo, rainMat);
  rainPoints.name = 'TormentaSierraRain';
  rainPoints.frustumCulled = false;
  rainPoints.visible = false;
  scene.add(rainPoints);

  function applyAtmosphere() {
    const preset = WEATHER_PRESETS[state.weather] || WEATHER_PRESETS.clear;
    const { direction, elevationDeg } = computeGranadaSolarPosition(state.hours);

    state.sunElevation = elevationDeg;

    const nightFactor = 1.0 - smoothstep(-6.0, 7.0, elevationDeg);
    state.nightFactor = nightFactor;

    const daylight = 1.0 - nightFactor;
    const twilightPeak = Math.sin(Math.PI * smoothstep(-6.0, 12.0, elevationDeg));
    const highSun = smoothstep(10.0, 46.0, elevationDeg);

    // Position sun and opposite/elevated Andalusian moon
    _sunDir.copy(direction);
    sunLight.position.copy(_sanctuaryFocus).addScaledVector(_sunDir, 84);

    _moonDir
      .set(-direction.x * 0.8, Math.max(0.36, -direction.y * 0.65 + 0.48), -direction.z * 0.8)
      .normalize();
    moonLight.position.copy(_sanctuaryFocus).addScaledVector(_moonDir, 70);

    // Crystal-clear Granada blue sky & warm Sierra Nevada golden-hour glow
    const isMorning = state.hours < SOLAR_NOON_HOURS;
    const warmZenith = isMorning ? 0x2f60a8 : 0x26549a;
    const warmHorizon = isMorning ? 0xebb58e : 0xe9a368;
    const warmSun = isMorning ? 0xffc68f : 0xffaf5e;

    _c1.setHex(warmZenith).lerp(_c2.setHex(0x1b5ec2), highSun);
    _c3.setHex(0x070e20); // Crisp Andalusian starfield zenith
    _zenith.copy(_c1).lerp(_c3, nightFactor);

    _c1.setHex(warmHorizon).lerp(_c2.setHex(0x9bc7ed), highSun);
    _c3.setHex(0x142240);
    _horizon.copy(_c1).lerp(_c3, nightFactor);
    _horizon.lerp(_c2.setHex(0x635f8a), twilightPeak * 0.34);

    _c1.setHex(warmSun).lerp(_c2.setHex(0xfff6e8), highSun);
    _sunCol.copy(_c1).lerp(_c2.setHex(0xff8447), twilightPeak * 0.28);

    // High Mediterranean clouds
    _c1.setHex(0xfff2e0).lerp(_c2.setHex(0xfafcff), highSun);
    _cloudCol.copy(_c1).lerp(_c2.setHex(0x1b2742), nightFactor);
    _cloudShadow.setHex(0x7c90ad).lerp(_c2.setHex(0x0d1526), nightFactor);

    if (state.weather === 'calima') {
      _zenith.lerp(_c2.setHex(0x9b9282).lerp(_c3.setHex(0x211b18), nightFactor), 0.48);
      _horizon.lerp(_c2.setHex(0xdfc196).lerp(_c3.setHex(0x261e19), nightFactor), 0.78);
      _sunCol.lerp(_c2.setHex(0xffb569), 0.45);
      _cloudCol.lerp(_horizon, 0.55);
      _cloudShadow.lerp(_c2.setHex(0xa88b68).lerp(_c3.setHex(0x1b1613), nightFactor), 0.65);
    } else if (state.weather === 'rain') {
      _zenith.lerp(_c2.setHex(0x4c5e75).lerp(_c3.setHex(0x101829), nightFactor), 0.85);
      _horizon.lerp(_c2.setHex(0x7b8da3).lerp(_c3.setHex(0x101829), nightFactor), 0.88);
      _cloudCol.lerp(_c2.setHex(0x6e8096).lerp(_c3.setHex(0x141d30), nightFactor), 0.80);
      _cloudShadow.lerp(_c2.setHex(0x3e4d61).lerp(_c3.setHex(0x090f1c), nightFactor), 0.80);
    }

    // Update sky shader uniforms
    skyMat.uniforms.uSunDir.value.copy(_sunDir);
    skyMat.uniforms.uMoonDir.value.copy(_moonDir);
    skyMat.uniforms.uZenithColor.value.copy(_zenith);
    skyMat.uniforms.uHorizonColor.value.copy(_horizon);
    skyMat.uniforms.uSunColor.value.copy(_sunCol);
    skyMat.uniforms.uCloudColor.value.copy(_cloudCol);
    skyMat.uniforms.uCloudShadowColor.value.copy(_cloudShadow);
    skyMat.uniforms.uCloudCoverage.value = preset.cloudCoverage;
    skyMat.uniforms.uNightFactor.value = nightFactor;
    skyMat.uniforms.uHaze.value = preset.haze;

    // Update FogExp2
    _c1.setHex(preset.fogColorDay);
    _c2.setHex(preset.fogColorTwilight);
    _c3.setHex(preset.fogColorNight);
    _fogCol.copy(_c1).lerp(_c2, twilightPeak * 0.65).lerp(_c3, nightFactor);
    if (state.weather === 'clear') {
      _fogCol.lerp(_horizon, 0.82);
    }
    fog.color.copy(_fogCol);
    fog.density = THREE.MathUtils.lerp(preset.fogDensityDay, preset.fogDensityNight, nightFactor);

    // Directional Sun Light
    const rawSunIntensity = (0.38 + 2.52 * smoothstep(-2.0, 28.0, elevationDeg)) * daylight;
    sunLight.intensity = rawSunIntensity * preset.sunAttenuation;
    sunLight.color.copy(_sunCol);
    sunLight.castShadow = sunLight.intensity > 0.04;

    // Generous Night Illumination: moonlight ~ 0.36, hemiLight ~ 0.38, ambientLight ~ 0.22
    const stormDamp = state.weather === 'rain' ? 0.72 : 1.0;
    moonLight.intensity = (0.36 * nightFactor + 0.08 * twilightPeak) * stormDamp;

    const hemiDaySky = state.weather === 'rain' ? 0x6f839c : state.weather === 'calima' ? 0xc2b9a5 : 0x8ec2f2;
    const hemiDayGround = state.weather === 'rain' ? 0x454c52 : state.weather === 'calima' ? 0x73634c : 0x6b6254;
    _c1.setHex(hemiDaySky).lerp(_c2.setHex(0x3a5791), nightFactor);
    _c3.setHex(hemiDayGround).lerp(_c2.setHex(0x222b40), nightFactor);
    hemiLight.color.copy(_c1);
    hemiLight.groundColor.copy(_c3);
    hemiLight.intensity = THREE.MathUtils.lerp(0.84, 0.38, nightFactor) * preset.hemiBoost;

    ambientLight.color.setHex(0xd4e0ef).lerp(_c2.setHex(0x415987), nightFactor);
    ambientLight.intensity = THREE.MathUtils.lerp(0.18, 0.22, nightFactor) * preset.hemiBoost;

    // Monumental Night Uplights
    const nightBoost = state.weather === 'calima' ? 1.12 : 1.0;
    for (let i = 0; i < nightLights.length; i++) {
      const item = nightLights[i];
      item.spot.intensity = item.baseIntensity * nightFactor * nightBoost;
      item.spot.visible = item.spot.intensity > 0.05;
    }

    // Slanted Rain Particle System
    state.wetness = preset.wetness;
    rainMat.uniforms.uOpacity.value = preset.rainOpacity * (1.0 - 0.22 * nightFactor);
    rainMat.uniforms.uColor.value.setHex(0xc5d8eb).lerp(_c2.setHex(0x7e96b8), nightFactor * 0.68);
    rainPoints.visible = preset.rainOpacity > 0.01;
  }

  function setTimeOfDay(hours) {
    const parsed = Number.isFinite(hours) ? hours : DEFAULT_HOURS;
    state.hours = parsed >= 0 && parsed < 24 ? parsed : ((parsed % 24) + 24) % 24;
    applyAtmosphere();
    return {
      nightFactor: state.nightFactor,
      sunElevation: state.sunElevation,
    };
  }

  function setWeather(mode) {
    state.weather = Object.prototype.hasOwnProperty.call(WEATHER_PRESETS, mode)
      ? mode
      : 'clear';
    applyAtmosphere();
  }

  function setQuality(profile) {
    const nextQuality = profile === 'ultra' ? 'ultra' : 'balanced';
    state.quality = nextQuality;

    const isUltra = nextQuality === 'ultra';
    const shadowSize = isUltra ? 2048 : 1024;
    const dpr = isUltra && typeof window !== 'undefined'
      ? Math.min(window.devicePixelRatio || 1, 2)
      : 1;

    if (renderer) {
      renderer.setPixelRatio(dpr);
      if (renderer.shadowMap) {
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = isUltra ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
        renderer.shadowMap.needsUpdate = true;
      }
    }

    if (sunLight.shadow.mapSize.width !== shadowSize) {
      sunLight.shadow.mapSize.set(shadowSize, shadowSize);
      if (sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        sunLight.shadow.map = null;
      }
      sunLight.shadow.needsUpdate = true;
    }
    sunLight.shadow.radius = isUltra ? 2.2 : 1.0;

    rainMat.uniforms.uPixelRatio.value = dpr;
    rainGeo.setDrawRange(0, isUltra ? RAIN_MAX_COUNT : RAIN_BALANCED_COUNT);
  }

  function update(_dt, elapsedTime) {
    const t = Number.isFinite(elapsedTime) ? elapsedTime : 0;
    skyMat.uniforms.uTime.value = t;
    if (rainPoints.visible) {
      rainMat.uniforms.uTime.value = t;
    }
  }

  function getState() {
    return {
      hours: state.hours,
      weather: state.weather,
      quality: state.quality,
      nightFactor: state.nightFactor,
      wetness: state.wetness,
    };
  }

  function dispose() {
    scene.remove(skyDome);
    skyGeo.dispose();
    skyMat.dispose();

    scene.remove(rainPoints);
    rainGeo.dispose();
    rainMat.dispose();

    if (sunLight.shadow.map) {
      sunLight.shadow.map.dispose();
      sunLight.shadow.map = null;
    }
    scene.remove(sunLight);
    scene.remove(sunLight.target);
    sunLight.dispose();

    scene.remove(moonLight);
    scene.remove(moonLight.target);
    moonLight.dispose();

    scene.remove(hemiLight);
    hemiLight.dispose();

    scene.remove(ambientLight);
    ambientLight.dispose();

    for (let i = 0; i < nightLights.length; i++) {
      const { spot } = nightLights[i];
      scene.remove(spot);
      scene.remove(spot.target);
      spot.dispose();
    }

    if (scene.fog === fog) {
      scene.fog = null;
    }
  }

  // Initialize balanced profile and Granada golden afternoon (16.4h)
  setQuality('balanced');
  setTimeOfDay(DEFAULT_HOURS);

  return {
    setTimeOfDay,
    setWeather,
    setQuality,
    update,
    getState,
    dispose,
  };
}
