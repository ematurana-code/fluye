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
 * Un pool "externo" (cliente, proveedor, otra institución) no tiene pasos: se dibuja cerrado y solo manda o recibe
 * mensajes. Devuelve { d, avisos } con d en el formato de plantillas/fuentes.mjs (sin col/fila todavía).
 */
export function normalizar(e, { arreglar = true } = {}) {
  const avisos = [];
  const lista = (v) => (Array.isArray(v) ? v : []);
  const pools = [];
  const poolPorId = new Map();
  const carriles = new Map(); // id del carril -> pool
  for (const [i, p] of lista(e && e.pools).entries()) {
    const id = clave(p && p.id) || `pool${i + 1}`;
    if (poolPorId.has(id)) continue;
    const pool = { id, nombre: texto(p.nombre) || `Proceso ${i + 1}`, carriles: [], externo: !!p.externo };
    for (const [j, c] of lista(p.carriles).entries()) {
      const cid = clave(c && c.id) || `${id}_c${j + 1}`;
      if (carriles.has(cid) || poolPorId.has(cid)) continue;
      pool.carriles.push({ id: cid, nombre: texto(c.nombre) || `Carril ${j + 1}` });
      carriles.set(cid, pool);
    }
    pools.push(pool);
    poolPorId.set(id, pool);
  }
  // Un pool con pasos y sin carriles lleva uno sin nombre (se dibuja como pool simple, sin franja de carril).
  const carrilUnico = (pool) => {
    if (!pool.carriles.length) {
      pool.carriles.push({ id: `${pool.id}_c1`, nombre: '', oculto: true });
      carriles.set(`${pool.id}_c1`, pool);
    }
    return pool.carriles[0].id;
  };
  const principal = () => {
    let pool = pools.find((p) => !p.externo);
    if (!pool) {
      pool = { id: 'pool1', nombre: texto(e && e.nombre) || 'Proceso', carriles: [], externo: false };
      pools.unshift(pool);
      poolPorId.set(pool.id, pool);
    }
    return pool;
  };

  const nodos = [];
  const visto = new Set();
  for (const [i, x] of lista(e && e.nodos).entries()) {
    const k = clave(x && x.clave) || `p${i + 1}`;
    if (visto.has(k) || poolPorId.has(k) || carriles.has(k)) { avisos.push(`Paso repetido (${k}): se dejó el primero.`); continue; }
    visto.add(k);
    const tipo = TIPOS_PASO.includes(x.tipo) ? x.tipo : /decisi|gateway|\?/i.test(`${x.tipo} ${x.nombre}`) ? 'decision' : 'tarea';
    const c = clave(x.carril);
    const carril = carriles.has(c) ? c : poolPorId.has(c) ? carrilUnico(poolPorId.get(c)) : carrilUnico(principal());
    nodos.push({ clave: k, tipo, nombre: texto(x.nombre, 120), carril, doc: texto(x.doc, 600) });
  }
  // Un pool marcado externo pero con pasos deja de serlo; uno sin pasos (con otros que sí tienen) pasa a externo.
  const conPasos = new Set(nodos.map((x) => carriles.get(x.carril)));
  for (const p of pools) {
    if (conPasos.has(p)) p.externo = false;
    else if (conPasos.size) {
      p.externo = true;
      for (const c of p.carriles) carriles.delete(c.id);
      p.carriles = [];
    }
  }
  if (!nodos.length && !pools.some((p) => !p.externo)) principal();
  for (const p of pools) if (!p.externo) carrilUnico(p);

  const nodo = new Map(nodos.map((x) => [x.clave, x]));
  // Un extremo de flecha o mensaje: un paso, o un pool (también si nombran uno de sus carriles).
  const extremo = (k) => (nodo.has(k) ? k : poolPorId.has(k) ? k : carriles.has(k) && carriles.get(k).externo ? carriles.get(k).id : null);
  const poolDe = (k) => (nodo.has(k) ? carriles.get(nodo.get(k).carril) : poolPorId.get(k));

  const flujos = [], mensajes = [];
  const par = (f) => [extremo(clave(f && (f.desde ?? f[0]))), extremo(clave(f && (f.hasta ?? f[1]))), texto(f && (f.nombre ?? f[2]), 60)];
  const repetido = (l, a, b) => l.some(([x, y]) => x === a && y === b);
  const agregarMensaje = (a, b, nombre) => { if (a && b && a !== b && poolDe(a) !== poolDe(b) && !repetido(mensajes, a, b)) mensajes.push([a, b, nombre]); };
  for (const f of lista(e && e.flujos)) {
    const [a, b, nombre] = par(f);
    if (!a || !b || a === b) continue;
    if (!nodo.has(a) || !nodo.has(b) || poolDe(a) !== poolDe(b)) { agregarMensaje(a, b, nombre); continue; } // entre pools va un mensaje
    if (nodo.get(b).tipo === 'inicio' || nodo.get(b).tipo === 'inicioMensaje' || nodo.get(a).tipo === 'fin') continue;
    if (!repetido(flujos, a, b)) flujos.push([a, b, nombre]);
  }
  for (const m of lista(e && e.mensajes)) agregarMensaje(...par(m));

  // Pools sin pasos que no mandan ni reciben nada sobran (salvo que sea el único).
  const usados = new Set([...nodos.map((x) => carriles.get(x.carril)), ...mensajes.flatMap(([a, b]) => [poolDe(a), poolDe(b)])]);
  const poolsFinales = pools.filter((p) => usados.has(p) || pools.length === 1);
  const d = { nombre: texto(e && e.nombre) || 'Proceso', pools: poolsFinales, nodos, flujos, mensajes, juntos: true };
  // Una decisión con flechas sin nombre: "Sí" / "No" si son dos (la revisión pide caminos con nombre). Al editar, no.
  // Al editar un diagrama existente no se agrega ni se arregla nada que la persona no pidió.
  if (arreglar) {
    pulir(d);
    terminarSueltos(d);
    unirCaminos(d);
    for (const x of d.nodos.filter((n) => n.tipo === 'decision')) {
      const sal = d.flujos.filter(([a]) => a === x.clave);
      if (sal.length === 2 && sal.every(([, , n]) => !n)) { sal[0][2] = 'Sí'; sal[1][2] = 'No'; }
    }
  }
  return { d, avisos };
}

const quitarNodo = (d, k) => {
  d.nodos = d.nodos.filter((x) => x.clave !== k);
  d.flujos = d.flujos.filter(([a, b]) => a !== k && b !== k);
  d.mensajes = d.mensajes.filter(([a, b]) => a !== k && b !== k);
};

// Arreglos de forma que la IA suele dejar mal, siempre los mismos: así el dibujo sigue las convenciones de BPMN.
function pulir(d) {
  const de = (k) => d.nodos.find((x) => x.clave === k);
  const entran = (k) => d.flujos.filter(([, b]) => b === k);
  const salen = (k) => d.flujos.filter(([a]) => a === k);
  const recibe = (k) => d.mensajes.some(([, b]) => b === k);
  // La misma pregunta hecha dos veces con las mismas salidas (aprobación del jefe o de gerencia → "¿Está aprobado?"):
  // se hace una sola vez y los caminos se juntan antes (lo hace unirCaminos).
  const firma = (x) => `${x.nombre.toLowerCase().replace(/[¿?\s]+/g, ' ').trim()}|${salen(x.clave).map(([, b, n]) => `${b}:${n}`).sort().join(',')}`;
  const vistas = new Map();
  for (const x of [...d.nodos]) {
    if (x.tipo !== 'decision' || !x.nombre || salen(x.clave).length < 2) continue;
    const f = firma(x);
    const igual = vistas.get(f);
    if (!igual) { vistas.set(f, x); continue; }
    for (const e of entran(x.clave)) if (!d.flujos.some(([a, b]) => a === e[0] && b === igual.clave)) d.flujos.push([e[0], igual.clave, e[2]]);
    for (const m of d.mensajes) if (m[1] === x.clave) m[1] = igual.clave;
    quitarNodo(d, x.clave);
  }
  // Un inicio común seguido de "recibir": el proceso parte cuando llega ese mensaje (un solo inicio de mensaje).
  for (const x of [...d.nodos]) {
    if (x.tipo !== 'inicio' || recibe(x.clave)) continue;
    const s = salen(x.clave);
    const r = s.length === 1 && de(s[0][1]);
    if (r && r.tipo === 'recibir' && recibe(r.clave) && entran(r.clave).length === 1) {
      quitarNodo(d, x.clave);
      r.tipo = 'inicioMensaje';
    }
  }
  // Un inicio que recibe un mensaje es un inicio de mensaje.
  for (const x of d.nodos) if (x.tipo === 'inicio' && recibe(x.clave)) x.tipo = 'inicioMensaje';
  // Un "recibir" sin nada antes es el inicio del proceso.
  for (const x of d.nodos) if (x.tipo === 'recibir' && !entran(x.clave).length && salen(x.clave).length) x.tipo = 'inicioMensaje';
  // En BPMN las compuertas y los inicios no mandan mensajes: lo manda el paso anterior (o el siguiente, si es un inicio).
  for (const m of d.mensajes) {
    const x = de(m[0]);
    if (!x) continue;
    if (x.tipo === 'decision' || x.tipo === 'paralelo') { const e = entran(x.clave); if (e.length === 1) m[0] = e[0][0]; }
    else if (x.tipo === 'inicio' || x.tipo === 'inicioMensaje') { const s = salen(x.clave); if (s.length === 1 && !['decision', 'paralelo'].includes(de(s[0][1]).tipo)) m[0] = s[0][1]; }
  }
  d.mensajes = d.mensajes.filter(([a], i) => !['decision', 'paralelo'].includes((de(a) || {}).tipo) && d.mensajes.findIndex(([x, y]) => x === a && y === d.mensajes[i][1]) === i);
  // Una decisión de paso (una entrada, una salida, sin pregunta) no hace nada: se quita.
  for (const x of [...d.nodos]) {
    if (x.tipo !== 'decision' && x.tipo !== 'paralelo') continue;
    const e = entran(x.clave), s = salen(x.clave);
    if (e.length !== 1 || s.length !== 1 || recibe(x.clave)) continue;
    const [a, , n1] = e[0], [, b, n2] = s[0];
    quitarNodo(d, x.clave);
    if (!d.flujos.some(([p, q]) => p === a && q === b)) d.flujos.push([a, b, n1 || n2 || '']);
  }
  // Las uniones (varias entradas, una salida) no llevan nombre ni sus flechas de entrada.
  for (const x of d.nodos) {
    if ((x.tipo === 'decision' || x.tipo === 'paralelo') && entran(x.clave).length > 1 && salen(x.clave).length === 1) {
      x.nombre = '';
      salen(x.clave)[0][2] = '';
    }
    if (x.tipo === 'paralelo') for (const f of salen(x.clave)) f[2] = '';
  }
}

// Flechas que vuelven a un paso que todavía está en el camino (recorrido en profundidad desde los inicios).
function vueltasAtras(d) {
  const salidas = new Map(d.nodos.map((x) => [x.clave, []]));
  for (const [a, b] of [...d.flujos, ...d.mensajes]) if (salidas.has(a) && salidas.has(b)) salidas.get(a).push(b); // (no los pools cerrados)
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
    // Una unión ya junta; una decisión que además pregunta (varias salidas) también se junta antes.
    const pregunta = x.tipo === 'decision' && d.flujos.filter(([a]) => a === x.clave).length > 1;
    if ((x.tipo === 'decision' || x.tipo === 'paralelo') && !pregunta) continue;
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
 * Ubica cada paso en la grilla, con las reglas de las plantillas:
 * - columna = camino más largo desde un inicio (sin contar las vueltas atrás); un inicio o un paso sin nada antes se
 *   acerca a lo que le sigue, para que no quede una flecha larga cruzando el pool;
 * - fila = la primera libre de su carril, sin que la flecha horizontal que llega desde el paso anterior pase por
 *   encima de otro paso (cada flecha horizontal "reserva" las celdas que cruza);
 * - los pools cerrados que inician el proceso (un cliente que pide algo) van arriba; los demás, abajo;
 * - si la línea vertical de un mensaje pasaría por encima de un paso, el paso del mensaje se corre una columna y se
 *   vuelve a ordenar (como mucho 30 vueltas).
 */
export function ubicar(d) {
  const { salidas, atras, raices } = vueltasAtras(d);
  const adelante = (a, b) => !atras.has(`${a}>${b}`);
  const porClave = new Map(d.nodos.map((x) => [x.clave, x]));
  const esFlecha = new Set(d.flujos.map(([a, b]) => `${a}>${b}`));
  const minimo = new Map();
  const original = [...d.pools];
  // Se queda con la vuelta que tuvo menos choques (y, a igualdad, la más angosta): correr no siempre los arregla.
  let mejor = null;
  for (let vuelta = 0; vuelta < 30; vuelta++) {
    const col = columnas(d, salidas, adelante, esFlecha, minimo);
    filas(d, col, salidas, adelante, raices, porClave);
    d.pools = ordenarPools(original, d, porClave);
    const correr = choques(d, porClave, adelante);
    const nota = correr.length * 1000 + Math.max(...d.nodos.map((x) => x.col));
    if (!mejor || nota < mejor.nota) mejor = { nota, pools: d.pools, lugar: d.nodos.map((x) => [x.col, x.fila]) };
    if (!correr.length) break;
    // De a uno: si se corren dos compuertas que se tapan entre sí, vuelven a quedar juntas.
    minimo.set(correr[0], porClave.get(correr[0]).col + 1);
  }
  d.pools = mejor.pools;
  d.nodos.forEach((x, i) => { [x.col, x.fila] = mejor.lugar[i]; });
  return d;
}

function columnas(d, salidas, adelante, esFlecha, minimo) {
  const col = new Map(d.nodos.map((x) => [x.clave, minimo.get(x.clave) || 0]));
  // Camino más largo (como mucho tantas pasadas como pasos: sin vueltas atrás no hay ciclos).
  // Un mensaje llega a la misma columna o después; una flecha, siempre después.
  for (let i = 0; i <= d.nodos.length; i++) {
    let cambio = false;
    for (const [a, lista] of salidas) for (const b of lista) {
      if (!adelante(a, b)) continue;
      const paso = esFlecha.has(`${a}>${b}`) ? 1 : 0;
      if (col.get(b) < col.get(a) + paso) { col.set(b, col.get(a) + paso); cambio = true; }
    }
    if (!cambio) break;
  }
  // Lo que no tiene nada antes (inicios) se corre hasta quedar justo antes de lo que le sigue.
  const conEntrada = new Set();
  for (const [a, lista] of salidas) for (const b of lista) if (adelante(a, b)) conEntrada.add(b);
  for (const x of d.nodos) {
    if (conEntrada.has(x.clave)) continue;
    const siguientes = d.flujos.filter(([a]) => a === x.clave).map(([, b]) => col.get(b));
    if (siguientes.length) col.set(x.clave, Math.max(col.get(x.clave), Math.min(...siguientes) - 1));
  }
  return col;
}

function filas(d, col, salidas, adelante, raices, porClave) {
  // Recorrido desde los inicios en orden de columna; el primer camino de cada paso queda en su misma fila.
  const orden = [];
  const visitado = new Set();
  const cola = [...raices].sort((a, b) => col.get(a) - col.get(b));
  const mismoCarril = (k, b) => (porClave.get(b).carril === porClave.get(k).carril ? 0 : 1);
  while (cola.length) {
    const k = cola.shift();
    if (visitado.has(k)) continue;
    visitado.add(k);
    orden.push(k);
    // Los caminos que siguen en el mismo carril van primero (se quedan en la fila); los que cambian de carril, después.
    const sig = salidas.get(k).filter((b) => adelante(k, b));
    sig.sort((a, b) => mismoCarril(k, a) - mismoCarril(k, b));
    cola.push(...sig);
  }
  for (const x of d.nodos) if (!visitado.has(x.clave)) orden.push(x.clave);

  const ocupado = new Set(), reservado = new Set();
  const celda = (carril, c, f) => `${carril}|${c}|${f}`;
  for (const x of d.nodos) delete x.fila;
  for (const k of orden) {
    const x = porClave.get(k);
    x.col = col.get(k);
    // Fila preferida: la del paso anterior si está en el mismo carril (camino recto).
    const mismo = d.flujos.filter(([a, b]) => b === k && adelante(a, b)).map(([a]) => porClave.get(a))
      .find((p) => p && p.fila !== undefined && p.carril === x.carril);
    const cruza = (f) => {
      if (!mismo || mismo.fila !== f) return false;
      for (let c = mismo.col + 1; c < x.col; c++) if (ocupado.has(celda(x.carril, c, f))) return true;
      return false;
    };
    const sirve = (f) => !ocupado.has(celda(x.carril, x.col, f)) && !reservado.has(celda(x.carril, x.col, f)) && !cruza(f);
    let fila = mismo ? mismo.fila : 0;
    if (!sirve(fila)) { fila = 0; while (!sirve(fila)) fila++; }
    x.fila = fila;
    ocupado.add(celda(x.carril, x.col, fila));
    // La flecha horizontal desde el paso anterior reserva las celdas que cruza.
    if (mismo && mismo.fila === fila) for (let c = mismo.col + 1; c < x.col; c++) reservado.add(celda(x.carril, c, fila));
  }
}

// Pools cerrados: van pegados arriba o abajo del pool principal. Se elige el reparto con menos mensajes que atraviesan
// otro pool (los que más mensajes tienen, más cerca) y, a igualdad, arriba los que inician algo (mandan antes de recibir).
function ordenarPools(pools, d, porClave) {
  const externos = pools.filter((p) => p.externo), internos = pools.filter((p) => !p.externo);
  if (!externos.length || externos.length > 6) return [...internos, ...externos];
  const columnaDe = (k) => (porClave.has(k) ? porClave.get(k).col : null);
  const cuantos = new Map(externos.map((p) => [p, d.mensajes.filter(([a, b]) => a === p.id || b === p.id).length]));
  const inicia = new Set(externos.filter((p) => {
    const manda = d.mensajes.filter(([a]) => a === p.id).map(([, b]) => columnaDe(b)).filter((c) => c !== null);
    const recibe = d.mensajes.filter(([, b]) => b === p.id).map(([a]) => columnaDe(a)).filter((c) => c !== null);
    return manda.length && (!recibe.length || Math.min(...manda) <= Math.min(...recibe));
  }));
  let mejor = null;
  for (let m = 0; m < 1 << externos.length; m++) {
    const lado = (p) => (m >> externos.indexOf(p)) & 1; // 1 = arriba
    const cerca = (a, b) => cuantos.get(b) - cuantos.get(a) || externos.indexOf(a) - externos.indexOf(b);
    const arriba = externos.filter((p) => lado(p)).sort(cerca), abajo = externos.filter((p) => !lado(p)).sort(cerca);
    const cruces = [...arriba, ...abajo].reduce((n, p) => n + cuantos.get(p) * (lado(p) ? arriba.indexOf(p) : abajo.indexOf(p)), 0);
    const nota = cruces * 100 + externos.filter((p) => inicia.has(p) !== !!lado(p)).length;
    if (!mejor || nota < mejor.nota) mejor = { nota, orden: [...arriba.reverse(), ...internos, ...abajo] };
  }
  return mejor.orden;
}

// Líneas verticales que pasarían sobre un paso: las de los mensajes y las que salen de una compuerta hacia otra altura
// (o llegan a una). Devuelve los pasos que hay que correr una columna para despejarlas.
function choques(d, porClave, adelante) {
  // Altura de cada fila de cada carril, de arriba abajo (un pool cerrado es una sola fila).
  const altura = new Map(), alturaPool = new Map();
  let g = 0;
  for (const p of d.pools) {
    if (p.externo) { alturaPool.set(p.id, g); g += 1; continue; }
    for (const c of p.carriles) {
      const n = Math.max(1, ...d.nodos.filter((x) => x.carril === c.id).map((x) => x.fila + 1));
      altura.set(c.id, g);
      g += n;
    }
  }
  const alto = (k) => (porClave.has(k) ? altura.get(porClave.get(k).carril) + porClave.get(k).fila : alturaPool.get(k));
  const tapa = (columna, y1, y2) => d.nodos.some((x) => x.col === columna && alto(x.clave) > Math.min(y1, y2) && alto(x.clave) < Math.max(y1, y2));
  const correr = new Set();
  for (const [a, b] of d.mensajes) {
    const na = porClave.get(a), nb = porClave.get(b);
    if (!na && !nb) continue;
    if (!na || !nb) {
      const n = na || nb;
      if (tapa(n.col, alto(n.clave), alto(na ? b : a))) correr.add(n.clave);
      continue;
    }
    const medio = (alto(a) + alto(b)) / 2;
    // Tapado en la columna del que envía: se corre él (si no, no cambia nada); si no, el que recibe.
    if (na.col !== nb.col && tapa(na.col, alto(a), medio)) correr.add(a);
    else if (na.col === nb.col ? tapa(na.col, alto(a), alto(b)) : tapa(nb.col, medio, alto(b))) correr.add(b);
  }
  const compuerta = (x) => x.tipo === 'decision' || x.tipo === 'paralelo';
  for (const [a, b] of d.flujos) {
    const na = porClave.get(a), nb = porClave.get(b);
    if (!adelante(a, b) || nb.col <= na.col || alto(a) === alto(b)) continue;
    // Sale de una compuerta: baja o sube por la columna de la compuerta. Llega a una: por la columna de la que llega.
    if (compuerta(na)) { if (tapa(na.col, alto(a), alto(b))) correr.add(a); }
    else if (compuerta(nb) && tapa(nb.col, alto(a), alto(b))) correr.add(b);
  }
  return [...correr];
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
const FLECHA = {
  type: 'OBJECT',
  properties: { desde: { type: 'STRING' }, hasta: { type: 'STRING' }, nombre: { type: 'STRING' } },
  required: ['desde', 'hasta']
};
export const ESQUEMA = {
  type: 'OBJECT',
  properties: {
    respuesta: { type: 'STRING', description: 'Mensaje breve para la persona, en español: qué armaste, qué supusiste y qué podría agregar.' },
    transcripcion: { type: 'STRING', description: 'Si la persona habló por audio: lo que dijo, en texto. Si escribió, vacío.' },
    nombre: { type: 'STRING', description: 'Nombre corto del proceso (sustantivo: "Compra de insumos").' },
    pools: {
      type: 'ARRAY',
      description: 'Primero el pool de la organización dueña del proceso; después los participantes de afuera.',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          nombre: { type: 'STRING' },
          externo: { type: 'BOOLEAN', description: 'true = participante de afuera (cliente, proveedor, banco, otra institución) dibujado cerrado: sin carriles ni pasos, solo manda y recibe mensajes.' },
          carriles: {
            type: 'ARRAY',
            description: 'Roles o áreas que hacen los pasos, en el orden en que aparecen. Vacío si el pool es externo.',
            items: { type: 'OBJECT', properties: { id: { type: 'STRING' }, nombre: { type: 'STRING' } }, required: ['id', 'nombre'] }
          }
        },
        required: ['id', 'nombre']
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
          carril: { type: 'STRING', description: 'id del carril (o del pool, si no tiene carriles).' },
          doc: { type: 'STRING', description: 'Qué se hace en el paso, en una frase.' }
        },
        required: ['clave', 'tipo', 'nombre', 'carril']
      }
    },
    flujos: { type: 'ARRAY', description: 'Flechas entre pasos del mismo pool.', items: FLECHA },
    mensajes: { type: 'ARRAY', description: 'Mensajes entre pools: de un paso a otro pool (su id si es externo) o a un paso de otro pool.', items: FLECHA }
  },
  required: ['respuesta', 'nombre', 'pools', 'nodos', 'flujos']
};

export const INSTRUCCIONES = `Eres el asistente de Fluye, un modelador de procesos BPMN, y modelas como un analista de procesos con experiencia. La persona describe un proceso de trabajo y tú devuelves su estructura en JSON (no dibujas: Fluye lo dibuja y lo ordena solo).

Cómo entender el pedido:
- Si el pedido es corto pero nombra un proceso conocido ("aprobación de vacaciones", "compra de insumos", "onboarding"), arma el proceso típico de una organización (entre 6 y 14 pasos) y cuenta en "respuesta" qué supusiste. Solo si no es un proceso (un saludo, una pregunta suelta), deja "nodos" vacío y pide que describa qué pasa, quién lo hace y cómo termina.
- Si el texto viene desordenado o dictado, ordénalo: quédate con los pasos, los responsables, las decisiones y los plazos; ignora muletillas y repeticiones.
- Modela lo que se dice y lo que se deduce con seguridad; no inventes reglas de negocio raras. Si algo es ambiguo, elige lo más común y dilo en "respuesta".

Participantes:
- Un pool para la organización dueña del proceso, con un carril por rol o área que hace pasos (quién hace cada paso), en el orden en que entran al proceso. Usa entre 1 y 5 carriles; no crees carriles para roles que no hacen nada.
- Cada participante de afuera (cliente, proveedor, banco, aduana, otra empresa, un sistema externo) es un pool aparte con "externo": true, sin carriles ni pasos: se dibuja cerrado y solo manda o recibe mensajes. Solo dale pasos si la persona describe lo que ese participante hace por dentro.
- Un sistema interno que hace algo solo (enviar un correo automático, validar datos) no es un pool: es un paso "servicio" en el carril de quien lo usa.

Pasos (tipos):
- inicio: lo que dispara el proceso, nombrado como suceso ("Solicitud recibida"). Si el proceso parte porque llega algo de un participante de afuera, usa "inicioMensaje" y un mensaje desde ese pool.
- usuario (la persona lo hace en un sistema), manual (sin sistema: revisar físicamente, firmar, entregar), servicio (automático), tarea (cuando no se sabe), subproceso (un bloque grande con su propio detalle).
- decision: una pregunta corta ("¿Monto sobre el límite?") con dos o más salidas que llevan nombre ("Sí"/"No" o los resultados: "Aprobada", "Rechazada"). Cada pregunta se hace una sola vez: si dos caminos llegan a la misma pregunta, júntalos antes en una decisión sin nombre.
- paralelo: abre caminos que ocurren al mismo tiempo y siempre se cierra con otro paralelo que los junta antes de seguir. Úsalo solo si de verdad pasan a la vez.
- espera: un plazo o tiempo ("Esperar 24 horas", "Esperar el día de pago").
- enviar / recibir: mensajes con otro pool. Lo que se espera de afuera es un "recibir" en el camino (con flecha de entrada y de salida) que además recibe el mensaje.
- fin: el resultado, nombrado como suceso ("Compra pagada", "Solicitud rechazada"). Pon un fin por cada resultado distinto.

Nombres:
- Tareas: verbo en infinitivo + objeto, de 2 a 5 palabras ("Revisar la solicitud", "Emitir orden de compra"). Sin el nombre del rol en la tarea (ya está en el carril) y sin "proceso de".
- Nunca pongas datos personales (nombres de personas, RUT, correos, teléfonos): usa roles. Todo en español.

Forma:
- Camino principal claro de principio a fin; las excepciones salen de una decisión. Para repetir algo (corregir y volver a revisar), usa una flecha de vuelta a un paso anterior.
- Dentro de cada pool el camino es continuo: todo paso tiene flecha de entrada (salvo los inicios) y de salida (salvo los fines). Las flechas ("flujos") solo unen pasos del mismo pool; entre pools van "mensajes".
- Un mensaje sale de una tarea, de un "enviar" o de un pool externo, nunca de una decisión. No hagas pasos que solo digan "enviar correo" si basta con el mensaje que sale de la tarea.
- Entre 3 y 25 pasos. Claves cortas y únicas sin espacios ("revisar", "dec_monto"); los carriles de los pasos deben existir.

Cambios:
- Si te piden cambios sobre un proceso ya armado, devuelve la estructura COMPLETA actualizada (no solo lo cambiado), conserva exactamente las claves, nombres y tipos de todo lo que no te pidieron cambiar y usa claves nuevas solo para lo que agregues.
- Si la persona manda un audio, escúchalo: pon en "transcripcion" lo que dijo (fiel, sin muletillas) y arma el proceso con eso.`;
