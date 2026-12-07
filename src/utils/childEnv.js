// Ambiente para processos PowerShell filhos.
// PSModulePath herdado de outro PowerShell (por exemplo o 7) quebra o Windows PowerShell 5.1,
// que então não carrega módulos nativos como Microsoft.PowerShell.Security. Sem a variável,
// cada versão recalcula o seu caminho padrão.
export function childEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const k of Object.keys(env)) if (k.toLowerCase() === 'psmodulepath') delete env[k];
  return env;
}
