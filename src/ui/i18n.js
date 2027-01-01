export const DEFAULT_LANG = 'es';

export const MONUMENT_TITLE = 'Santuario de Ntra. Sra. de Fátima';

export const CAMERA_PRESETS = [
  'general',
  'portada',
  'abanico',
  'presbiterio',
  'campanario',
  'ermita',
  'explanada',
  'aerea',
];

export const QUICK_CAMERAS = [
  'general',
  'portada',
  'presbiterio',
  'campanario',
  'ermita',
  'aerea',
];

export const LIGHTING_PRESETS = [
  { id: 'dawn', hours: 7.0 },
  { id: 'noon', hours: 13.0 },
  { id: 'golden', hours: 18.75 },
  { id: 'night', hours: 22.5 },
];

export const WEATHER_MODES = ['clear', 'calima', 'rain'];

export const QUALITY_PROFILES = ['balanced', 'ultra'];

export const HOTSPOT_IDS = [
  'portada',
  'abanico',
  'presbiterio',
  'campanario',
  'ermita',
  'explanada',
  'sierra',
];

export const I18N = {
  es: {
    subtitle: 'Lancha del Genil, Granada · Prieto-Moreno (1947 – 1961)',
    statusReady: 'Modelo 3D',
    sections: {
      cameras: 'Vistas de Cámara',
      lighting: 'Iluminación Solar',
      timeOfDay: 'Hora del Día',
      weather: 'Atmósfera',
      quality: 'Calidad Gráfica',
      actions: 'Herramientas y Acciones',
    },
    cameras: {
      general: 'Vista General',
      portada: 'Porche 3 Arcos',
      abanico: 'Cubierta Abanico',
      presbiterio: 'Rosetones',
      campanario: 'Torre Campanario',
      ermita: 'Ermita 1947',
      explanada: 'Explanada',
      aerea: 'Vista Aérea',
    },
    lighting: {
      dawn: 'Amanecer',
      noon: 'Mediodía',
      golden: 'Hora Dorada',
      night: 'Noche Monumental',
    },
    weather: {
      clear: 'Sol',
      calima: 'Calima',
      rain: 'Lluvia',
    },
    quality: {
      balanced: 'Fluído i5',
      ultra: 'Ultra',
    },
    actions: {
      hotspots: 'Puntos Históricos',
      audio: 'Sonido',
      ringBell: 'Tocar Campanas',
      exportGlb: 'Exportar .GLB',
      capturePng: 'Capturar PNG',
      resetView: 'Restablecer',
      hideHud: 'Ocultar HUD',
      showHud: 'Mostrar HUD',
    },
    hotspotUi: {
      focusCamera: 'Enfocar Vista',
      close: 'Cerrar',
      heritageTag: 'Patrimonio Histórico',
    },
    toasts: {
      bellRung: 'Campanas del Santuario de Fátima repicando',
      audioOn: 'Sonido ambiental de Sierra Nevada activado',
      audioOff: 'Sonido ambiental silenciado',
      resetDone: 'Vista restablecida',
      hotspotsOn: 'Puntos históricos visibles',
      hotspotsOff: 'Puntos históricos ocultos',
    },
    hotspots: {
      portada: {
        title: 'Porche Curvo y Portada Principal',
        period: 'Consagrado el 13 de mayo de 1961 · Azulejo de Fajalauza',
        description:
          'Porche curvo de tres cuerpos con arcos rebajados, puertas de nogal tallado y azulejo granadino de Fajalauza, consagrado el 13 de mayo de 1961.',
      },
      abanico: {
        title: 'Nave en Abanico y Cubierta Radial',
        period: 'Francisco Prieto-Moreno · Arquitectura Regionalista',
        description:
          'Singular nave en abanico con cubierta radial de 8 faldones en teja árabe, obra maestra regionalista de Francisco Prieto-Moreno, arquitecto restaurador de la Alhambra.',
      },
      presbiterio: {
        title: 'Presbiterio y Rosetones de 16 Radios',
        period: 'Altar Mayor · Luz Cenital Granadina',
        description:
          'Alto volumen cúbico encalado sobre el altar mayor con monumentales rosetones circulares radiales de 16 radios y cubierta a cuatro aguas.',
      },
      campanario: {
        title: 'Torre Campanario Exenta (24,5 m)',
        period: 'Galería de Enlace · Tejado Piramidal Andaluz',
        description:
          'Esbelta torre campanario exenta de 24,5 m unida por galería de enlace, coronada por doble hilera de troneras rectangulares y tejado piramidal andaluz.',
      },
      ermita: {
        title: 'Ruinas de la Primitiva Ermita (1947)',
        period: 'Padres del Corazón de María · Tranvía «Granada–Fátima»',
        description:
          'Ruinas en mampostería de piedra del Genil de la primitiva ermita de 1947 levantada por los Padres del Corazón de María, origen de las romerías del tranvía «Granada–Fátima».',
      },
      explanada: {
        title: 'Explanada Panorámica y Cerro del Sol',
        period: 'Antiguas Minas de Oro · Mirador del Valle del Genil',
        description:
          'Gran explanada panorámica asentada sobre las antiguas minas de oro del Cerro del Sol, con escalinata ceremonial y mirador hacia el valle del Genil.',
      },
      sierra: {
        shortTitle: 'Sierra Nevada',
        title: 'Pinares y Estribaciones de Sierra Nevada',
        period: 'Entorno Natural · Lancha del Genil',
        description:
          'Enclave natural entre pinares de pino carrasco, laderas ocres del Cerro del Sol y las estribaciones de Sierra Nevada.',
      },
    },
  },
  en: {
    subtitle: 'Lancha del Genil, Granada · Prieto-Moreno (1947 – 1961)',
    statusReady: '3D Model',
    sections: {
      cameras: 'Camera Views',
      lighting: 'Solar Lighting',
      timeOfDay: 'Time of Day',
      weather: 'Atmosphere',
      quality: 'Graphics Quality',
      actions: 'Tools & Actions',
    },
    cameras: {
      general: 'Overview',
      portada: '3-Arch Portico',
      abanico: 'Fan Roof',
      presbiterio: 'Rose Windows',
      campanario: 'Bell Tower',
      ermita: '1947 Ruins',
      explanada: 'Esplanade',
      aerea: 'Aerial View',
    },
    lighting: {
      dawn: 'Dawn',
      noon: 'Noon',
      golden: 'Golden Hour',
      night: 'Monumental Night',
    },
    weather: {
      clear: 'Clear Sun',
      calima: 'Haze / Calima',
      rain: 'Rain',
    },
    quality: {
      balanced: 'Smooth i5',
      ultra: 'Ultra',
    },
    actions: {
      hotspots: 'Heritage Pins',
      audio: 'Audio',
      ringBell: 'Ring Bells',
      exportGlb: 'Export .GLB',
      capturePng: 'Capture PNG',
      resetView: 'Reset View',
      hideHud: 'Hide HUD',
      showHud: 'Show HUD',
    },
    hotspotUi: {
      focusCamera: 'Focus View',
      close: 'Close',
      heritageTag: 'Historical Heritage',
    },
    toasts: {
      bellRung: 'Sanctuary of Fátima bells ringing',
      audioOn: 'Sierra Nevada ambient audio enabled',
      audioOff: 'Ambient audio muted',
      resetDone: 'View reset',
      hotspotsOn: 'Heritage pins visible',
      hotspotsOff: 'Heritage pins hidden',
    },
    hotspots: {
      portada: {
        title: 'Curved Portico & Main Portal',
        period: 'Consecrated May 13, 1961 · Fajalauza Tilework',
        description:
          'Curved three-bay portico with segmental arches, carved walnut doors, and traditional Granada Fajalauza glazed tiles, consecrated on May 13, 1961.',
      },
      abanico: {
        title: 'Fan-Shaped Nave & Radial Roof',
        period: 'Francisco Prieto-Moreno · Regionalist Masterwork',
        description:
          'Distinctive fan-shaped nave beneath an 8-facet radial Arabic-tile roof, a regionalist masterpiece by Francisco Prieto-Moreno, conservation architect of the Alhambra.',
      },
      presbiterio: {
        title: 'Presbytery & 16-Spoke Rose Windows',
        period: 'High Altar · Monumental Lantern Volume',
        description:
          'Tall whitewashed cubic volume rising over the high altar with monumental 16-spoke circular rose windows and a four-hipped Andalusian roof.',
      },
      campanario: {
        title: 'Freestanding Bell Tower (24.5 m)',
        period: 'Linking Gallery · Andalusian Pyramidal Spire',
        description:
          'Slender 24.5 m freestanding bell tower joined by a covered gallery, crowned with a double tier of rectangular sound louvers and a pyramidal tile roof.',
      },
      ermita: {
        title: 'Ruins of the 1947 Primitive Hermitage',
        period: 'Claretian Fathers · «Granada–Fátima» Tramway',
        description:
          'Genil river-stone masonry ruins of the original 1947 hermitage built by the Claretian Fathers, birthplace of the historic «Granada–Fátima» tramway pilgrimages.',
      },
      explanada: {
        title: 'Panoramic Esplanade & Cerro del Sol',
        period: 'Ancient Gold Mines · Genil Valley Overlook',
        description:
          'Broad panoramic esplanade laid over the ancient Roman gold mines of Cerro del Sol, featuring a ceremonial staircase and overlook across the Genil valley.',
      },
      sierra: {
        shortTitle: 'Sierra Nevada',
        title: 'Aleppo Pines & Sierra Nevada Foothills',
        period: 'Natural Enclave · Lancha del Genil',
        description:
          'Natural sanctuary setting framed by Aleppo pine groves, ochre slopes of Cerro del Sol, and the sweeping foothills of Sierra Nevada.',
      },
    },
  },
};

export function getLocale(lang) {
  return I18N[lang] || I18N[DEFAULT_LANG];
}
