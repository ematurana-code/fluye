// Grabar la voz para el asistente: micrófono → WAV mono de 16 kHz (el formato que Gemini entiende siempre).
// Se graba con MediaRecorder y al terminar se convierte con Web Audio (funciona igual en Chrome, Edge, Firefox y la
// app de escritorio).

export const MAX_SEGUNDOS = 180;
export const puedeGrabar = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder && window.OfflineAudioContext);

export async function empezarGrabacion() {
  let flujo;
  try {
    flujo = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    const sinPermiso = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    throw new Error(sinPermiso ? 'No hay permiso para usar el micrófono. Actívalo en el candado de la barra de direcciones y prueba de nuevo.' : 'No se encontró un micrófono.');
  }
  const trozos = [];
  const grabador = new MediaRecorder(flujo);
  grabador.addEventListener('dataavailable', (e) => { if (e.data && e.data.size) trozos.push(e.data); });
  const inicio = Date.now();
  grabador.start(250);
  const detenido = new Promise((ok) => grabador.addEventListener('stop', ok, { once: true }));
  return {
    segundos: () => Math.floor((Date.now() - inicio) / 1000),
    // Termina y devuelve { tipo: 'audio/wav', base64, segundos } (o null si se canceló o no se oyó nada).
    async terminar(cancelar = false) {
      if (grabador.state !== 'inactive') grabador.stop();
      await detenido;
      for (const pista of flujo.getTracks()) pista.stop();
      if (cancelar || !trozos.length) return null;
      const datos = await new Blob(trozos, { type: grabador.mimeType || 'audio/webm' }).arrayBuffer();
      return { tipo: 'audio/wav', base64: await aWavBase64(datos), segundos: Math.round((Date.now() - inicio) / 1000) };
    }
  };
}

async function aWavBase64(datos) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  let audio;
  try { audio = await ctx.decodeAudioData(datos); } finally { ctx.close(); }
  const tasa = 16000;
  const duracion = Math.min(audio.duration, MAX_SEGUNDOS);
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(duracion * tasa)), tasa);
  const fuente = offline.createBufferSource();
  fuente.buffer = audio;
  fuente.connect(offline.destination);
  fuente.start();
  const mono = (await offline.startRendering()).getChannelData(0);
  const wav = new DataView(new ArrayBuffer(44 + mono.length * 2));
  const texto = (o, s) => { for (let i = 0; i < s.length; i++) wav.setUint8(o + i, s.charCodeAt(i)); };
  texto(0, 'RIFF'); wav.setUint32(4, 36 + mono.length * 2, true); texto(8, 'WAVE'); texto(12, 'fmt ');
  wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true); wav.setUint32(24, tasa, true);
  wav.setUint32(28, tasa * 2, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true); texto(36, 'data');
  wav.setUint32(40, mono.length * 2, true);
  for (let i = 0; i < mono.length; i++) wav.setInt16(44 + i * 2, Math.max(-1, Math.min(1, mono[i])) * 0x7fff, true);
  const bytes = new Uint8Array(wav.buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
