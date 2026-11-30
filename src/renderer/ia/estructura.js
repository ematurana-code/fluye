// "Crear con IA": de la estructura que devuelve Gemini (pools, carriles, pasos, flechas, mensajes) a un .bpmn.
// La IA no dibuja: Fluye revisa lo que llegó, lo ordena en la grilla de las plantillas (columnas por el orden del
// flujo, filas para no montar pasos) y lo arma con el mismo armador de las 33 plantillas.
// Lógica pura (sin interfaz): se prueba también desde Node.
import { TIPOS, xmlPlantilla } from '../../../plantillas/armar.mjs';

export const TIPOS_PASO = Object.keys(TIPOS);
const INICIOS = new Set(['inicio', 'inicioMensaje']);
const texto = (v, max = 160) => String(v ?? '').replace(/[\u0000-\u001F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const clave = (v) => texto(v, 40).replace(/[^A-Za-z0-9_]/g, '_') || null;

/**
 * Deja la estructura lista para armar: quita lo que no se puede dibujar y arregla lo que tiene arreglo
 * (carriles que no existen, flechas entre pools que en BPMN son mensajes, claves repetidas…).
 * Devuelve { d, avisos } con d en el formato de plantillas/fuentes.mjs (sin col/fila todavía).
 */
export function normalizar(e, { arreglar = true } = {}) {
  const avisos = [];
  const pools = [];
  const carriles = new Map(); // id -> pool
  for (const [i, p] of (Array.isArray(e && e.pools) ? e.pools : []).entries()) {
    const id = clave(p.id) || `pool${i + 1}`;
    if (pools.some((x) => x.id === id)) continue;
    const pool = { id, nombre: texto(p.nombre) || `Proceso ${i + 1}`, carriles: [] };
    for (const [j, c] of (Array.isArray(p.carriles) ? p.carriles : []).entries()) {
      const cid = clave(c.id) || `${id}_c${j + 1}`;
      if (carriles.has(cid)) continue;
      pool.carriles.push({ id: cid, nombre: texto(c.nombre) || `Carril ${j + 1}` });
      carriles.set(cid, pool);
    }
    if (!pool.carriles.length) { pool.carriles.push({ id: `${id}_c1`, nombre: pool.nombre }); carriles.set(`${id}_c1`, pool); }
    pools.push(pool);
  }
  if (!pools.length) {
    pools.push({ id: 'pool1', nombre: texto(e && e.nombre) || 'Proceso', carriles: [{ id: 'c1', nombre: 'Responsable' }] });
    carriles.set('c1', pools[0]);
  }
  const primerCarril = pools[0].carriles[0].id;

  const nodos = [];
  const visto = new Set();
  for (const [i, x] of (Array.isArray(e && e.nodos) ? e.nodos : []).entries()) {
    const k = clave(x.clave) || `p${i + 1}`;
    if (visto.has(k)) { avisos.push(`Paso repetido (${k}): se dejó el primero.`); continue; }
    visto.add(k);
    const tipo = TIPOS_PASO.includes(x.tipo) ? x.tipo : /decisi|gateway|\?/i.test(`${x.tipo} ${x.nombre}`) ? 'decision' : 'tarea';
    const carril = carriles.has(clave(x.carril)) ? clave(x.carril) : primerCarril;
    nodos.push({ clave: k, tipo, nombre: texto(x.nombre, 120), carril, doc: texto(x.doc, 600) });
  }
  const nodo = new Map(nodos.map((x) => [x.clave, x]));
  const poolDe = (k) => carriles.get(nodo.get(k).carril);

  const flujos = [], mensajes = [];
  const par = (f) => [clave(f && (f.desde ?? f[0])), clave(f && (f.hasta ?? f[1])), texto(f && (f.nombre ?? f[2]), 60)];
  const repetido = (lista, a, b) => lista.some(([x, y]) => x === a && y === b);
  for (const f of Array.isArray(e && e.flujos) ? e.flujos : []) {
    const [a, b, nombre] = par(f);
    if (!nodo.has(a) || !nodo.has(b) || a === b) continue;
    if (poolDe(a) !== poolDe(b)) { if (!repetido(mensajes, a, b)) mensajes.push([a, b, nombre]); continue; } // entre pools va un mensaje
    if (nodo.get(b).tipo === 'inicio' || nodo.get(a).tipo === 'fin') continue;
    if (!repetido(flujos, a, b)) flujos.push([a, b, nombre]);
  }
  for (const m of Array.isArray(e && e.mensajes) ? e.mensajes : []) {
    const [a, b, nombre] = par(m);
    if (!nodo.has(a) || !nodo.has(b) || poolDe(a) === poolDe(b) || repetido(mensajes, a, b)) continue;
    mensajes.push([a, b, nombre]);
  }
  // Una decisión con flechas sin nombre: "Sí" / "No" si son dos (la revisión pide caminos con nombre). Al editar, no.
  for (const x of arreglar ? nodos.filter((n) => n.tipo === 'decision') : []) {
    const sal = flujos.filter(([a]) => a === x.clave);
    if (sal.length === 2 && sal.every(([, , n]) => !n)) { sal[0][2] = 'Sí'; sal[1][2] = 'No'; }
  }
  // Pools sin pasos sobran (salvo que sea el único).
  const usados = new Set(nodos.map((x) => carriles.get(x.carril).id));
  const poolsFinales = pools.filter((p) => usados.has(p.id) || pools.length === 1);
  const d = { nombre: texto(e && e.nombre) || 'Proceso', pools: poolsFinales, nodos, flujos, mensajes };
  // Al editar un diagrama existente no se agrega nada que la persona no pidió.
  if (arreglar) { terminarSueltos(d); unirCaminos(d); }
  return { d, avisos };
}

// Flechas que vuelven a un paso que todavía está en el camino (recorrido en profundidad desde los inicios).
function vueltasAtras(d) {
  const salidas = new Map(d.nodos.map((x) => [x.clave, []]));
  for (const [a, b] of d.flujos) salidas.get(a).push(b);
  for (const [a, b] of d.mensajes) salidas.get(a).push(b);
  const atras = new Set(), estado = new Map();
  const recorrer = (k) => {
    estado.set(k, 1);
    for (const b of salidas.get(k)) {
      if (estado.get(b) === 1) atras.add(`${k}>${b}`);
      else if (!estado.has(b)) recorrer(b);
    }
    estado.set(k, 2);
  };
  const raices = d.nodos.filter((x) => INICIOS.has(x.tipo)).map((x) => x.clave);
  for (const k of [...raices, ...d.nodos.map((x) => x.clave)]) if (!estado.has(k)) recorrer(k);
  return { salidas, atras, raices };
}

// Un paso (que no es fin) sin flecha de salida corta el proceso: se le agrega un fin al lado.
function terminarSueltos(d) {
  for (const x of [...d.nodos]) {
    if (x.tipo === 'fin' || d.flujos.some(([a]) => a === x.clave)) continue;
    let k = `fin_${x.clave}`;
    while (d.nodos.some((n) => n.clave === k)) k += '_';
    d.nodos.push({ clave: k, tipo: 'fin', nombre: 'Fin', carril: x.carril, doc: '' });
    d.flujos.push([x.clave, k, '']);
  }
}

// Si dos caminos llegan a un mismo paso, se juntan antes en una decisión sin nombre (así se dibujan las plantillas).
function unirCaminos(d) {
  const { atras } = vueltasAtras(d);
  for (const x of [...d.nodos]) {
    if (x.tipo === 'decision' || x.tipo === 'paralelo') continue;
    const llegan = d.flujos.filter(([a, b]) => b === x.clave && !atras.has(`${a}>${b}`));
    if (llegan.length < 2) continue;
    let k = `unir_${x.clave}`;
    while (d.nodos.some((n) => n.clave === k)) k += '_';
    d.nodos.push({ clave: k, tipo: 'decision', nombre: '', carril: x.carril, doc: '' });
    for (const f of llegan) f[1] = k;
    d.flujos.push([k, x.clave, '']);
  }
}

/** Lo que la revisión rápida marcaría, calculado sobre la estructura (para pedirle a la IA que lo corrija). */
export function problemas(d) {
  const lista = [];
  const poolDe = new Map();
  for (const p of d.pools) for (const c of p.carriles) poolDe.set(c.id, p);
  const nombre = (x) => (x.nombre ? `“${x.nombre}”` : `el paso ${x.clave}`);
  for (const p of d.pools) {
    const suyos = d.nodos.filter((x) => poolDe.get(x.carril) === p);
    if (!suyos.length) continue;
    if (!suyos.some((x) => INICIOS.has(x.tipo))) lista.push(`El pool “${p.nombre}” no tiene evento de inicio.`);
    if (!suyos.some((x) => x.tipo === 'fin')) lista.push(`El pool “${p.nombre}” no tiene evento de fin.`);
  }
  for (const x of d.nodos) {
    const entra = d.flujos.some(([, b]) => b === x.clave), sale = d.flujos.filter(([a]) => a === x.clave);
    if (!INICIOS.has(x.tipo) && !entra) lista.push(`${nombre(x)} no tiene flecha de entrada de su mismo pool (lo que llega de otro pool debe llegar por mensaje a un "recibir" que esté en el camino).`);
    if (x.tipo === 'decision' && sale.length > 1) {
      if (!x.nombre) lista.push(`La decisión ${x.clave} no tiene pregunta.`);
      if (sale.some(([, , n]) => !n)) lista.push(`La decisión ${nombre(x)} tiene caminos sin nombre.`);
    }
  }
  return lista;
}

/**
 * Ubica cada paso en la grilla: la columna sigue el orden del flujo (camino más largo desde un inicio, sin contar las
 * vueltas atrás) y la fila evita que dos pasos del mismo carril queden en la misma celda.
 */
export function ubicar(d) {
  const { salidas, atras, raices } = vueltasAtras(d);

  const col = new Map(d.nodos.map((x) => [x.clave, 0]));
  // Camino más largo (como mucho tantas pasadas como pasos: sin vueltas atrás no hay ciclos).
  for (let i = 0; i < d.nodos.length; i++) {
    let cambio = false;
    for (const [a, lista] of salidas) for (const b of lista) {
      if (atras.has(`${a}>${b}`)) continue;
      if (col.get(b) < col.get(a) + 1) { col.set(b, col.get(a) + 1); cambio = true; }
    }
    if (!cambio) break;
  }
  // Filas: por carril y columna, en el orden en que salen de su paso anterior (el primer camino queda en la fila 0).
  const orden = [];
  const visitado = new Set();
  const cola = [...raices];
  while (cola.length) {
    const k = cola.shift();
    if (visitado.has(k)) continue;
    visitado.add(k);
    orden.push(k);
    cola.push(...salidas.get(k));
  }
  for (const x of d.nodos) if (!visitado.has(x.clave)) orden.push(x.clave);
  const ocupado = new Set();
  const porClave = new Map(d.nodos.map((x) => [x.clave, x]));
  for (const k of orden) {
    const x = porClave.get(k);
    x.col = col.get(k);
    x.fila = 0;
    while (ocupado.has(`${x.carril}|${x.col}|${x.fila}`)) x.fila++;
    ocupado.add(`${x.carril}|${x.col}|${x.fila}`);
  }
  return d;
}

/** Estructura de Gemini → .bpmn listo para abrir en Fluye. */
export function armarBpmn(estructura, opciones) {
  const { d, avisos } = normalizar(estructura, opciones);
  if (!d.nodos.length) return { xml: null, avisos: [...avisos, 'La respuesta no trajo pasos.'], d };
  ubicar(d);
  const xml = xmlPlantilla({ id: `ia_${Date.now().toString(36)}`, diagramas: [d] });
  return { xml, avisos, d };
}

// Lo que se le pide a Gemini (esquema de salida estructurada). Los tipos son los de plantillas/armar.mjs.
export const ESQUEMA = {
  type: 'OBJECT',
  properties: {
    respuesta: { type: 'STRING', description: 'Mensaje breve para la persona, en español: qué armaste o qué te falta saber.' },
    transcripcion: { type: 'STRING', description: 'Si la persona habló por audio: lo que dijo, en texto. Si escribió, vacío.' },
    nombre: { type: 'STRING', description: 'Nombre corto del proceso.' },
    pools: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' }, nombre: { type: 'STRING' },
          carriles: { type: 'ARRAY', items: { type: 'OBJECT', properties: { id: { type: 'STRING' }, nombre: { type: 'STRING' } }, required: ['id', 'nombre'] } }
        },
        required: ['id', 'nombre', 'carriles']
      }
    },
    nodos: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          clave: { type: 'STRING' },
          tipo: { type: 'STRING', enum: TIPOS_PASO },
          nombre: { type: 'STRING' },
          carril: { type: 'STRING' },
          doc: { type: 'STRING', description: 'Qué se hace en el paso, en una o dos frases.' }
        },
        required: ['clave', 'tipo', 'nombre', 'carril']
      }
    },
    flujos: {
      type: 'ARRAY',
      items: { type: 'OBJECT', properties: { desde: { type: 'STRING' }, hasta: { type: 'STRING' }, nombre: { type: 'STRING' } }, required: ['desde', 'hasta'] }
    },
    mensajes: {
      type: 'ARRAY',
      items: { type: 'OBJECT', properties: { desde: { type: 'STRING' }, hasta: { type: 'STRING' }, nombre: { type: 'STRING' } }, required: ['desde', 'hasta'] }
    }
  },
  required: ['respuesta', 'nombre', 'pools', 'nodos', 'flujos']
};

export const INSTRUCCIONES = `Eres el asistente de Fluye, un modelador de procesos BPMN. La persona describe un proceso de trabajo y tú devuelves su estructura en JSON (no dibujas: Fluye lo dibuja).
Reglas:
- Escribe todo en español, con nombres cortos y claros. Las tareas empiezan con un verbo en infinitivo ("Revisar la solicitud").
- Un pool por organización o sistema que participa; dentro, un carril por rol o área (quién hace cada paso). Si la persona no nombra roles, usa los que se deduzcan del texto; si no hay, un solo carril.
- Cada pool con pasos tiene un evento "inicio" (o "inicioMensaje" si parte cuando llega un mensaje de otro pool) y al menos un "fin".
- Tipos: tarea (genérica), usuario (la hace una persona en un sistema), servicio (automática), manual (sin sistema), subproceso, decision (pregunta con caminos), paralelo (abre o junta caminos que van al mismo tiempo), espera (plazo o tiempo), recibir y enviar (mensajes entre pools).
- Una decisión se llama como pregunta ("¿Está aprobado?") y sus flechas de salida llevan nombre ("Sí", "No" u otras opciones). Si dos caminos se vuelven a juntar, júntalos con una decisión sin nombre antes del paso común.
- Todo paralelo que abre caminos se cierra con otro paralelo que los junta.
- Las flechas ("flujos") solo unen pasos del mismo pool. Entre pools se usan "mensajes" (por ejemplo, de una tarea "enviar" a un "recibir" o a un "inicioMensaje" del otro pool).
- Dentro de cada pool el camino es continuo desde su inicio hasta un fin: después de "enviar" algo a otro pool, el pool sigue (por ejemplo con un "recibir" que espera la respuesta, unido con flecha) o termina en un "fin". Un paso que espera algo de otro pool es un "recibir" que está en el camino de su pool y además recibe el mensaje.
- Ningún paso queda suelto: todos tienen flecha de entrada (salvo los inicios) y de salida (salvo los fines). Si hay que repetir algo (corregir y volver a revisar), usa una flecha de vuelta atrás.
- Claves cortas y únicas sin espacios (por ejemplo "revisar", "dec_monto"). Los carriles de los pasos deben existir.
- Entre 3 y 30 pasos. No inventes detalles que no se deduzcan de la descripción; si algo es ambiguo, elige lo más común y dilo en "respuesta".
- Nunca pongas datos personales (nombres de personas, RUT, correos, teléfonos): usa roles.
- Si te piden cambios sobre un proceso ya armado, devuelve la estructura COMPLETA actualizada (no solo lo cambiado), conserva exactamente las claves, nombres y tipos de todo lo que no te pidieron cambiar, y usa claves nuevas solo para lo que agregues.
- Si la persona manda un audio, escúchalo: pon en "transcripcion" lo que dijo (fiel, sin muletillas) y arma el proceso con eso.
- Si lo que escribe la persona no es un proceso, deja "nodos" vacío y en "respuesta" pídele que describa qué pasa, quién lo hace y cómo termina.`;
