// Evalúa "Crear con IA" con casos fijos: pide cada proceso a Gemini (igual que la app) y deja el resultado en
// ../evidencia/fluye-ia/<etiqueta>/ para medirlo en el navegador con pruebas/ia.js.
// Uso: node scripts/evaluar-ia.mjs <etiqueta> [id-caso ...]   (la clave sale de .gemini-clave o FLUYE_GEMINI_KEY)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { conversar } from '../src/renderer/ia/asistente.js';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const [etiqueta = 'prueba', ...solo] = process.argv.slice(2);
const clave = process.env.FLUYE_GEMINI_KEY || (existsSync(join(raiz, '.gemini-clave')) ? readFileSync(join(raiz, '.gemini-clave'), 'utf8').trim() : '');
if (!clave) throw new Error('Falta la clave de Gemini (.gemini-clave o FLUYE_GEMINI_KEY).');
const casos = JSON.parse(readFileSync(join(raiz, 'pruebas', 'ia-casos.json'), 'utf8')).filter((c) => !solo.length || solo.includes(c.id));
const salida = join(raiz, '..', 'evidencia', 'fluye-ia', etiqueta);
mkdirSync(salida, { recursive: true });

const indice = existsSync(join(salida, 'indice.json')) ? JSON.parse(readFileSync(join(salida, 'indice.json'), 'utf8')) : {};
for (const caso of casos) {
  const t0 = Date.now();
  try {
    const r = await conversar({ clave, historial: [{ rol: 'usuario', texto: caso.texto }], actual: null, alAvanzar: () => {} });
    const segundos = Math.round((Date.now() - t0) / 100) / 10;
    if (r.xml) writeFileSync(join(salida, `${caso.id}.bpmn`), r.xml);
    writeFileSync(join(salida, `${caso.id}.json`), JSON.stringify({ texto: caso.texto, respuesta: r.respuesta, modelo: r.modelo, pendientes: r.pendientes, estructura: r.estructura, segundos }, null, 2));
    indice[caso.id] = { pasos: r.pasos, modelo: r.modelo, segundos, pendientes: r.pendientes.length, xml: !!r.xml };
    console.log(`${caso.id}: ${r.pasos} pasos, ${r.pendientes.length} pendientes, ${segundos} s (${r.modelo})`);
  } catch (e) {
    indice[caso.id] = { error: e.message };
    console.log(`${caso.id}: ERROR ${e.message}`);
  }
}
writeFileSync(join(salida, 'indice.json'), JSON.stringify(indice, null, 2));
