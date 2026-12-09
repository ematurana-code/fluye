// Una vuelta del asistente: pide la estructura a Gemini, la revisa y, si quedó algo suelto, le pide una corrección
// (una sola vez, para no gastar la cuota). Devuelve el .bpmn listo para abrir y la estructura para seguir conversando.
import { pedirEstructura } from './gemini.js';
import { armarBpmn, problemas } from './estructura.js';

// La estructura ya revisada, en el mismo formato que se le pide a la IA (para pedirle cambios después).
export function aEsquema(d) {
  // Un carril oculto (pool sin carriles) no se le muestra a la IA: sus pasos van en el pool.
  const oculto = new Map();
  for (const p of d.pools) for (const c of p.carriles) if (c.oculto) oculto.set(c.id, p.id);
  return {
    nombre: d.nombre,
    pools: d.pools.map((p) => ({ id: p.id, nombre: p.nombre, ...(p.externo ? { externo: true } : {}), carriles: p.carriles.filter((c) => !c.oculto).map(({ id, nombre }) => ({ id, nombre })) })),
    nodos: d.nodos.map(({ clave, tipo, nombre, carril, doc }) => ({ clave, tipo, nombre, carril: oculto.get(carril) || carril, ...(doc ? { doc } : {}) })),
    flujos: d.flujos.map(([desde, hasta, nombre]) => ({ desde, hasta, ...(nombre ? { nombre } : {}) })),
    mensajes: d.mensajes.map(([desde, hasta, nombre]) => ({ desde, hasta, ...(nombre ? { nombre } : {}) }))
  };
}

/**
 * historial: [{ rol: 'usuario' | 'ia', texto }] con el pedido nuevo al final. actual: lo armado antes (aEsquema) o null.
 * alAvanzar(texto): para mostrar en qué va.
 */
export async function conversar({ clave, historial, actual, editar = false, senal, fetchFn, alAvanzar = () => {} }) {
  alAvanzar('Pensando el proceso…');
  const r1 = await pedirEstructura(clave, historial, actual, { senal, fetchFn });
  let estructura = r1.estructura, modelo = r1.modelo;
  // Un mensaje de voz queda en el historial como su texto (el audio no se vuelve a mandar).
  const pedido = historial[historial.length - 1];
  const transcripcion = pedido && pedido.audio ? String(estructura.transcripcion || '').trim() : '';
  if (pedido && pedido.audio) { pedido.texto = transcripcion || 'Mensaje de voz.'; delete pedido.audio; }
  const opciones = { arreglar: !editar };
  let armado = armarBpmn(estructura, opciones);
  let faltas = armado.xml ? problemas(armado.d) : [];
  // Al editar no se pide una corrección aparte: se aplica lo que la persona pidió y la revisión rápida muestra el resto.
  if (armado.xml && faltas.length && !editar) {
    alAvanzar('Revisando que no quede nada suelto…');
    const correccion = `Revisé el proceso que armaste y tiene estos problemas:\n- ${faltas.join('\n- ')}\nCorrígelos y devuelve la estructura completa.`;
    try {
      const r2 = await pedirEstructura(clave, [...historial, { rol: 'ia', texto: JSON.stringify(estructura) }, { rol: 'usuario', texto: correccion }], null, { senal, fetchFn });
      const armado2 = armarBpmn(r2.estructura, opciones);
      const faltas2 = armado2.xml ? problemas(armado2.d) : null;
      if (faltas2 && faltas2.length < faltas.length) {
        estructura = { ...r2.estructura, respuesta: estructura.respuesta || r2.estructura.respuesta };
        armado = armado2; faltas = faltas2; modelo = r2.modelo;
      }
    } catch (e) {
      if (e.tipo === 'cancelado') throw e;
      // Si la corrección falla (cuota, red), queda la primera versión: la revisión rápida mostrará lo pendiente.
    }
  }
  return {
    xml: armado.xml,
    respuesta: String(estructura.respuesta || (armado.xml ? 'Listo, armé el proceso.' : 'No pude armar un proceso con eso.')).trim(),
    nombre: armado.d.nombre,
    estructura: armado.xml ? aEsquema(armado.d) : actual,
    pendientes: faltas,
    transcripcion,
    modelo,
    pasos: armado.d.nodos.length
  };
}
