import { Vector3 } from 'three';
import './style.css';
import {
  CAMERA_PRESETS,
  DEFAULT_LANG,
  HOTSPOT_IDS,
  LIGHTING_PRESETS,
  MONUMENT_TITLE,
  QUALITY_PROFILES,
  QUICK_CAMERAS,
  WEATHER_MODES,
  getLocale,
} from './i18n.js';

const _projVec = new Vector3();

const HOTSPOT_CAMERA_FALLBACK = {
  sierra: 'aerea',
};

function formatHours(hours) {
  const normalized = ((Number(hours) % 24) + 24) % 24;
  const h = Math.floor(normalized);
  const m = Math.round((normalized - h) * 60) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatTriangles(triangles) {
  const num = Number(triangles);
  if (!Number.isFinite(num) || num <= 0) return '0 △';
  if (num >= 1000) {
    return `${(num / 1000).toFixed(1)}k △`;
  }
  return `${Math.round(num)} △`;
}

export function createLiquidMetalHUD(callbacks = {}) {
  const hudRoot = document.getElementById('hud-root') || document.body;
  const hotspotsLayer = document.getElementById('hotspots-layer');

  let lang = DEFAULT_LANG;
  let collapsed = false;
  let hotspotsVisible = true;
  let activeCamera = 'general';
  let activeWeather = 'clear';
  let activeQuality = 'balanced';
  let audioEnabled = false;
  let currentHours = 17.5;
  let activeHotspotId = null;
  let toastTimer = null;

  const pinElements = new Map();
  const pinStateCache = new Map();

  // --- Header Badge (Top-Left) ---
  const headerBadge = document.createElement('header');
  headerBadge.className = 'mercury-panel hud-header-badge';
  headerBadge.innerHTML = `
    <div class="hud-title-row">
      <h1 class="hud-title">${MONUMENT_TITLE}</h1>
    </div>
    <div class="hud-subtitle-row">
      <span class="hud-subtitle" data-role="subtitle"></span>
      <div class="hud-meta-row">
        <span class="hud-stats-pill" data-role="stats">-- FPS</span>
        <div class="lang-switch" role="group" aria-label="Language">
          <button type="button" class="lang-btn is-active" data-lang="es">ES</button>
          <button type="button" class="lang-btn" data-lang="en">EN</button>
        </div>
      </div>
    </div>
  `;

  // --- Collapse Orb Button (Top-Right) ---
  const orbToggle = document.createElement('button');
  orbToggle.type = 'button';
  orbToggle.className = 'mercury-panel hud-orb-toggle';
  orbToggle.setAttribute('aria-expanded', 'true');
  orbToggle.innerHTML = `
    <span class="hud-orb-dot" aria-hidden="true"></span>
    <span data-role="orb-label"></span>
  `;

  // --- Right Collapsible Liquid Metal Dock ---
  const dock = document.createElement('aside');
  dock.className = 'mercury-panel hud-dock';

  // Section 1: Cameras (8 presets -> 4 symmetrical rows of 2)
  const camSection = document.createElement('section');
  camSection.className = 'hud-section';
  const camHeader = document.createElement('div');
  camHeader.className = 'hud-section-header';
  camHeader.dataset.section = 'cameras';
  const camGrid = document.createElement('div');
  camGrid.className = 'hud-grid-2';

  const cameraButtons = new Map();
  CAMERA_PRESETS.forEach((id) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'liquid-pill';
    btn.dataset.camera = id;
    btn.addEventListener('click', () => {
      setActiveCamera(id);
      callbacks.onCameraSelect?.(id);
    });
    camGrid.appendChild(btn);
    cameraButtons.set(id, btn);
  });
  camSection.append(camHeader, camGrid);

  // Section 2: Lighting & Time of Day
  const lightSection = document.createElement('section');
  lightSection.className = 'hud-section';
  const lightHeader = document.createElement('div');
  lightHeader.className = 'hud-section-header';
  const lightTitle = document.createElement('span');
  lightTitle.dataset.section = 'lighting';
  const timeReadout = document.createElement('span');
  timeReadout.className = 'hud-time-value';
  lightHeader.append(lightTitle, timeReadout);

  const timeSlider = document.createElement('input');
  timeSlider.type = 'range';
  timeSlider.className = 'mercury-slider';
  timeSlider.min = '0';
  timeSlider.max = '24';
  timeSlider.step = '0.25';
  timeSlider.value = String(currentHours);
  timeSlider.addEventListener('input', () => {
    const hours = parseFloat(timeSlider.value);
    setTimeDisplay(hours);
    callbacks.onTimeChange?.(hours);
  });

  const lightGrid = document.createElement('div');
  lightGrid.className = 'hud-grid-2';
  const lightButtons = new Map();
  LIGHTING_PRESETS.forEach((preset) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'liquid-pill';
    btn.dataset.light = preset.id;
    btn.addEventListener('click', () => {
      setTimeDisplay(preset.hours);
      callbacks.onTimeChange?.(preset.hours);
    });
    lightGrid.appendChild(btn);
    lightButtons.set(preset.id, btn);
  });
  lightSection.append(lightHeader, timeSlider, lightGrid);

  // Section 3: Weather
  const weatherSection = document.createElement('section');
  weatherSection.className = 'hud-section';
  const weatherHeader = document.createElement('div');
  weatherHeader.className = 'hud-section-header';
  weatherHeader.dataset.section = 'weather';
  const weatherGrid = document.createElement('div');
  weatherGrid.className = 'hud-grid-3';
  const weatherButtons = new Map();
  WEATHER_MODES.forEach((mode) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'liquid-pill';
    btn.dataset.weather = mode;
    btn.addEventListener('click', () => {
      setWeatherActive(mode);
      callbacks.onWeatherChange?.(mode);
    });
    weatherGrid.appendChild(btn);
    weatherButtons.set(mode, btn);
  });
  weatherSection.append(weatherHeader, weatherGrid);

  // Section 4: Quality
  const qualitySection = document.createElement('section');
  qualitySection.className = 'hud-section';
  const qualityHeader = document.createElement('div');
  qualityHeader.className = 'hud-section-header';
  qualityHeader.dataset.section = 'quality';
  const qualityGrid = document.createElement('div');
  qualityGrid.className = 'hud-grid-2';
  const qualityButtons = new Map();
  QUALITY_PROFILES.forEach((profile) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'liquid-pill';
    btn.dataset.quality = profile;
    btn.addEventListener('click', () => {
      setQualityActive(profile);
      callbacks.onQualityChange?.(profile);
    });
    qualityGrid.appendChild(btn);
    qualityButtons.set(profile, btn);
  });
  qualitySection.append(qualityHeader, qualityGrid);

  // Section 5: Actions
  const actionsSection = document.createElement('section');
  actionsSection.className = 'hud-section';
  const actionsHeader = document.createElement('div');
  actionsHeader.className = 'hud-section-header';
  actionsHeader.dataset.section = 'actions';
  const actionsGrid = document.createElement('div');
  actionsGrid.className = 'hud-grid-2';

  const hotspotsToggleBtn = document.createElement('button');
  hotspotsToggleBtn.type = 'button';
  hotspotsToggleBtn.className = 'liquid-pill is-active';
  hotspotsToggleBtn.addEventListener('click', () => {
    hotspotsVisible = !hotspotsVisible;
    hotspotsToggleBtn.classList.toggle('is-active', hotspotsVisible);
    if (hotspotsLayer) {
      hotspotsLayer.classList.toggle('is-hidden', !hotspotsVisible);
    }
    if (!hotspotsVisible) closeHotspot();
    const t = getLocale(lang);
    showToast(hotspotsVisible ? t.toasts.hotspotsOn : t.toasts.hotspotsOff);
  });

  const audioBtn = document.createElement('button');
  audioBtn.type = 'button';
  audioBtn.className = 'liquid-pill';
  audioBtn.addEventListener('click', () => {
    callbacks.onToggleAudio?.();
  });

  const bellBtn = document.createElement('button');
  bellBtn.type = 'button';
  bellBtn.className = 'liquid-pill is-span-2';
  bellBtn.addEventListener('click', () => {
    callbacks.onRingBell?.();
    showToast(getLocale(lang).toasts.bellRung);
  });

  const capturePngBtn = document.createElement('button');
  capturePngBtn.type = 'button';
  capturePngBtn.className = 'liquid-pill';
  capturePngBtn.addEventListener('click', () => {
    callbacks.onCapturePng?.();
  });

  const exportGlbBtn = document.createElement('button');
  exportGlbBtn.type = 'button';
  exportGlbBtn.className = 'liquid-pill';
  exportGlbBtn.addEventListener('click', () => {
    callbacks.onExportGlb?.();
  });

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'liquid-pill is-span-2';
  resetBtn.addEventListener('click', () => {
    setActiveCamera('general');
    closeHotspot();
    callbacks.onResetView?.();
    showToast(getLocale(lang).toasts.resetDone);
  });

  actionsGrid.append(
    hotspotsToggleBtn,
    audioBtn,
    bellBtn,
    capturePngBtn,
    exportGlbBtn,
    resetBtn
  );
  actionsSection.append(actionsHeader, actionsGrid);

  dock.append(camSection, lightSection, weatherSection, qualitySection, actionsSection);

  // --- Bottom-Center Quick Camera Strip ---
  const bottomStrip = document.createElement('nav');
  bottomStrip.className = 'mercury-panel hud-bottom-strip';
  const stripButtons = new Map();
  QUICK_CAMERAS.forEach((id) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'liquid-pill';
    btn.dataset.camera = id;
    btn.addEventListener('click', () => {
      setActiveCamera(id);
      callbacks.onCameraSelect?.(id);
    });
    bottomStrip.appendChild(btn);
    stripButtons.set(id, btn);
  });

  // --- Heritage Hotspot Info Card ---
  const hotspotCard = document.createElement('article');
  hotspotCard.className = 'mercury-panel hotspot-card is-hidden';
  hotspotCard.innerHTML = `
    <div class="hotspot-card-top">
      <span class="hotspot-card-tag" data-role="card-tag"></span>
      <button type="button" class="hotspot-card-close" data-role="card-close" aria-label="Close">×</button>
    </div>
    <h2 class="hotspot-card-title" data-role="card-title"></h2>
    <div class="hotspot-card-period" data-role="card-period"></div>
    <p class="hotspot-card-desc" data-role="card-desc"></p>
    <div class="hotspot-card-actions">
      <button type="button" class="liquid-pill" data-role="card-focus"></button>
    </div>
  `;

  hotspotCard.querySelector('[data-role="card-close"]').addEventListener('click', () => {
    closeHotspot();
  });

  hotspotCard.querySelector('[data-role="card-focus"]').addEventListener('click', () => {
    if (!activeHotspotId) return;
    const targetCam = CAMERA_PRESETS.includes(activeHotspotId)
      ? activeHotspotId
      : HOTSPOT_CAMERA_FALLBACK[activeHotspotId] || 'general';
    setActiveCamera(targetCam);
    callbacks.onCameraSelect?.(targetCam);
  });

  // --- Toast Notification Pill ---
  const toastEl = document.createElement('div');
  toastEl.className = 'mercury-panel hud-toast';
  toastEl.setAttribute('role', 'status');
  toastEl.setAttribute('aria-live', 'polite');

  hudRoot.append(headerBadge, orbToggle, dock, bottomStrip, hotspotCard, toastEl);

  // --- Floating 3D Hotspot Droplets ---
  if (hotspotsLayer) {
    HOTSPOT_IDS.forEach((id) => {
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = 'hotspot-pin is-hidden';
      pin.dataset.hotspot = id;
      pin.innerHTML = `
        <span class="hotspot-pulse" aria-hidden="true"></span>
        <span class="hotspot-droplet" aria-hidden="true"></span>
        <span class="hotspot-label" data-role="pin-label"></span>
      `;
      pin.addEventListener('click', () => {
        openHotspot(id);
        callbacks.onHotspotClick?.(id);
      });
      hotspotsLayer.appendChild(pin);
      pinElements.set(id, pin);
      pinStateCache.set(id, { hidden: true, x: -9999, y: -9999 });
    });
  }

  // --- Language Switch Events ---
  headerBadge.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextLang = btn.dataset.lang;
      if (nextLang && nextLang !== lang) {
        lang = nextLang;
        document.documentElement.lang = lang;
        headerBadge.querySelectorAll('.lang-btn').forEach((b) => {
          b.classList.toggle('is-active', b.dataset.lang === lang);
        });
        applyLocalization();
      }
    });
  });

  orbToggle.addEventListener('click', () => {
    setCollapsed(!collapsed);
  });

  function applyLocalization() {
    const t = getLocale(lang);
    headerBadge.querySelector('[data-role="subtitle"]').textContent = t.subtitle;
    orbToggle.querySelector('[data-role="orb-label"]').textContent = collapsed
      ? t.actions.showHud
      : t.actions.hideHud;

    camHeader.textContent = t.sections.cameras;
    lightTitle.textContent = t.sections.lighting;
    weatherHeader.textContent = t.sections.weather;
    qualityHeader.textContent = t.sections.quality;
    actionsHeader.textContent = t.sections.actions;

    cameraButtons.forEach((btn, id) => {
      btn.textContent = t.cameras[id] || id;
    });
    stripButtons.forEach((btn, id) => {
      btn.textContent = t.cameras[id] || id;
    });
    lightButtons.forEach((btn, id) => {
      btn.textContent = t.lighting[id] || id;
    });
    weatherButtons.forEach((btn, mode) => {
      btn.textContent = t.weather[mode] || mode;
    });
    qualityButtons.forEach((btn, profile) => {
      btn.textContent = t.quality[profile] || profile;
    });

    hotspotsToggleBtn.textContent = t.actions.hotspots;
    audioBtn.textContent = t.actions.audio;
    bellBtn.textContent = t.actions.ringBell;
    capturePngBtn.textContent = t.actions.capturePng;
    exportGlbBtn.textContent = t.actions.exportGlb;
    resetBtn.textContent = t.actions.resetView;

    pinElements.forEach((pin, id) => {
      const label = pin.querySelector('[data-role="pin-label"]');
      if (label) {
        label.textContent = t.cameras[id] || t.hotspots[id]?.shortTitle || t.hotspots[id]?.title || id;
      }
      pin.setAttribute('aria-label', t.hotspots[id]?.title || id);
    });

    hotspotCard.querySelector('[data-role="card-tag"]').textContent = t.hotspotUi.heritageTag;
    hotspotCard.querySelector('[data-role="card-focus"]').textContent = t.hotspotUi.focusCamera;
    hotspotCard
      .querySelector('[data-role="card-close"]')
      .setAttribute('aria-label', t.hotspotUi.close);

    if (activeHotspotId) {
      renderHotspotCardContent(activeHotspotId);
    }
  }

  function renderHotspotCardContent(id) {
    const t = getLocale(lang);
    const info = t.hotspots[id];
    if (!info) return;
    hotspotCard.querySelector('[data-role="card-title"]').textContent = info.title;
    hotspotCard.querySelector('[data-role="card-period"]').textContent = info.period;
    hotspotCard.querySelector('[data-role="card-desc"]').textContent = info.description;
  }

  function setTimeDisplay(hours) {
    currentHours = ((Number(hours) % 24) + 24) % 24;
    timeSlider.value = String(currentHours);
    timeReadout.textContent = formatHours(currentHours);

    lightButtons.forEach((btn, id) => {
      const preset = LIGHTING_PRESETS.find((p) => p.id === id);
      const isNear = preset ? Math.abs(preset.hours - currentHours) < 0.35 : false;
      btn.classList.toggle('is-active', isNear);
    });
  }

  function setActiveCamera(id) {
    activeCamera = id;
    cameraButtons.forEach((btn, btnId) => {
      btn.classList.toggle('is-active', btnId === activeCamera);
    });
    stripButtons.forEach((btn, btnId) => {
      btn.classList.toggle('is-active', btnId === activeCamera);
    });
  }

  function setWeatherActive(mode) {
    activeWeather = mode;
    weatherButtons.forEach((btn, btnMode) => {
      btn.classList.toggle('is-active', btnMode === activeWeather);
    });
  }

  function setQualityActive(profile) {
    activeQuality = profile;
    qualityButtons.forEach((btn, btnProfile) => {
      btn.classList.toggle('is-active', btnProfile === activeQuality);
    });
  }

  function setAudioState(enabled) {
    audioEnabled = Boolean(enabled);
    audioBtn.classList.toggle('is-active', audioEnabled);
  }

  function openHotspot(id) {
    const t = getLocale(lang);
    if (!t.hotspots[id]) return;
    activeHotspotId = id;
    renderHotspotCardContent(id);
    hotspotCard.classList.remove('is-hidden');
    pinElements.forEach((pin, pinId) => {
      pin.classList.toggle('is-active', pinId === id);
    });
  }

  function closeHotspot() {
    activeHotspotId = null;
    hotspotCard.classList.add('is-hidden');
    pinElements.forEach((pin) => {
      pin.classList.remove('is-active');
    });
  }

  function showToast(msg) {
    if (!msg) return;
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('is-visible');
      toastTimer = null;
    }, 3200);
  }

  function setStats(fps, triangles) {
    const statsEl = headerBadge.querySelector('[data-role="stats"]');
    if (!statsEl) return;
    const fpsText = Number.isFinite(fps) ? `${Math.round(fps)} FPS` : '-- FPS';
    const triText = triangles !== undefined ? ` · ${formatTriangles(triangles)}` : '';
    statsEl.textContent = `${fpsText}${triText}`;
  }

  function setCollapsed(bool) {
    collapsed = Boolean(bool);
    dock.classList.toggle('is-collapsed', collapsed);
    orbToggle.setAttribute('aria-expanded', String(!collapsed));
    const t = getLocale(lang);
    orbToggle.querySelector('[data-role="orb-label"]').textContent = collapsed
      ? t.actions.showHud
      : t.actions.hideHud;
  }

  function updateHotspotPositions(hotspots, camera, width, height) {
    if (!hotspotsLayer || !camera || !hotspots || !hotspotsVisible) return;
    const viewW = width || window.innerWidth;
    const viewH = height || window.innerHeight;

    const entries = Array.isArray(hotspots)
      ? hotspots
      : hotspots instanceof Map
        ? Array.from(hotspots.entries()).map(([id, position]) => ({ id, position }))
        : Object.entries(hotspots).map(([id, position]) => ({ id, position }));

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const id = entry.id;
      const pin = pinElements.get(id);
      if (!pin) continue;

      const pos = entry.position || entry.worldPos || entry;
      if (pos == null || typeof pos.x !== 'number') continue;

      _projVec.set(pos.x, pos.y, pos.z).project(camera);

      const sx = (_projVec.x * 0.5 + 0.5) * viewW;
      const sy = (-_projVec.y * 0.5 + 0.5) * viewH;

      const isBehindOrOffscreen =
        _projVec.z > 1 ||
        _projVec.z < -1 ||
        sx < -40 ||
        sx > viewW + 40 ||
        sy < -40 ||
        sy > viewH + 40;

      const cached = pinStateCache.get(id);
      if (isBehindOrOffscreen) {
        if (!cached.hidden) {
          pin.classList.add('is-hidden');
          cached.hidden = true;
        }
        continue;
      }

      if (cached.hidden) {
        pin.classList.remove('is-hidden');
        cached.hidden = false;
      }

      const rx = Math.round(sx * 10) / 10;
      const ry = Math.round(sy * 10) / 10;
      if (cached.x !== rx || cached.y !== ry) {
        pin.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
        cached.x = rx;
        cached.y = ry;
      }
    }
  }

  // Initial state sync
  applyLocalization();
  setTimeDisplay(currentHours);
  setActiveCamera(activeCamera);
  setWeatherActive(activeWeather);
  setQualityActive(activeQuality);
  setAudioState(audioEnabled);
  setCollapsed(false);

  return {
    updateHotspotPositions,
    setTimeDisplay,
    setActiveCamera,
    setWeatherActive,
    setQualityActive,
    setAudioState,
    openHotspot,
    closeHotspot,
    showToast,
    setStats,
    setCollapsed,
  };
}
