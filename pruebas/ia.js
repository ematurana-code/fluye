// Mide los procesos que armó la IA (scripts/evaluar-ia.mjs) tal como los abre la app: traza las flechas y cuenta lo
// que la revisión rápida marcaría, flechas que pasan sobre figuras o se montan, cruces de flechas, tareas que no
// empiezan con un verbo y carriles vacíos.
// Uso (web de prueba abierta): const { medirIA } = await import('/pruebas/ia.js'); await medirIA(window.fluye, 'antes')
import { revisarDibujo } from './plantillas.js';

const VERBO = /^(¿)?[a-záéíóúñ]+(ar|er|ir|arse|erse|irse|arlo|arla|erlo|erla|irlo|irla|arle|erle|irle|arles|erles|irles|arlos|arlas|erlos|irlos)$/i;

function segmentos(c) {
  const s = [];
  for (let k = 1; k < c.waypoints.length; k++) s.push([c.waypoints[k - 1], c.waypoints[k]]);
  return s;
}
function seCruzan([a, b], [c, d]) {
  const h1 = Math.abs(a.y - b.y) < 1, h2 = Math.abs(c.y - d.y) < 1;
  if (h1 === h2) return false; // paralelos (o montados: eso lo ve revisarDibujo)
  const [h, v] = h1 ? [[a, b], [c, d]] : [[c, d], [a, b]];
  const x = v[0].x, y = h[0].y;
  const dentro = (p, q, r) => r > Math.min(p, q) + 2 && r < Math.max(p, q) - 2;
  return dentro(h[0].x, h[1].x, x) && dentro(v[0].y, v[1].y, y);
}

export async function medirIA(fluye, etiqueta, { imagenes = true } = {}) {
  const indice = await fetch(`/ia/${etiqueta}/indice.json`).then((r) => r.json());
  const filas = [];
  for (const id of Object.keys(indice)) {
    if (!indice[id].xml) { filas.push({ id, error: indice[id].error || 'sin proceso' }); continue; }
    const xml = await fetch(`/ia/${etiqueta}/${id}.bpmn`).then((r) => r.text());
    await fluye.abrir(xml);
    const modeling = fluye.get('modeling'), reg = fluye.get('elementRegistry');
    for (const c of reg.filter((e) => e.waypoints)) modeling.layoutConnection(c);
    const elementos = reg.getAll();
    const conexiones = elementos.filter((e) => e.waypoints);
    let cruces = 0;
    for (let i = 0; i < conexiones.length; i++) for (let j = i + 1; j < conexiones.length; j++) {
      for (const s1 of segmentos(conexiones[i])) for (const s2 of segmentos(conexiones[j])) if (seCruzan(s1, s2)) cruces++;
    }
    const tareas = elementos.filter((e) => /Task$|SubProcess$/.test(e.type));
    const sinVerbo = tareas.filter((e) => !VERBO.test(((e.businessObject.name || '').trim().split(/\s+/)[0] || '')));
    const carriles = elementos.filter((e) => e.type === 'bpmn:Lane');
    const vacios = carriles.filter((l) => !elementos.some((e) => !e.waypoints && /Task|Event|Gateway|SubProcess/.test(e.type)
      && e.x + e.width / 2 > l.x && e.x + e.width / 2 < l.x + l.width && e.y + e.height / 2 > l.y && e.y + e.height / 2 < l.y + l.height));
    const pools = elementos.filter((e) => e.type === 'bpmn:Participant');
    const ancho = Math.max(...pools.map((p) => p.x + p.width)) - Math.min(...pools.map((p) => p.x));
    const alto = Math.max(...pools.map((p) => p.y + p.height)) - Math.min(...pools.map((p) => p.y));
    const quiebres = conexiones.reduce((n, c) => n + Math.max(0, c.waypoints.length - 2), 0);
    if (imagenes && window.fluyeExportar) {
      const png = await window.fluyeExportar.pngDelDiagrama(fluye, 1);
      await fetch(`/ia/${etiqueta}/${id}.png`, { method: 'PUT', body: png.bytes });
    }
    filas.push({
      id, pasos: elementos.filter((e) => !e.waypoints && /Task|Event|Gateway|SubProcess/.test(e.type)).length,
      pools: pools.length, carriles: carriles.length, revision: window.fluyeRevisar(elementos).length,
      dibujo: revisarDibujo(elementos).length, fallas: revisarDibujo(elementos), cruces, quiebres, sinVerbo: sinVerbo.map((e) => e.businessObject.name),
      vacios: vacios.length, tamano: `${Math.round(ancho)}x${Math.round(alto)}`
    });
  }
  return filas;
}
