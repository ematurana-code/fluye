// Llamada a la API de Gemini (Google AI Studio). Probamos los modelos en orden: si uno agotó su cuota gratis del día
// (429) o no responde, sigue el siguiente. Gemma no acepta instrucciones de sistema ni esquema: se le piden en el texto.
import { ESQUEMA, INSTRUCCIONES } from './estructura.js';

export const MODELOS = [
  { id: 'gemini-3.5-flash-lite', nombre: 'Gemini 3.5 Flash Lite', esquema: true, audio: true },
  { id: 'gemini-3.1-flash-lite', nombre: 'Gemini 3.1 Flash Lite', esquema: true, audio: true },
  { id: 'gemma-4-31b-it', nombre: 'Gemma 4 31B', esquema: false, audio: false }
];
const URL_API = 'https://generativelanguage.googleapis.com/v1beta/models';

export class ErrorIA extends Error {
  constructor(mensaje, tipo) { super(mensaje); this.tipo = tipo; }
}

// Saca el JSON de la respuesta aunque venga con ```json o texto alrededor (Gemma).
export function leerJson(texto) {
  const t = String(texto || '').trim();
  try { return JSON.parse(t); } catch {}
  const ini = t.indexOf('{'), fin = t.lastIndexOf('}');
  if (ini >= 0 && fin > ini) { try { return JSON.parse(t.slice(ini, fin + 1)); } catch {} }
  throw new ErrorIA('La IA respondió algo que no se pudo leer. Prueba de nuevo.', 'formato');
}

/**
 * historial: [{ rol: 'usuario' | 'ia', texto }] — la conversación (la última es el pedido actual).
 * actual: estructura que ya se armó (para pedir cambios) o null.
 * Devuelve { estructura, modelo }.
 */
export async function pedirEstructura(clave, historial, actual, { senal, fetchFn = fetch } = {}) {
  if (!clave) throw new ErrorIA('Falta la clave de Gemini.', 'clave');
  const contexto = actual ? `Proceso armado hasta ahora (JSON):\n${JSON.stringify(actual)}\n\n` : '';
  // Un mensaje de voz va como audio (WAV) junto a su texto; solo el último se manda entero.
  const turnos = historial.map((m, i) => {
    const ultimoTurno = i === historial.length - 1 && m.rol !== 'ia';
    const parts = [{ text: ultimoTurno ? `${contexto}${m.texto}` : m.texto }];
    if (ultimoTurno && m.audio) parts.push({ inline_data: { mime_type: m.audio.tipo, data: m.audio.base64 } });
    return { role: m.rol === 'ia' ? 'model' : 'user', parts };
  });
  const conAudio = historial.some((m, i) => i === historial.length - 1 && m.audio);
  let ultimo = null;
  const intentos = [];
  for (const modelo of MODELOS.filter((x) => !conAudio || x.audio)) {
    const contents = modelo.esquema ? turnos : [{ role: 'user', parts: [{ text: `${INSTRUCCIONES}\n\nResponde SOLO con un JSON con las claves respuesta, nombre, pools, nodos, flujos y mensajes.` }] }, { role: 'model', parts: [{ text: 'Entendido.' }] }, ...turnos];
    const cuerpo = {
      contents,
      generationConfig: modelo.esquema ? { temperature: 0.3, responseMimeType: 'application/json', responseSchema: ESQUEMA } : { temperature: 0.3 }
    };
    if (modelo.esquema) cuerpo.systemInstruction = { parts: [{ text: INSTRUCCIONES }] };
    let r;
    // Cada modelo tiene 40 s: si se cuelga, se pasa al siguiente.
    const control = new AbortController();
    const reloj = setTimeout(() => control.abort(), 40000);
    const cancelar = () => control.abort();
    if (senal) senal.addEventListener('abort', cancelar, { once: true });
    try {
      r = await fetchFn(`${URL_API}/${modelo.id}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': clave }, body: JSON.stringify(cuerpo), signal: control.signal
      });
    } catch (e) {
      clearTimeout(reloj);
      if (senal && senal.aborted) throw new ErrorIA('Cancelado.', 'cancelado');
      intentos.push(`${modelo.id}: ${e && e.name === 'AbortError' ? 'no respondió en 40 s' : 'sin conexión'}`);
      ultimo = new ErrorIA('No hay conexión con Gemini o no respondió a tiempo. Prueba de nuevo.', 'red');
      continue;
    } finally {
      if (senal) senal.removeEventListener('abort', cancelar);
    }
    clearTimeout(reloj);
    if (!r.ok) intentos.push(`${modelo.id}: HTTP ${r.status}`);
    if (r.status === 429 || r.status >= 500 || r.status === 404) {
      ultimo = new ErrorIA(r.status === 429 ? 'Se acabó la cuota gratis de hoy de la IA. Mañana vuelve a estar disponible.' : 'Gemini no respondió. Prueba de nuevo en un rato.', r.status === 429 ? 'cuota' : 'servidor');
      continue;
    }
    if (r.status === 400 || r.status === 403 || r.status === 401) {
      const j = await r.json().catch(() => ({}));
      const msg = (j.error && j.error.message) || '';
      if (/referer|referrer|API_KEY|permission|blocked/i.test(msg) || r.status !== 400) throw new ErrorIA('La clave de Gemini no permite usarse desde aquí.', 'permiso');
      ultimo = new ErrorIA('Gemini no aceptó el pedido. Prueba con otras palabras.', 'pedido');
      continue;
    }
    if (!r.ok) { ultimo = new ErrorIA('Gemini no respondió. Prueba de nuevo.', 'servidor'); continue; }
    const j = await r.json();
    const parte = j.candidates && j.candidates[0] && j.candidates[0].content && (j.candidates[0].content.parts || []).map((p) => p.text || '').join('');
    if (!parte) { ultimo = new ErrorIA('La IA no devolvió nada (a veces pasa con textos muy cortos). Cuéntale un poco más.', 'vacio'); continue; }
    return { estructura: leerJson(parte), modelo: modelo.nombre, intentos };
  }
  const error = ultimo || new ErrorIA('Gemini no respondió.', 'servidor');
  error.intentos = intentos;
  throw error;
}
