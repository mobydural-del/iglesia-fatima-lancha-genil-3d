# Santuario de Nuestra Señora de Fátima · Lancha del Genil (Granada) — Modelo 3D

Reconstrucción arquitectónica 3D interactiva del **Santuario de Nuestra Señora de Fátima** (proyectado por **Francisco Prieto-Moreno**, consagrado el 13 de mayo de 1961) y las **ruinas de la primitiva Ermita de 1947** en **Lancha del Genil (Granada)**, calibrada a partir de datos oficiales del Catastro INSPIRE, ortofoto IGN PNOA, relieve del Cerro del Sol y fotografías reales.

## Características
- **Arquitectura Prieto-Moreno (1961):** singular nave en abanico con cubierta radial de 8 faldones en teja árabe andaluza, porche curvo de tres cuerpos con arcos rebajados, puertas talladas de nogal y azulejo granadino de Fajalauza; presbiterio cúbico encalado con tres rosetones circulares calados de 16 radios; galería porticada de enlace y torre campanario de 24,7 m con doble hilera de troneras rectangulares y campanas de bronce animables.
- **Ruinas de la Antigua Ermita (1947):** mampostería en cantos rodados de Sierra Nevada con sus 3 contrafuertes exteriores, vano de medio punto y piñones triangulares en la ladera oeste.
- **Entorno real del Cerro del Sol y Sierra Nevada:** terreno topográfico real de 420 m, explanada panorámica, escalinata ceremonial de 28 peldaños, pista deportiva azul parroquial, mirador circular de la calle Francisco Guerrero, pinar de pino carrasco (45 pinos), cipreses y 58 viviendas catastrales de Lancha del Genil.
- **HUD *Metal Líquido* (mercurio oscuro / cromo antracita):** bilingüe ES/EN, ciclo solar de Granada, iluminación nocturna monumental con rosetones luminosos, clima (Sol / Calima / Lluvia), cámaras guiadas, 7 hotspots históricos, campanas marianas en WebAudio, captura PNG y exportación `.GLB`.
- **Optimizado para hardware ligero:** solo ~68 *draw calls*, perfil *Fluído i5* (`pixelRatio = 1`, `PCFShadowMap 1024px`) por defecto + modo *Ultra*.

## Desarrollo local
```bash
npm install
npm run dev
```
