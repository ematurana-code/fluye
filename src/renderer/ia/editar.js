// "Crear con IA" sobre un diagrama que ya existe: se lee lo dibujado como estructura (con claves cortas p1, c1, n1…),
// la IA devuelve la estructura cambiada y aquí se aplican SOLO las diferencias sobre el lienzo: se agregan, quitan,
// renombran o cambian de tipo pasos, flechas, carriles y pools. Lo demás (posiciones, colores, fases, textos,
// documentos, eventos de borde) queda tal cual. Todo va en un solo comando: se deshace con un Ctrl+Z.
import { bo, cabeceraDe, es, esCarril, esPool, tipoEvento } from '../modeler/tipos.js';
import { carrilesDe } from '../modeler/modeling/comportamientos.js';

const NODO = 'bpmn:FlowNode';
const nombreDe = (e) => (bo(e).name || '').trim();
// Nombres comparados sin espacios de más (la IA los normaliza): así no cuenta como cambio.
const igual = (a, b) => String(a || '').replace(/\s+/g, ' ').trim() === String(b || '').replace(/\s+/g, ' ').trim();
const docDe = (e) => ((bo(e).documentation || [])[0] || {}).text || '';

// De BPMN al tipo del asistente (los que no tienen equivalente exacto se aproximan; si la IA no los cambia, no se tocan).
export function tipoDe(e) {
  const ev = tipoEvento(e);
  if (es(e, 'bpmn:StartEvent')) return ev === 'mensaje' ? 'inicioMensaje' : 'inicio';
  if (es(e, 'bpmn:EndEvent')) return 'fin';
  if (es(e, 'bpmn:IntermediateCatchEvent')) return ev === 'mensaje' ? 'recibir' : 'espera';
  if (es(e, 'bpmn:IntermediateThrowEvent')) return 'enviar';
  if (es(e, 'bpmn:ParallelGateway')) return 'paralelo';
  if (es(e, 'bpmn:Gateway')) return 'decision';
  if (es(e, 'bpmn:SubProcess', 'bpmn:CallActivity')) return 'subproceso';
  if (es(e, 'bpmn:UserTask')) return 'usuario';
  if (es(e, 'bpmn:ServiceTask', 'bpmn:ScriptTask', 'bpmn:BusinessRuleTask')) return 'servicio';
  if (es(e, 'bpmn:ManualTask')) return 'manual';
  return 'tarea';
}

// Del tipo del asistente a lo que se crea en el lienzo.
const CREAR = {
  inicio: ['bpmn:StartEvent'], inicioMensaje: ['bpmn:StartEvent', 'mensaje'], espera: ['bpmn:IntermediateCatchEvent', 'temporizador'],
  recibir: ['bpmn:IntermediateCatchEvent', 'mensaje'], enviar: ['bpmn:IntermediateThrowEvent', 'mensaje'], fin: ['bpmn:EndEvent'],
  tarea: ['bpmn:Task'], usuario: ['bpmn:UserTask'], servicio: ['bpmn:ServiceTask'], manual: ['bpmn:ManualTask'],
  subproceso: ['bpmn:SubProcess'], decision: ['bpmn:ExclusiveGateway'], paralelo: ['bpmn:ParallelGateway']
};

const centro = (e) => ({ x: e.x + e.width / 2, y: e.y + e.height / 2 });
const dentro = (p, c) => p.x >= c.x && p.x <= c.x + c.width && p.y >= c.y && p.y <= c.y + c.height;

/**
 * Lee el diagrama abierto. Devuelve { estructura, mapa, pasos } o null si casi no hay nada dibujado.
 * mapa: clave corta → elemento del lienzo (pools, carriles y pasos).
 */
export function extraer(modeler) {
  const reg = modeler.get('elementRegistry');
  const raiz = modeler.get('canvas').getRootElement();
  const nodos = reg.filter((e) => e !== raiz && !e.waypoints && !e.labelTarget && es(e, NODO) && !es(e, 'bpmn:BoundaryEvent'));
  if (nodos.length < 2) return null;
  const mapa = new Map(), claveDe = new Map(), enviados = new Map(); // enviados: clave → nombre que se le mandó a la IA
  const poner = (clave, e) => { mapa.set(clave, e); claveDe.set(e, clave); return clave; };
  const pools = [];
  const contenedores = reg.filter(esPool);
  const lista = contenedores.length ? contenedores : [raiz];
  lista.forEach((p, i) => {
    const id = poner(`p${i + 1}`, p);
    const carriles = esPool(p) ? carrilesDe(p) : reg.filter((e) => esCarril(e) && e.parent === raiz).sort((a, b) => a.y - b.y);
    const pool = { id, nombre: esPool(p) ? nombreDe(p) || `Proceso ${i + 1}` : nombreDe(raiz) || 'Proceso', carriles: [] };
    enviados.set(id, pool.nombre);
    if (carriles.length) carriles.forEach((c, j) => { const cid = poner(`${id}c${j + 1}`, c); const n = nombreDe(c) || `Carril ${j + 1}`; enviados.set(cid, n); pool.carriles.push({ id: cid, nombre: n }); });
    else pool.carriles.push({ id: `${id}c0`, nombre: pool.nombre }); // pool sin carriles: uno virtual
    pools.push(pool);
  });
  const poolDe = (e) => { let p = e.parent; while (p && !esPool(p) && p.parent) p = p.parent; return esPool(p) ? p : raiz; };
  const carrilDe = (e) => {
    const p = poolDe(e), pc = claveDe.get(p) || 'p1';
    const c = (esPool(p) ? carrilesDe(p) : reg.filter((x) => esCarril(x) && x.parent === raiz)).find((x) => dentro(centro(e), x));
    return c ? claveDe.get(c) : `${pc}c0`;
  };
  const pasos = nodos.sort((a, b) => a.x - b.x || a.y - b.y).map((e, i) => {
    const clave = poner(`n${i + 1}`, e);
    enviados.set(clave, nombreDe(e));
    const doc = docDe(e);
    return { clave, tipo: tipoDe(e), nombre: nombreDe(e), carril: carrilDe(e), ...(doc ? { doc } : {}) };
  });
  const conexiones = reg.filter((e) => e.waypoints && claveDe.has(e.source) && claveDe.has(e.target));
  const flecha = (c) => ({ desde: claveDe.get(c.source), hasta: claveDe.get(c.target), ...(nombreDe(c) ? { nombre: nombreDe(c) } : {}) });
  return {
    estructura: {
      nombre: pools[0].nombre,
      pools,
      nodos: pasos,
      flujos: conexiones.filter((c) => es(c, 'bpmn:SequenceFlow')).map(flecha),
      mensajes: conexiones.filter((c) => es(c, 'bpmn:MessageFlow')).map(flecha)
    },
    mapa,
    enviados,
    pasos: pasos.length
  };
}

/**
 * Aplica sobre el lienzo las diferencias entre lo leído (mapa) y la estructura nueva (formato de aEsquema).
 * Se llama dentro del comando "ia.aplicar" (un solo paso de deshacer). Devuelve un resumen de lo hecho.
 */
export function aplicarCambios({ modeling, elementFactory, elementRegistry, commandStack, canvas, moddle }, nueva, mapa, enviados = new Map()) {
  // Solo se renombra lo que la IA cambió respecto de lo que se le mandó (no lo que completó o normalizó).
  const cambio = (clave, nuevo) => !!nuevo && !igual(nuevo, enviados.has(clave) ? enviados.get(clave) : '');
  const hecho = { agregados: 0, quitados: 0, renombrados: 0, cambiados: 0, flechas: 0 };
  const raiz = canvas.getRootElement();
  const vivo = (e) => !!(e && elementRegistry.get(e.id));
  const elem = new Map([...mapa].filter(([, e]) => vivo(e)));

  // --- pools y carriles: nombres, y los nuevos ---
  for (const p of nueva.pools || []) {
    let pool = elem.get(p.id);
    if (!pool) {
      // Pool nuevo: debajo del último.
      const ultimo = elementRegistry.filter(esPool).sort((a, b) => b.y - a.y)[0];
      if (!ultimo) continue;
      const ctx = { elemento: ultimo };
      commandStack.execute('pool.agregar', ctx);
      pool = ctx.creados && ctx.creados[0];
      if (!pool) continue;
      elem.set(p.id, pool);
      hecho.agregados++;
    }
    if (esPool(pool) && (enviados.has(p.id) ? cambio(p.id, p.nombre) : p.nombre && !igual(nombreDe(pool), p.nombre))) { modeling.renombrar(pool, p.nombre); hecho.renombrados++; }
    if (!esPool(pool)) continue;
    const reales = (p.carriles || []).filter((c) => !/c0$/.test(c.id));
    const existentes = carrilesDe(pool);
    // Carriles nuevos en un pool que ya tiene carriles (o que pasa a tener dos o más).
    const nuevos = reales.filter((c) => !elem.get(c.id));
    if (nuevos.length && (existentes.length || reales.length > 1)) {
      if (!existentes.length) {
        const ctx = { elemento: pool };
        commandStack.execute('carril.agregar', ctx);
        (ctx.creados || []).forEach((l, i) => { const c = nuevos.shift(); if (c) elem.set(c.id, l); else if (i) modeling.removeElements([l]); });
      }
      for (const c of nuevos) {
        const ultimo = carrilesDe(pool).pop();
        const ctx = { elemento: ultimo };
        commandStack.execute('carril.agregar', ctx);
        if (ctx.creados && ctx.creados[0]) elem.set(c.id, ctx.creados[0]);
      }
      hecho.agregados += nuevos.length;
    }
    for (const c of reales) {
      const l = elem.get(c.id);
      if (l && (enviados.has(c.id) ? cambio(c.id, c.nombre) : c.nombre && !igual(nombreDe(l), c.nombre))) { modeling.renombrar(l, c.nombre); hecho.renombrados++; }
    }
  }

  const poolDeCarril = new Map();
  for (const p of nueva.pools || []) for (const c of p.carriles || []) poolDeCarril.set(c.id, p.id);
  const contenedorDe = (carril) => {
    const pool = elem.get(poolDeCarril.get(carril)) || elementRegistry.filter(esPool)[0] || raiz;
    return pool;
  };
  const franja = (carril) => {
    const l = elem.get(carril);
    if (l && esCarril(l)) return { y0: l.y, y1: l.y + l.height };
    const p = contenedorDe(carril);
    return esPool(p) ? { y0: p.y, y1: p.y + p.height } : null;
  };

  // --- pasos que ya no están ---
  const quedan = new Set((nueva.nodos || []).map((n) => n.clave));
  const quitar = [...elem].filter(([k, e]) => /^n\d+$/.test(k) && !quedan.has(k) && vivo(e)).map(([, e]) => e);
  if (quitar.length) { modeling.removeElements(quitar); hecho.quitados += quitar.length; }

  // --- pasos que siguen: nombre y tipo ---
  for (const n of nueva.nodos || []) {
    let e = elem.get(n.clave);
    if (!e || !vivo(e)) continue;
    if (n.tipo && CREAR[n.tipo] && tipoDe(e) !== n.tipo) {
      const [tipo, evento] = CREAR[n.tipo];
      const nueva2 = elementFactory.crear(tipo, { nombre: n.nombre || nombreDe(e), evento });
      if (bo(e).documentation && bo(e).documentation.length) bo(nueva2).documentation = bo(e).documentation;
      nueva2.colores = e.colores;
      nueva2.x = e.x + e.width / 2;
      nueva2.y = e.y + e.height / 2;
      e = modeling.replaceShape(e, nueva2);
      elem.set(n.clave, e);
      hecho.cambiados++;
    } else if (!igual(n.nombre, enviados.has(n.clave) ? enviados.get(n.clave) : nombreDe(e))) {
      modeling.renombrar(e, n.nombre || '');
      hecho.renombrados++;
    }
  }

  // --- pasos nuevos: junto al paso del que salen (o antes del que siguen), en su carril ---
  const flujos = nueva.flujos || [], mensajes = nueva.mensajes || [];
  const ocupado = (padre, b) => (padre.children || []).some((h) => !h.waypoints && !h.labelTarget && !esCarril(h) && !h.type.startsWith('fluye:') && h !== padre &&
    b.x < h.x + h.width + 20 && b.x + b.width + 20 > h.x && b.y < h.y + h.height + 20 && b.y + b.height + 20 > h.y);
  const pendientes = (nueva.nodos || []).filter((n) => !elem.get(n.clave) && CREAR[n.tipo]);
  for (let vuelta = 0; pendientes.length && vuelta < 50; vuelta++) {
    // Primero los que tienen un vecino ya dibujado.
    const i = Math.max(0, pendientes.findIndex((n) => flujos.some((f) => (f.hasta === n.clave && elem.get(f.desde)) || (f.desde === n.clave && elem.get(f.hasta)))));
    const n = pendientes.splice(i, 1)[0];
    const [tipo, evento] = CREAR[n.tipo];
    const forma = elementFactory.crear(tipo, { nombre: n.nombre || '', evento });
    if (n.doc) bo(forma).documentation = [moddle.create('bpmn:Documentation', { text: n.doc })];
    const antes = flujos.find((f) => f.hasta === n.clave && elem.get(f.desde));
    const despues = flujos.find((f) => f.desde === n.clave && elem.get(f.hasta));
    const padre = contenedorDe(n.carril);
    const f = franja(n.carril);
    let cx, cy;
    if (antes) { const a = elem.get(antes.desde); cx = a.x + a.width + 70 + forma.width / 2; cy = centro(a).y; }
    else if (despues) { const d = elem.get(despues.hasta); cx = d.x - 70 - forma.width / 2; cy = centro(d).y; }
    else { cx = (esPool(padre) ? padre.x + cabeceraDe(padre) : 0) + 120; cy = f ? (f.y0 + f.y1) / 2 : 200; }
    // Dentro de su carril.
    if (f && (cy < f.y0 + forma.height / 2 + 10 || cy > f.y1 - forma.height / 2 - 10)) cy = (f.y0 + f.y1) / 2;
    if (esPool(padre)) cx = Math.max(cx, padre.x + cabeceraDe(padre) + 40 + forma.width / 2);
    for (let k = 0; k < 12 && ocupado(padre, { x: cx - forma.width / 2, y: cy - forma.height / 2, width: forma.width, height: forma.height }); k++) {
      if (k % 2 === 0 && f && cy + forma.height + 60 < f.y1) cy += forma.height + 50; else { cx += 150; if (f) cy = (f.y0 + f.y1) / 2; }
    }
    const creada = modeling.createShape(forma, { x: Math.round(cx), y: Math.round(cy) }, padre);
    elem.set(n.clave, creada);
    hecho.agregados++;
  }

  // --- flechas y mensajes: se quitan las que sobran, se agregan las que faltan, se renombran ---
  const sincronizar = (deseadas, tipoBpmn) => {
    const clave = (a, b) => `${a}>${b}`;
    const quiero = new Map(deseadas.filter((x) => elem.get(x.desde) && elem.get(x.hasta)).map((x) => [clave(elem.get(x.desde).id, elem.get(x.hasta).id), x]));
    const hay = elementRegistry.filter((c) => c.waypoints && es(c, tipoBpmn) && [...elem.values()].includes(c.source) && [...elem.values()].includes(c.target));
    for (const c of hay) {
      const x = quiero.get(clave(c.source.id, c.target.id));
      if (!x) { if (vivo(c)) { modeling.removeConnection(c); hecho.flechas++; } continue; }
      quiero.delete(clave(c.source.id, c.target.id));
      if (!igual(x.nombre, nombreDe(c))) { modeling.renombrar(c, x.nombre || ''); hecho.renombrados++; }
    }
    for (const x of quiero.values()) {
      const c = modeling.connect(elem.get(x.desde), elem.get(x.hasta));
      if (c && x.nombre) modeling.renombrar(c, x.nombre);
      if (c) hecho.flechas++;
    }
  };
  sincronizar(flujos, 'bpmn:SequenceFlow');
  sincronizar(mensajes, 'bpmn:MessageFlow');
  return hecho;
}

// Comando "ia.aplicar": todo lo que cambia la IA queda como un solo paso de deshacer.
export class AplicarIAHandler {
  static $inject = ['modeling', 'elementFactory', 'elementRegistry', 'commandStack', 'canvas', 'moddle'];
  constructor(modeling, elementFactory, elementRegistry, commandStack, canvas, moddle) {
    this._s = { modeling, elementFactory, elementRegistry, commandStack, canvas, moddle };
  }
  preExecute(ctx) { ctx.hecho = aplicarCambios(this._s, ctx.estructura, ctx.mapa, ctx.enviados); }
  execute() { return []; }
  revert() { return []; }
}
