// Erros tipados do WinCtl. Cada erro sabe se explicar em português, com dica de recuperação,
// porque o texto chega ao modelo como resultado da ferramenta (isError: true).

export class WinCtlError extends Error {
  constructor(message, { code = 'ERRO', hint = '' } = {}) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.hint = hint;
  }
}

export class ValidationError extends WinCtlError {
  constructor(message, hint = '') {
    super(message, { code: 'PARAMETRO_INVALIDO', hint });
  }
}

export class PolicyError extends WinCtlError {
  constructor(message, hint = '') {
    super(message, { code: 'BLOQUEADO_POR_POLITICA', hint });
  }
}

export class NotFoundError extends WinCtlError {
  constructor(message, hint = '') {
    super(message, { code: 'NAO_ENCONTRADO', hint });
  }
}

export class WorkerTimeoutError extends WinCtlError {
  constructor(worker, cmd, timeoutMs) {
    super(`A operação "${cmd}" excedeu ${timeoutMs} ms e foi cancelada.`, {
      code: 'TEMPO_ESGOTADO',
      hint: `O processo auxiliar "${worker}" foi reiniciado; as demais ferramentas continuam disponíveis. Tente novamente, reduza o escopo ou aumente timeout_ms.`,
    });
    this.worker = worker;
    this.cmd = cmd;
    this.timeoutMs = timeoutMs;
  }
}

export class WorkerBusyError extends WinCtlError {
  constructor(worker, holder, waitedMs) {
    super(`O recurso "${worker}" continuou ocupado por ${waitedMs} ms${holder ? ` (em uso por: ${holder})` : ''}.`, {
      code: 'OCUPADO',
      hint: 'Outra operação ainda está em andamento. Aguarde e tente de novo, ou aumente timeout_ms.',
    });
  }
}

export class WorkerCrashedError extends WinCtlError {
  constructor(worker, reason, stderrTail = '') {
    super(`O processo auxiliar "${worker}" foi encerrado: ${reason}.${stderrTail ? ` Saída de erro: ${stderrTail}` : ''}`, {
      code: 'WORKER_ENCERRADO',
      hint: 'Ele será iniciado novamente na próxima chamada.',
    });
  }
}

export class WorkerStartError extends WinCtlError {
  constructor(worker, reason, stderrTail = '', hint = '') {
    super(`Não foi possível iniciar o processo auxiliar "${worker}": ${reason}.${stderrTail ? ` Saída de erro: ${stderrTail}` : ''}`, {
      code: 'FALHA_AO_INICIAR',
      hint,
    });
  }
}

export class RemoteError extends WinCtlError {
  constructor(worker, cmd, remote) {
    super(String(remote?.message ?? 'Erro desconhecido no worker'), { code: 'ERRO_NO_WORKER' });
    this.worker = worker;
    this.cmd = cmd;
    this.remoteType = remote?.type ?? '';
  }
}

export class AbortedError extends WinCtlError {
  constructor(what = 'A chamada') {
    super(`${what} foi cancelada pelo cliente.`, { code: 'CANCELADO' });
  }
}

/** Texto final mostrado ao modelo. */
export function describeError(err) {
  if (err instanceof WinCtlError) {
    return err.hint ? `${err.message} ${err.hint}` : err.message;
  }
  if (err && err.name === 'AbortError') return 'A chamada foi cancelada.';
  return `Erro inesperado: ${err?.message ?? String(err)}`;
}
