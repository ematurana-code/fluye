// Traza las conexiones en ángulo recto (como Bizagi) y las recorta en el borde de cada figura.
import BaseLayouter from 'diagram-js/lib/layout/BaseLayouter.js';
import { connectRectangles, repairConnection, withoutRedundantPoints } from 'diagram-js/lib/layout/ManhattanLayout.js';
import { getMid, asTRBL } from 'diagram-js/lib/layout/LayoutUtil.js';
import CommandInterceptor from 'diagram-js/lib/command/CommandInterceptor.js';
import { esCompuerta, es } from '../tipos.js';

// Cuando una compuerta tiene dos o más caminos hacia el mismo lado (todos abajo o todos arriba, a la derecha), saldrían
// todos por la misma punta y se montarían: el más cercano sale por la derecha y baja a mitad de camino; los demás, por
// la punta. Lo mismo al revés para los caminos que llegan a una unión desde el mismo lado.
function masCercanoDelMismoLado(compuerta, otro, conexiones, extremo) {
  const c = getMid(compuerta), yo = getMid(otro);
  const lado = Math.sign(yo.y - c.y);
  const hermanos = conexiones
    .filter((x) => es(x, 'bpmn:SequenceFlow') && x[extremo])
    .map((x) => x[extremo])
    .filter((e) => {
      const m = getMid(e);
      const derecha = extremo === 'target' ? asTRBL(e).left >= asTRBL(compuerta).right - 5 : asTRBL(e).right <= asTRBL(compuerta).left + 5;
      return derecha && Math.abs(m.y - c.y) > 20 && Math.sign(m.y - c.y) === lado;
    });
  if (extremo === 'source' && esCompuerta(otro)) return false;
  if (hermanos.length < 2) return false;
  // Si además hay un camino recto (a la misma altura), la salida derecha ya está ocupada: todos por la punta.
  const recto = conexiones.some((x) => es(x, 'bpmn:SequenceFlow') && x[extremo] && Math.abs(getMid(x[extremo]).y - c.y) <= 20);
  if (recto) return false;
  // Si a una unión le llega además un camino que sale de otra compuerta, ese entra por la izquierda: los demás, por arriba.
  if (extremo === 'source' && hermanos.some((e) => esCompuerta(e))) return false;
  const distancia = (e) => Math.abs(getMid(e).y - c.y);
  return hermanos.every((e) => e === otro || distancia(e) > distancia(otro) || (distancia(e) === distancia(otro) && e.id > otro.id));
}

// Punto de un paso donde se apoya un mensaje: el centro, corrido a lo ancho si por ese lado (arriba o abajo) llegan o
// salen otros mensajes. Se ordenan por la posición del otro extremo, así no se cruzan entre ellos.
function puntoDeMensaje(conexion, figura, otro) {
  const centro = getMid(figura);
  if (es(figura, 'bpmn:Participant')) return centro;
  const lado = Math.sign(getMid(otro).y - centro.y);
  const otroExtremo = (c) => (c.source === figura ? c.target : c.source);
  const hermanos = [...(figura.incoming || []), ...(figura.outgoing || [])]
    .filter((c) => es(c, 'bpmn:MessageFlow') && otroExtremo(c) && Math.sign(getMid(otroExtremo(c)).y - centro.y) === lado)
    .sort((p, q) => getMid(otroExtremo(p)).x - getMid(otroExtremo(q)).x || (p.id < q.id ? -1 : 1));
  if (hermanos.length < 2) return centro;
  const paso = Math.min(16, (figura.width - 8) / hermanos.length);
  const i = hermanos.indexOf(conexion);
  if (i < 0) return centro;
  return { x: centro.x + (i - (hermanos.length - 1) / 2) * paso, y: centro.y };
}

// ¿Hay algún paso del mismo pool sobre la línea horizontal y, entre x1 y x2? (Si no, la vuelta atrás va directa.)
const tapado = (figura, x1, x2, y) => ((figura.parent && figura.parent.children) || []).some((h) => h !== figura && !h.waypoints && !h.labelTarget &&
  !es(h, 'bpmn:Lane') && !es(h, 'bpmn:Participant') && !String(h.type).startsWith('fluye:') && h.width && h.x < x2 && h.x + h.width > x1 && h.y < y && h.y + h.height > y);

// Lo mismo en vertical: ¿algún paso del mismo pool corta la línea x entre y1 e y2 (sin contar a `fuera`)?
const tapadoV = (figura, x, y1, y2, fuera = []) => ((figura.parent && figura.parent.children) || []).some((h) => h !== figura && !fuera.includes(h) &&
  !h.waypoints && !h.labelTarget && !es(h, 'bpmn:Lane') && !es(h, 'bpmn:Participant') && !String(h.type).startsWith('fluye:') && h.width &&
  h.x < x && h.x + h.width > x && h.y < Math.max(y1, y2) && h.y + h.height > Math.min(y1, y2));

// Salida de una compuerta hacia otra altura: primero vertical por su punta (v:h). Si esa columna la corta otro paso
// (por ejemplo, un paso agregado después en otro carril) y la salida derecha está libre, sale por la derecha y sube o
// baja en la columna del destino (h:v), siempre que ese camino tampoco choque.
function puntaTapada(origen, destino) {
  const o = getMid(origen), d = getMid(destino);
  if (!tapadoV(origen, o.x, o.y, d.y, [destino])) return false;
  const recto = (origen.outgoing || []).some((c) => c.target && c.target !== destino && es(c, 'bpmn:SequenceFlow') &&
    asTRBL(c.target).left >= asTRBL(origen).right - 5 && Math.abs(getMid(c.target).y - o.y) <= 20);
  if (recto) return false;
  return !tapado(origen, asTRBL(origen).right, d.x, o.y) && !tapadoV(destino, d.x, o.y, d.y, [origen]);
}

const mensajeAbajo = (f) => [...(f.incoming || []), ...(f.outgoing || [])].some((c) => es(c, 'bpmn:MessageFlow') &&
  (c.source === f ? c.target : c.source) && getMid(c.source === f ? c.target : c.source).y > getMid(f).y);
const corrido = (f, dx) => { const m = getMid(f); return mensajeAbajo(f) ? { x: m.x + Math.max(-f.width / 3, Math.min(f.width / 3, dx)), y: m.y } : m; };

function preferidos(origen, destino) {
  const o = asTRBL(origen), d = asTRBL(destino);
  const solapaX = d.left < o.right && d.right > o.left;
  if (solapaX) return ['v:v'];
  const aLaDerecha = d.left >= o.right - 5;
  const distinto = Math.abs(getMid(origen).y - getMid(destino).y) > 20;
  if (esCompuerta(origen) && aLaDerecha && distinto) {
    // Dos compuertas que llegan a una misma unión desde el mismo lado: la más cercana entra por la izquierda y la otra
    // por arriba o abajo (si no, las dos llegan por la misma línea).
    // Solo una salida de la compuerta puede usar esta excepción (si no, las dos saldrían por la derecha).
    const porArriba = (dest) => {
      if (!esCompuerta(dest)) return false;
      const lado = Math.sign(getMid(origen).y - getMid(dest).y), x = getMid(origen).x;
      return (dest.incoming || []).some((c) => c.source !== origen && es(c, 'bpmn:SequenceFlow') && esCompuerta(c.source) &&
        Math.sign(getMid(c.source).y - getMid(dest).y) === lado && Math.abs(getMid(c.source).y - getMid(dest).y) > 20 && getMid(c.source).x > x);
    };
    const salidas = (origen.outgoing || []).filter((c) => es(c, 'bpmn:SequenceFlow') && c.target && porArriba(c.target));
    if (porArriba(destino) && salidas.length <= 1) return ['h:v'];
    if (masCercanoDelMismoLado(origen, destino, origen.outgoing || [], 'target')) return ['h:h'];
    return puntaTapada(origen, destino) ? ['h:v'] : ['v:h'];
  }
  if (esCompuerta(destino) && aLaDerecha && distinto) {
    return masCercanoDelMismoLado(destino, origen, destino.incoming || [], 'source') ? ['h:h'] : ['h:v'];
  }
  // Flujo "hacia atrás" a otra altura: entra por arriba/abajo del destino, sin chocar con su salida por la derecha.
  if (!aLaDerecha && distinto) return ['h:v'];
  return ['h:h'];
}

export default class FluyeLayouter extends BaseLayouter {
  layoutConnection(conexion, hints = {}) {
    const origen = hints.source || conexion.source;
    const destino = hints.target || conexion.target;

    if (es(conexion, 'bpmn:SequenceFlow') || es(conexion, 'bpmn:MessageFlow')) {
      const opciones = { preferredLayouts: es(conexion, 'bpmn:MessageFlow') ? ['v:v'] : preferidos(origen, destino) };

      // Conexión ajustada a mano (se movieron sus quiebres): se conserva y solo se repara el extremo que cambió.
      if (conexion.manual && conexion.waypoints && conexion.waypoints.length > 2) {
        const inicio = hints.connectionStart || getMid(origen);
        const fin = hints.connectionEnd || getMid(destino);
        return withoutRedundantPoints(repairConnection(origen, destino, inicio, fin, conexion.waypoints, {
          ...opciones, connectionStart: !!hints.connectionStart, connectionEnd: !!hints.connectionEnd
        }));
      }

      // Vuelta atrás a la misma altura o más arriba: baja, pasa por debajo de los dos pasos y entra al destino por abajo
      // (así se dibujan las plantillas: nunca por encima de los pasos que hay entre medio).
      if (es(conexion, 'bpmn:SequenceFlow')) {
        const o = asTRBL(origen), d = asTRBL(destino);
        // También si el destino está más arriba: se pasa por debajo del origen y se sube al destino por su columna.
        const subir = getMid(destino).y < getMid(origen).y - 20;
        if (d.right <= o.left && getMid(destino).y - getMid(origen).y <= 20 && (!subir || tapado(origen, d.left, o.left, getMid(origen).y))) {
          const bajo = Math.max(o.bottom, d.bottom) + 30;
          // Si por abajo ya sale o llega un mensaje, la vuelta se corre un poco para no montarse con él.
          const a = corrido(origen, 12), b = corrido(destino, -12);
          return [a, { x: a.x, y: bajo }, { x: b.x, y: bajo }, b];
        }
        // Vuelta atrás a un paso más abajo: baja hasta el espacio sobre el destino y entra por arriba.
        if (d.right <= o.left && d.top - 30 > o.bottom + 10 && tapado(origen, d.left, o.left, getMid(origen).y)) {
          const alto = d.top - 30, a = getMid(origen), b = getMid(destino);
          return [a, { x: a.x, y: alto }, { x: b.x, y: alto }, b];
        }
      }

      // Mensajes: si un paso tiene varios por el mismo lado, se reparten a lo ancho (no salen del mismo punto); con un
      // pool cerrado, la línea baja derecho desde el paso.
      if (es(conexion, 'bpmn:MessageFlow')) {
        let a = puntoDeMensaje(conexion, origen, destino), b = puntoDeMensaje(conexion, destino, origen);
        if (es(destino, 'bpmn:Participant') && a.x > destino.x + 10 && a.x < destino.x + destino.width - 10) b = { x: a.x, y: b.y };
        if (es(origen, 'bpmn:Participant') && b.x > origen.x + 10 && b.x < origen.x + origen.width - 10) a = { x: b.x, y: a.y };
        return withoutRedundantPoints(connectRectangles(origen, destino, a, b, opciones));
      }

      // Lo normal: se vuelve a trazar completa entre los centros, así siempre queda unida al mover.
      return withoutRedundantPoints(connectRectangles(origen, destino, getMid(origen), getMid(destino), opciones));
    }
    return [getMid(origen), getMid(destino)];
  }
}

// Recorta los extremos de cada conexión creada o retrazada para que toquen el borde de la figura,
// y recuerda las conexiones que el usuario ajustó a mano (moviendo sus quiebres).
export class RecorteConexiones extends CommandInterceptor {
  static $inject = ['eventBus', 'connectionDocking', 'commandStack'];

  constructor(eventBus, connectionDocking, commandStack) {
    super(eventBus);
    // Al cambiar una flecha se redibujan sus extremos: el nombre de una decisión se acomoda arriba o abajo según por dónde salen.
    const redibujarExtremos = (e) => {
      const c = e.context.connection;
      if (c) commandStack._markDirty([c.source, c.target].filter(Boolean));
    };
    this.postExecuted(['connection.create', 'connection.layout', 'connection.delete', 'connection.reconnect', 'connection.updateWaypoints'], redibujarExtremos);
    this.reverted(['connection.create', 'connection.layout', 'connection.delete', 'connection.reconnect', 'connection.updateWaypoints'], redibujarExtremos);
    const recortar = (e) => {
      const ctx = e.context;
      if (ctx.recortada) return;
      ctx.connection.waypoints = connectionDocking.getCroppedWaypoints(ctx.connection);
      ctx.recortada = true;
    };
    this.executed(['connection.layout', 'connection.create'], recortar);
    this.reverted(['connection.layout'], (e) => { delete e.context.recortada; });

    this.executed('connection.updateWaypoints', (e) => {
      const ctx = e.context;
      if (ctx.hints && ctx.hints.automatico) return;
      ctx.manualAntes = ctx.connection.manual;
      ctx.connection.manual = true;
    });
    this.reverted('connection.updateWaypoints', (e) => {
      if ('manualAntes' in e.context) e.context.connection.manual = e.context.manualAntes;
    });
  }
}
