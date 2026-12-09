// Actualizaciones automáticas del programa instalado (electron-updater, desde las versiones de GitHub).
// Al abrir Fluye y luego cada 4 horas revisa si hay una versión nueva; si la hay, la baja en segundo plano y la instala
// en silencio cuando la persona cierra Fluye (la próxima vez que lo abra ya está al día). No interrumpe el trabajo:
// solo avisa en la interfaz que la versión nueva está lista.
// build.mjs empaqueta este archivo con electron-updater adentro (dist/main/actualizar.cjs): el instalador no lleva node_modules.
// FLUYE_ACTUALIZACIONES=<url> (solo pruebas): busca en esa carpeta web (latest.yml + instalador) en vez de GitHub.
import { app } from 'electron';
import { autoUpdater } from 'electron-updater';
import { appendFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

const CADA = 4 * 60 * 60 * 1000;

export function iniciarActualizaciones(avisarLista) {
  const registro = join(app.getPath('userData'), 'actualizaciones.log');
  const anotar = (nivel) => (mensaje) => {
    try {
      // Registro corto para saber qué pasó si una actualización no llega (se rota a los 200 KB).
      if ((statSync(registro, { throwIfNoEntry: false })?.size || 0) > 200 * 1024) renameSync(registro, `${registro}.1`);
      appendFileSync(registro, `${new Date().toISOString()} ${nivel} ${mensaje instanceof Error ? mensaje.message : mensaje}\n`);
    } catch { /* sin registro no pasa nada */ }
  };
  autoUpdater.logger = { info: anotar('info'), warn: anotar('aviso'), error: anotar('error'), debug: () => {} };
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  if (process.env.FLUYE_ACTUALIZACIONES) autoUpdater.setFeedURL({ provider: 'generic', url: process.env.FLUYE_ACTUALIZACIONES });

  let avisada = null;
  autoUpdater.on('update-downloaded', (info) => {
    if (avisada === info.version) return;
    avisada = info.version;
    avisarLista(info.version);
  });
  // Sin internet o GitHub caído: se anota y se vuelve a intentar en la próxima revisión.
  autoUpdater.on('error', (e) => anotar('error')(e));

  const revisar = () => autoUpdater.checkForUpdates().catch((e) => anotar('error')(e));
  setTimeout(revisar, 15 * 1000);
  setInterval(revisar, CADA);
}
