// Erros tipados do WinCtl. Cada erro sabe se explicar em português, com dica de recuperação,
// porque o texto chega ao modelo como resultado da ferramenta (isError: true).
//
// Códigos (campo `code`) que separam as situações que antes se confundiam:
//   TEMPO_ESGOTADO           a operação passou do prazo e o processo auxiliar foi encerrado à força
//   TEMPO_ESGOTADO_ESPERA    uma espera (ui_wait, window_wait) acabou sem a condição; nada foi encerrado
//   CANCELADO                o cliente cancelou a chamada
//   WORKER_ENCERRADO         o processo auxiliar terminou durante a chamada
//   FALHA_AO_INICIAR         o processo auxiliar não conseguiu iniciar
//   NAO_ENCONTRADO           janela, arquivo, processo ou elemento inexistente
//   REFERENCIA_EXPIRADA      ref de UI Automation desconhecida ou de outra sessão
//   ELEMENTO_INDISPONIVEL    o elemento existia, mas a janela ou o controle foi fechado ou recriado
//   ERRO_NA_OPERACAO         o processo auxiliar recusou a operação com uma explicação
//   ERRO_INTERNO             exceção inesperada (defeito, não uso incorreto)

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

/** Exige confirmação explícita (parâmetro confirm) antes de uma operação destrutiva. */
export class ConfirmationRequiredError extends WinCtlError {
  constructor(message, hint = 'Repita a chamada com confirm=true para executar.') {
    super(message, { code: 'CONFIRMACAO_NECESSARIA', hint });
  }
}

export class ConflictError extends WinCtlError {
  constructor(message, hint = '') {
    super(message, { code: 'JA_EXISTE', hint });
  }
}

export class LimitError extends WinCtlError {
  constructor(message, hint = '') {
    super(message, { code: 'LIMITE_EXCEDIDO', hint });
  }
}

export class RuntimeUnavailableError extends WinCtlError {
  constructor(message, hint = '') {
    super(message, { code: 'RUNTIME_INDISPONIVEL', hint });
  }
}

/** Passou do prazo: o processo auxiliar foi morto e só volta a existir na próxima chamada que o usar. */
export class WorkerTimeoutError extends WinCtlError {
  constructor(worker, cmd, timeoutMs) {
    super(`A operação "${cmd}" excedeu ${timeoutMs} ms e foi interrompida.`, {
      code: 'TEMPO_ESGOTADO',
      hint: `O processo auxiliar "${worker}" foi encerrado por segurança e será iniciado de novo na próxima chamada que o usar; as demais ferramentas seguem disponíveis. Reduza o escopo ou aumente timeout_ms.`,
    });
    this.worker = worker;
    this.cmd = cmd;
    this.timeoutMs = timeoutMs;
  }
}

/** Uma espera (ui_wait, window_wait) terminou sem a condição. Nenhum processo é encerrado nem reiniciado. */
export class WaitTimeoutError extends WinCtlError {
  constructor(message, hint = 'Nenhum processo foi reiniciado. Confira os critérios ou aumente timeout_ms.') {
    super(message, { code: 'TEMPO_ESGOTADO_ESPERA', hint });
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

/** Classifica o erro devolvido pelo worker PowerShell para o modelo não ver tudo como o mesmo erro. */
export function classifyRemote(remote) {
  const message = String(remote?.message ?? 'Erro desconhecido no worker');
  const type = String(remote?.type ?? '');
  const tagged = /^\[([A-Z][A-Z0-9_]{3,})\]/.exec(message);
  if (tagged) return tagged[1];
  if (/desconhecida ou expirou/i.test(message)) return 'REFERENCIA_EXPIRADA';
  if (/não está mais disponível|ElementNotAvailable/i.test(message) || type === 'ElementNotAvailableException') return 'ELEMENTO_INDISPONIVEL';
  if (/não existe|não foi encontrad|não existem/i.test(message)) return 'NAO_ENCONTRADO';
  // throw 'texto' no PowerShell vira RuntimeException: é uma recusa explicada. Outros tipos de exceção são defeitos.
  return type === 'RuntimeException' || type === '' ? 'ERRO_NA_OPERACAO' : 'ERRO_INTERNO';
}

export class RemoteError extends WinCtlError {
  constructor(worker, cmd, remote) {
    super(String(remote?.message ?? 'Erro desconhecido no worker'), { code: classifyRemote(remote) });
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
  return `Erro interno: ${err?.message ?? String(err)}`;
}