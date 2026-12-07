import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AbortedError, ConfirmationRequiredError, RemoteError, WaitTimeoutError, WinCtlError,
  WorkerCrashedError, WorkerStartError, WorkerTimeoutError, classifyRemote, describeError,
} from '../../src/utils/errors.js';

test('erros: timeout de worker, espera, cancelamento, queda e falha de partida têm códigos distintos', () => {
  const codes = [
    new WorkerTimeoutError('uia', 'ui_tree', 5000),
    new WaitTimeoutError('A condição não foi atendida.'),
    new AbortedError('A operação ui_tree'),
    new WorkerCrashedError('uia', 'o processo terminou'),
    new WorkerStartError('uia', 'a inicialização excedeu o prazo'),
    new ConfirmationRequiredError('Exclusão exige confirmação.'),
  ].map((e) => e.code);
  assert.deepEqual(codes, ['TEMPO_ESGOTADO', 'TEMPO_ESGOTADO_ESPERA', 'CANCELADO', 'WORKER_ENCERRADO', 'FALHA_AO_INICIAR', 'CONFIRMACAO_NECESSARIA']);
  assert.equal(new Set(codes).size, codes.length);
});

test('erros: espera que acaba sem a condição não diz que o processo foi reiniciado', () => {
  const wait = describeError(new WaitTimeoutError('A condição "exists" não foi atendida em 3000 ms.'));
  assert.match(wait, /Nenhum processo foi reiniciado/);
  assert.doesNotMatch(wait, /foi encerrado por segurança/);
});

test('erros: timeout de worker avisa que o processo auxiliar foi encerrado e volta na próxima chamada', () => {
  const e = new WorkerTimeoutError('uia', 'ui_tree', 5000);
  assert.ok(e instanceof WinCtlError);
  assert.match(describeError(e), /excedeu 5000 ms/);
  assert.match(describeError(e), /"uia" foi encerrado/);
  assert.match(describeError(e), /iniciado de novo na próxima chamada/);
});

test('classifyRemote: etiqueta explícita, referência expirada, elemento indisponível e inexistente', () => {
  assert.equal(classifyRemote({ message: '[LIMITE_EXCEDIDO] muito grande', type: 'RuntimeException' }), 'LIMITE_EXCEDIDO');
  assert.equal(classifyRemote({ message: "A referência 'e12' é desconhecida ou expirou. Execute ui_tree.", type: 'RuntimeException' }), 'REFERENCIA_EXPIRADA');
  assert.equal(classifyRemote({ message: 'O elemento não está mais disponível (a janela foi fechada).', type: 'RuntimeException' }), 'ELEMENTO_INDISPONIVEL');
  assert.equal(classifyRemote({ message: 'x', type: 'ElementNotAvailableException' }), 'ELEMENTO_INDISPONIVEL');
  assert.equal(classifyRemote({ message: 'A janela 123 não existe mais.', type: 'RuntimeException' }), 'NAO_ENCONTRADO');
  assert.equal(classifyRemote({ message: 'O processo 42 não existe.', type: 'RuntimeException' }), 'NAO_ENCONTRADO');
});

test('classifyRemote: recusa explicada é erro na operação; exceção de outro tipo é erro interno', () => {
  assert.equal(classifyRemote({ message: 'O padrão não é suportado.', type: 'RuntimeException' }), 'ERRO_NA_OPERACAO');
  assert.equal(classifyRemote({ message: 'sem tipo' }), 'ERRO_NA_OPERACAO');
  assert.equal(classifyRemote({ message: 'Object reference not set', type: 'NullReferenceException' }), 'ERRO_INTERNO');
  assert.equal(new RemoteError('uia', 'ui.info', { message: 'boom', type: 'InvalidOperationException' }).code, 'ERRO_INTERNO');
});

test('describeError: junta mensagem e dica; erro desconhecido vira Erro interno; AbortError vira cancelamento', () => {
  assert.equal(describeError(new ConfirmationRequiredError('Apagar 3 arquivos.')), 'Apagar 3 arquivos. Repita a chamada com confirm=true para executar.');
  assert.match(describeError(new Error('kaboom')), /^Erro interno: kaboom$/);
  assert.equal(describeError(Object.assign(new Error('x'), { name: 'AbortError' })), 'A chamada foi cancelada.');
});