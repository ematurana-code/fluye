// Arma un .bpmn desde una descripción (pools, carriles, pasos en una grilla de columnas y filas, flechas y mensajes).
// Lo usan las plantillas (plantillas/fuentes.mjs) y el asistente "Crear con IA" de la app. Sin dependencias: corre en
// Node y en el navegador.

// ---------------------------------------------------------------- de la descripción al .bpmn

export const TIPOS = {
  inicio: ['startEvent'], inicioMensaje: ['startEvent', 'message'], espera: ['intermediateCatchEvent', 'timer'],
  recibir: ['intermediateCatchEvent', 'message'], enviar: ['intermediateThrowEvent', 'message'], fin: ['endEvent'],
  tarea: ['task'], usuario: ['userTask'], servicio: ['serviceTask'], manual: ['manualTask'], subproceso: ['subProcess'],
  decision: ['exclusiveGateway'], paralelo: ['parallelGateway']
};
const TAMANO = (tipo) => (/Event$/.test(TIPOS[tipo][0]) ? [36, 36] : /Gateway$/.test(TIPOS[tipo][0]) ? [46, 46] : [120, 64]);
const X0 = 80, Y0 = 60, CAB = 30, MARGEN = 70, COLUMNA = 170, FILA = 120, ENTRE_POOLS = 90, FIN = 110, CERRADO = 60, MARGEN_MENSAJE = 50;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * Convierte una plantilla en .bpmn (las flechas van rectas: Fluye las traza al crear las plantillas).
 * Un pool con `externo` se dibuja cerrado (sin proceso ni pasos: un cliente, un proveedor) y recibe o manda mensajes
 * con su id; un carril con `oculto` no se dibuja (pool de un solo carril, sin franja). Con `juntos` en el diagrama, los
 * pools van pegados uno bajo otro, como un solo bloque (así arma "Crear con IA"; las plantillas los separan).
 */
export function xmlPlantilla(p) {
  const pre = p.id.replace(/[^a-z0-9]/gi, '_');
  const id = (k) => `${pre}_${k}`;
  const vistos = new Set();
  let raices = '', planos = '';
  p.diagramas.forEach((d, i) => {
    const carrilDe = new Map(), poolDeCarril = new Map(), nodo = new Map(), poolPorId = new Map(d.pools.map((pl) => [pl.id, pl]));
    for (const pool of d.pools) for (const c of pool.carriles) { carrilDe.set(c.id, c); poolDeCarril.set(c.id, pool); }
    const visibles = (pool) => pool.carriles.filter((c) => !c.oculto);
    for (const x of d.nodos) {
      if (vistos.has(x.clave)) throw new Error(`${p.id}: clave repetida ${x.clave}`);
      if (!carrilDe.has(x.carril)) throw new Error(`${p.id}: carril ${x.carril} no existe`);
      vistos.add(x.clave);
      nodo.set(x.clave, x);
    }
    // Geometría: filas por carril, alto de carriles y pools, ancho común.
    const maxCol = Math.max(...d.nodos.map((x) => x.col));
    const ancho = 2 * CAB + MARGEN + maxCol * COLUMNA + FIN;
    let y = Y0;
    const caja = new Map();
    for (const pool of d.pools) {
      const y0 = y;
      if (pool.externo) y += CERRADO;
      // Pools pegados: el pool con pasos deja un margen junto al pool de arriba y al de abajo para el nombre de los mensajes.
      const k = d.pools.indexOf(pool), lista = pool.externo ? [] : pool.carriles;
      for (const c of lista) {
        const filas = Math.max(1, ...d.nodos.filter((x) => x.carril === c.id).map((x) => x.fila + 1));
        const pad = d.juntos && c === lista[0] && k > 0 ? MARGEN_MENSAJE : 0;
        const alto = FILA * filas + 30 + pad + (d.juntos && c === lista[lista.length - 1] && k < d.pools.length - 1 ? MARGEN_MENSAJE : 0);
        caja.set(c.id, { x: X0 + CAB, y, width: ancho - CAB, height: alto, pad });
        y += alto;
      }
      caja.set('pool:' + pool.id, { x: X0, y: y0, width: ancho, height: y - y0 });
      y += d.juntos ? 0 : ENTRE_POOLS;
    }
    const centro = (x) => {
      const c = caja.get(x.carril);
      return { cx: X0 + 2 * CAB + MARGEN + x.col * COLUMNA, cy: c.y + 15 + (c.pad || 0) + FILA / 2 + x.fila * FILA };
    };
    const poolDe = (k) => {
      const x = nodo.get(k);
      if (!x && poolPorId.has(k) && poolPorId.get(k).externo) return poolPorId.get(k);
      if (!x) throw new Error(`${p.id}: no existe el nodo ${k}`);
      return poolDeCarril.get(x.carril);
    };
    // Un mensaje a un pool cerrado apunta al pool; el resto, al paso.
    const ref = (k) => (nodo.has(k) ? id(k) : id('pool_' + k));

    // Semántica
    const colab = id(`colab${i}`);
    raices += `<bpmn:collaboration id="${colab}">`;
    for (const pool of d.pools) raices += `<bpmn:participant id="${id('pool_' + pool.id)}" name="${esc(pool.nombre)}"${pool.externo ? '' : ` processRef="${id('proceso_' + pool.id)}"`}/>`;
    (d.mensajes || []).forEach(([a, b, nombre], k) => {
      poolDe(a); poolDe(b);
      raices += `<bpmn:messageFlow id="${id(`m${i}_${k}`)}" sourceRef="${ref(a)}" targetRef="${ref(b)}"${nombre ? ` name="${esc(nombre)}"` : ''}/>`;
    });
    raices += '</bpmn:collaboration>';
    const flujos = d.flujos.map(([a, b, nombre], k) => {
      if (poolDe(a) !== poolDe(b)) throw new Error(`${p.id}: la flecha ${a}→${b} cruza pools (usa un mensaje)`);
      return { id: id(`f${i}_${k}`), a, b, nombre, pool: poolDe(a) };
    });
    for (const pool of d.pools) {
      if (pool.externo) continue;
      raices += `<bpmn:process id="${id('proceso_' + pool.id)}" isExecutable="false">`;
      if (visibles(pool).length) {
        raices += `<bpmn:laneSet id="${id('carriles_' + pool.id)}">`;
        for (const c of visibles(pool)) {
          raices += `<bpmn:lane id="${id('carril_' + c.id)}" name="${esc(c.nombre)}">`;
          for (const x of d.nodos.filter((x) => x.carril === c.id)) raices += `<bpmn:flowNodeRef>${id(x.clave)}</bpmn:flowNodeRef>`;
          raices += '</bpmn:lane>';
        }
        raices += '</bpmn:laneSet>';
      }
      for (const x of d.nodos.filter((x) => poolDeCarril.get(x.carril) === pool)) {
        const [tag, def] = TIPOS[x.tipo];
        raices += `<bpmn:${tag} id="${id(x.clave)}"${x.nombre ? ` name="${esc(x.nombre)}"` : ''}>`;
        if (x.doc) raices += `<bpmn:documentation>${esc(x.doc)}</bpmn:documentation>`;
        if (def) raices += `<bpmn:${def}EventDefinition id="${id(x.clave + '_def')}"/>`;
        raices += `</bpmn:${tag}>`;
      }
      for (const f of flujos.filter((f) => f.pool === pool)) {
        raices += `<bpmn:sequenceFlow id="${f.id}" sourceRef="${id(f.a)}" targetRef="${id(f.b)}"${f.nombre ? ` name="${esc(f.nombre)}"` : ''}/>`;
      }
      raices += '</bpmn:process>';
    }

    // Parte gráfica
    const forma = (ref, b, extra = '') => `<bpmndi:BPMNShape id="DI_${ref}" bpmnElement="${ref}"${extra}><dc:Bounds x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}"/></bpmndi:BPMNShape>`;
    let di = '';
    for (const pool of d.pools) {
      di += forma(id('pool_' + pool.id), caja.get('pool:' + pool.id), ' isHorizontal="true"');
      for (const c of pool.externo ? [] : visibles(pool)) di += forma(id('carril_' + c.id), caja.get(c.id), ' isHorizontal="true"');
    }
    for (const x of d.nodos) {
      const { cx, cy } = centro(x), [w, h] = TAMANO(x.tipo);
      di += forma(id(x.clave), { x: cx - w / 2, y: cy - h / 2, width: w, height: h }, x.tipo === 'subproceso' ? ' isExpanded="false"' : '');
    }
    // Extremo de una línea: el centro del paso, o el borde del pool cerrado frente al otro extremo.
    const punto = (k, otro) => {
      if (nodo.has(k)) return centro(nodo.get(k));
      const b = caja.get('pool:' + k), o = nodo.has(otro) ? centro(nodo.get(otro)) : { cx: b.x + b.width / 2, cy: b.y };
      return { cx: o.cx, cy: o.cy < b.y ? b.y : b.y + b.height };
    };
    const linea = (ref, a, b) => {
      const pa = punto(a, b), pb = punto(b, a);
      return `<bpmndi:BPMNEdge id="DI_${ref}" bpmnElement="${ref}"><di:waypoint x="${pa.cx}" y="${pa.cy}"/><di:waypoint x="${pb.cx}" y="${pb.cy}"/></bpmndi:BPMNEdge>`;
    };
    for (const f of flujos) di += linea(f.id, f.a, f.b);
    (d.mensajes || []).forEach(([a, b], k) => { di += linea(id(`m${i}_${k}`), a, b); });
    planos += `<bpmndi:BPMNDiagram id="${id(`diagrama${i}`)}" name="${esc(d.nombre)}"><bpmndi:BPMNPlane id="${id(`plano${i}`)}" bpmnElement="${colab}">${di}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="${id('definiciones')}" targetNamespace="http://fluye.app/bpmn" exporter="Fluye" exporterVersion="0.1.0">${raices}${planos}</bpmn:definitions>`;
}

