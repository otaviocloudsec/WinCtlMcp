import path from 'node:path';
import { ROOT } from '../config.js';
import { WorkerClient } from './WorkerClient.js';

/**
 * Um worker (processo PowerShell) por domínio: se a UI Automation travar, a captura de tela,
 * o mouse e o teclado continuam funcionando. A UI Automation roda em MTA; o resto em STA
 * (a área de transferência e o Windows Forms exigem STA).
 */
const SCRIPTS = {
  screen: { file: 'screen_worker.ps1', apartment: 'Sta' },
  windows: { file: 'windows_worker.ps1', apartment: 'Sta' },
  input: { file: 'input_worker.ps1', apartment: 'Sta' },
  uia: { file: 'uia_worker.ps1', apartment: 'Mta' },
  diag: { file: 'diag_worker.ps1', apartment: 'Sta' },
  files: { file: 'files_worker.ps1', apartment: 'Sta' },
};

export function createWorkers({ config, logger }) {
  const env = config.testTools ? { WINCTL_TEST_TOOLS: '1' } : {};
  const workers = {};
  for (const [name, spec] of Object.entries(SCRIPTS)) {
    workers[name] = new WorkerClient({
      name,
      script: path.join(ROOT, 'src', 'workers', spec.file),
      logger,
      idleMs: config.workerIdleMs,
      startTimeoutMs: config.workerStartTimeoutMs,
      env,
      apartment: spec.apartment,
    });
  }
  return workers;
}
