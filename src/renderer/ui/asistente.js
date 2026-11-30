// Panel "Crear con IA": un chat a la derecha. La persona describe su proceso, Gemini devuelve la estructura y Fluye la
// dibuja (ia/asistente.js). Los mensajes que siguen piden cambios sobre lo armado. Todo texto con textContent.
import { conversar } from '../ia/asistente.js';
import { MAX_SEGUNDOS, empezarGrabacion, puedeGrabar } from '../ia/grabar.js';
import { icono } from '../iconos.js';

const EJEMPLOS = [
  'Cuando llega una factura de un proveedor, contabilidad la revisa; si está bien la aprueba jefatura y finanzas la paga. Si tiene errores se le devuelve al proveedor.',
  'Un cliente pide soporte por correo, la mesa de ayuda clasifica el caso: si es simple lo resuelve, si no lo deriva a un técnico. Al final se le avisa al cliente.',
  'Proceso de vacaciones: el colaborador las pide en el portal, la jefatura aprueba o rechaza, y RR. HH. las registra y le avisa.'
];
const MAX_HISTORIAL = 8;

function el(tag, clase, texto) {
  const n = document.createElement(tag);
  if (clase) n.className = clase;
  if (texto !== undefined) n.textContent = texto;
  return n;
}

/**
 * opciones.clave: la de Gemini. opciones.aplicar(xml, nombre): abre el diagrama (devuelve true si se abrió).
 * opciones.cerrar(): esconde el panel.
 */
export function crearAsistente(contenedor, { clave, aplicar, cerrar }) {
  let historial = [];
  let estructura = null;
  let control = null;
  let grabacion = null, relojGrabacion = null;

  contenedor.replaceChildren();
  const nueva = el('button', 'fl-ia-enlace', 'Nueva');
  nueva.type = 'button';
  nueva.title = 'Empezar una conversación nueva';
  const cabecera = el('div', 'fl-ia-cabecera');
  const titulos = el('div', 'fl-ia-titulos');
  titulos.append(el('span', 'fl-prop-tipo', 'Crear con IA'), el('span', 'fl-resumen-bajada', 'Describe tu proceso y Fluye lo dibuja'));
  const btnCerrar = el('button', 'fl-btn fl-btn-icono');
  btnCerrar.type = 'button';
  btnCerrar.title = 'Cerrar el asistente';
  btnCerrar.setAttribute('aria-label', 'Cerrar el asistente');
  btnCerrar.innerHTML = icono('cerrar', 16);
  btnCerrar.addEventListener('click', () => cerrar());
  const extremos = el('div', 'fl-ia-extremos');
  extremos.append(nueva, btnCerrar);
  cabecera.append(titulos, extremos);

  const lista = el('div', 'fl-ia-mensajes');
  lista.setAttribute('role', 'log');
  lista.setAttribute('aria-live', 'polite');
  const estadoLinea = el('div', 'fl-ia-estado');
  estadoLinea.hidden = true;

  const formulario = el('form', 'fl-ia-formulario');
  const entrada = el('textarea', 'form-input fl-ia-entrada');
  entrada.rows = 3;
  entrada.maxLength = 3000;
  entrada.spellcheck = true;
  entrada.setAttribute('aria-label', 'Describe tu proceso');
  const fila = el('div', 'fl-ia-acciones');
  const enviar = el('button', 'btn btn-primary btn-sm');
  enviar.type = 'submit';
  // Micrófono: se graba la explicación y el audio va directo a Gemini (lo transcribe y arma el proceso).
  const microfono = el('button', 'btn btn-secondary btn-sm fl-ia-microfono');
  microfono.type = 'button';
  microfono.hidden = !puedeGrabar();
  const botones = el('div', 'fl-ia-botones');
  botones.append(microfono, enviar);
  fila.append(botones);
  const aviso = el('p', 'fl-ia-aviso', 'Lo que escribas se envía a Google Gemini. No pongas datos personales ni información confidencial.');
  formulario.append(entrada, fila, aviso);
  contenedor.append(cabecera, lista, estadoLinea, formulario);

  const desplazar = () => { lista.scrollTop = lista.scrollHeight; };
  const burbuja = (rol, texto, extra) => {
    const b = el('div', `fl-ia-burbuja fl-ia-${rol}`);
    b.appendChild(el('p', '', texto));
    if (extra) b.appendChild(extra);
    lista.appendChild(b);
    desplazar();
    return b;
  };

  function bienvenida() {
    lista.replaceChildren();
    const caja = el('div', 'fl-ia-bienvenida');
    caja.appendChild(el('p', '', 'Cuéntame el proceso con tus palabras: qué lo inicia, quién hace cada paso, qué se decide y cómo termina. Después puedes pedirme cambios.'));
    caja.appendChild(el('p', 'fl-ia-sub', 'Prueba con un ejemplo:'));
    for (const t of EJEMPLOS) {
      const b = el('button', 'fl-ia-ejemplo', t);
      b.type = 'button';
      b.addEventListener('click', () => { entrada.value = t; entrada.focus(); });
      caja.appendChild(b);
    }
    lista.appendChild(caja);
  }

  function modoEntrada() {
    const ocupado = !!control, grabando = !!grabacion;
    entrada.disabled = ocupado || grabando;
    nueva.disabled = ocupado || grabando;
    enviar.disabled = grabando;
    microfono.disabled = ocupado;
    microfono.classList.toggle('grabando', grabando);
    const seg = grabando ? grabacion.segundos() : 0;
    microfono.innerHTML = icono('microfono', 15);
    microfono.appendChild(el('span', '', grabando ? `Detener ${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, '0')}` : 'Hablar'));
    microfono.title = grabando ? 'Terminar y enviar lo que dijiste' : 'Explicar el proceso hablando (se envía el audio a Gemini)';
    enviar.textContent = ocupado ? 'Cancelar' : estructura ? 'Pedir cambio' : 'Crear diagrama';
    enviar.classList.toggle('btn-secondary', ocupado);
    enviar.classList.toggle('btn-primary', !ocupado);
    entrada.placeholder = estructura ? 'Pide un cambio, por ejemplo: «agrega que finanzas apruebe antes de pagar»' : 'Ej.: Cuando llega una solicitud, el área la revisa y…';
  }

  async function mandar(audio = null) {
    const texto = audio ? 'La persona explicó su proceso por voz (audio adjunto).' : entrada.value.trim();
    if (!texto) { entrada.focus(); return; }
    lista.querySelector('.fl-ia-bienvenida')?.remove(); // los ejemplos ya cumplieron
    const suya = burbuja('usuario', audio ? `Mensaje de voz (${Math.floor(audio.segundos / 60)}:${String(audio.segundos % 60).padStart(2, '0')})` : texto);
    if (!audio) entrada.value = '';
    historial.push(audio ? { rol: 'usuario', texto, audio } : { rol: 'usuario', texto });
    historial = historial.slice(-MAX_HISTORIAL);
    control = new AbortController();
    modoEntrada();
    estadoLinea.hidden = false;
    try {
      const r = await conversar({ clave, historial, actual: estructura, senal: control.signal, alAvanzar: (t) => { estadoLinea.textContent = t; } });
      if (r.transcripcion) { suya.firstChild.textContent = `«${r.transcripcion}»`; suya.classList.add('fl-ia-voz'); }
      historial.push({ rol: 'ia', texto: r.respuesta });
      if (!r.xml) { burbuja('ia', r.respuesta); return; }
      const abierto = await aplicar(r.xml, r.nombre);
      if (!abierto) { burbuja('ia', 'Armé el proceso, pero no lo abrí para no perder lo que tenías. Vuelve a pedirlo cuando quieras.'); return; }
      estructura = r.estructura;
      const meta = el('small', 'fl-ia-meta', `${r.pasos} elementos · ${r.modelo}`);
      const b = burbuja('ia', r.respuesta, meta);
      if (r.pendientes.length) {
        const ul = el('ul', 'fl-ia-pendientes');
        for (const p of r.pendientes.slice(0, 4)) ul.appendChild(el('li', '', p));
        b.insertBefore(el('p', 'fl-ia-sub', 'Queda por revisar:'), meta);
        b.insertBefore(ul, meta);
      }
    } catch (e) {
      if (e.tipo !== 'cancelado') {
        burbuja('error', e.message || 'No se pudo conectar con la IA.');
        console.warn('Crear con IA:', e.intentos || e);
      }
      historial.pop();
    } finally {
      control = null;
      estadoLinea.hidden = true;
      modoEntrada();
      entrada.focus();
    }
  }

  async function alternarGrabacion() {
    if (grabacion) {
      const g = grabacion;
      grabacion = null;
      clearInterval(relojGrabacion);
      modoEntrada();
      let audio = null;
      try { audio = await g.terminar(); } catch { burbuja('error', 'No se pudo procesar el audio. Prueba de nuevo o escríbelo.'); }
      if (audio && audio.segundos >= 1) mandar(audio);
      else if (audio) burbuja('error', 'La grabación quedó muy corta. Mantén el botón grabando mientras explicas.');
      return;
    }
    try {
      grabacion = await empezarGrabacion();
    } catch (e) {
      burbuja('error', e.message);
      return;
    }
    relojGrabacion = setInterval(() => {
      if (grabacion && grabacion.segundos() >= MAX_SEGUNDOS) alternarGrabacion();
      else modoEntrada();
    }, 500);
    modoEntrada();
  }
  microfono.addEventListener('click', alternarGrabacion);

  formulario.addEventListener('submit', (e) => {
    e.preventDefault();
    if (control) { control.abort(); return; }
    mandar();
  });
  entrada.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); formulario.requestSubmit(); }
  });
  nueva.addEventListener('click', () => {
    historial = []; estructura = null;
    bienvenida();
    modoEntrada();
    entrada.focus();
  });

  bienvenida();
  modoEntrada();
  return { enfocar: () => entrada.focus(), ocupado: () => !!control };
}
