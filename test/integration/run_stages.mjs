// Testes de integração em 6 estágios. Sobem o servidor real por STDIO e o usam como um cliente MCP faria.
// Efeitos de mouse, teclado e UI Automation são confirmados de forma independente, pelo log da janela de teste.
//   npm run test:integration
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Report, startServer, call, json, Fixture, ROOT, sleep, pngStats, pngInfo, runPowerShell, pidAlive } from './harness.mjs';

const rep = new Report();
const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'winctl-testlog-'));
const startedMs = Date.now();
let S;
let fx;
let toolList = [];
let workerPids = [];
let clipboardBackup;
const launchedNotepadSince = { ms: null };

const tool = (name, args, opts) => call(S.client, name, args, opts);
const hwndOf = (text) => Number((/hwnd[= ](\d+)/.exec(text) ?? [])[1] ?? 0);

async function focusFixture() {
  for (let i = 0; i < 4; i++) {
    await tool('winctl_window_action', { hwnd: fx.hwnd, action: 'activate' });
    await sleep(200);
    const a = await tool('winctl_window_active', {});
    if (hwndOf(a.text) === fx.hwnd) return true;
  }
  return false;
}

async function findOne(args) {
  const r = await tool('winctl_ui_find', { hwnd: fx.hwnd, response_format: 'json', ...args });
  const j = json(r);
  return j?.matches?.[0] ? { ...j.matches[0], cx: Math.round(j.matches[0].x + j.matches[0].w / 2), cy: Math.round(j.matches[0].y + j.matches[0].h / 2) } : null;
}

async function windowRect() {
  const j = json(await tool('winctl_window_list', { title_contains: 'WinCtl Fixture', response_format: 'json' }));
  return j?.windows?.[0] ?? null;
}

// ===================================================================================== ESTÁGIO 1
async function stage1() {
  rep.stage(1, 'Inicialização');
  const [maj, min] = process.versions.node.split('.').map(Number);
  rep.check('Versão do Node.js suportada (>= 20.3)', maj > 20 || (maj === 20 && min >= 3), process.version);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    const p = path.join(ROOT, 'node_modules', ...dep.split('/'), 'package.json');
    const v = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')).version : null;
    rep.check(`Dependência instalada: ${dep}`, Boolean(v), v ?? 'ausente');
  }
  rep.check('package-lock.json presente', fs.existsSync(path.join(ROOT, 'package-lock.json')));
  const nat = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check_native.mjs')], { encoding: 'utf8' });
  rep.check('Nenhum binário nativo nem script de instalação nas dependências', nat.status === 0, nat.stdout.split('\n').filter((l) => /Arquivos examinados|Pacotes no/.test(l)).join('; '));

  S = await startServer({ env: { WINCTL_TEST_TOOLS: '1', WINCTL_READONLY: '' }, logDir });
  rep.check('Servidor iniciou e o handshake MCP concluiu', true, `${S.connectMs} ms`);
  rep.check('Nome do servidor', S.client.getServerVersion()?.name === 'winctl', JSON.stringify(S.client.getServerVersion()));

  const { tools } = await S.client.listTools();
  toolList = tools;
  rep.check('42 ferramentas de produção + 2 de teste registradas (PowerShell desligado)', tools.length === 44, `${tools.length} ferramentas`);
  rep.check('Nomes únicos e com prefixo winctl_', new Set(tools.map((t) => t.name)).size === tools.length && tools.every((t) => t.name.startsWith('winctl_')));
  rep.check('Toda ferramenta tem descrição e aceita timeout_ms', tools.every((t) => (t.description ?? '').length > 20 && t.inputSchema?.properties?.timeout_ms));
  rep.check('Toda ferramenta declara anotações (somente leitura / destrutiva)', tools.every((t) => typeof t.annotations?.readOnlyHint === 'boolean' && typeof t.annotations?.destructiveHint === 'boolean'));

  const logFile = path.join(logDir, 'winctl.log');
  const logText = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
  rep.check('Log do servidor criado, com início e registro das ferramentas', /servidor iniciando/.test(logText) && /ferramentas registradas/.test(logText), logFile);

  const r = await tool('winctl_diag_status', { deep: true, response_format: 'json' });
  const j = json(r);
  rep.check('winctl_diag_status deep respondeu', !r.isError && Boolean(j), `${r.ms} ms`);
  const names = Object.keys(j?.deep_check ?? {});
  rep.check('Os 6 processos auxiliares responderam ao teste de ida e volta', names.length === 6 && names.every((n) => j.deep_check[n].ok), names.map((n) => `${n}=${j.deep_check[n].ok ? j.deep_check[n].ms + 'ms' : 'FALHA'}`).join(' '));
  rep.check('Processos auxiliares em FullLanguage, DPI aware, STA (UIA em MTA)', names.every((n) => j.deep_check[n].language === 'FullLanguage' && j.deep_check[n].dpi_aware === true && j.deep_check[n].apartment === (n === 'uia' ? 'MTA' : 'STA')));
  workerPids = names.map((n) => j.deep_check[n].pid).filter(Boolean);
  rep.check('Sem modo somente leitura por padrão e combinações destrutivas bloqueadas', j.read_only === false && j.allow_destructive === false);
}

// ===================================================================================== ESTÁGIO 2
async function stage2() {
  rep.stage(2, 'Captura de tela');
  const info = await tool('winctl_screen_info', {});
  const m = /(\d+)x(\d+) px/.exec(info.text);
  const W = Number(m?.[1]);
  const H = Number(m?.[2]);
  rep.check('winctl_screen_info informa as dimensões', !info.isError && W > 0 && H > 0, `${W}x${H}`);

  const shot = await tool('winctl_screenshot', {});
  rep.check('Screenshot retorna conteúdo de imagem MCP (image/png)', !shot.isError && shot.image?.mimeType === 'image/png' && shot.image.data.length > 1000, `${shot.ms} ms`);
  const png = Buffer.from(shot.image?.data ?? '', 'base64');
  const pi = pngInfo(png);
  const claim = /Captura:? (\d+)x(\d+) px \((\w+), (\d+) bytes\)/.exec(shot.text);
  rep.check('O PNG decodifica e as dimensões batem com o texto informado', Boolean(pi) && claim && pi.width === Number(claim[1]) && pi.height === Number(claim[2]), pi ? `${pi.width}x${pi.height}` : 'PNG inválido');
  rep.check('Tamanho em bytes informado é o tamanho real', claim && Number(claim[4]) === png.length, `${png.length} bytes`);
  rep.check('Redução respeita max_dimension padrão (maior lado <= 1280)', pi && Math.max(pi.width, pi.height) <= 1280);
  const st = pngStats(png);
  rep.check('A imagem não está vazia nem preta (cores distintas e luminância)', st.decoded && st.distinctColors > 50 && st.meanLuminance > 3, st.decoded ? `${st.distinctColors} cores, luminância ${st.meanLuminance.toFixed(1)}` : 'formato não decodificado');

  const full = await tool('winctl_screenshot', { max_dimension: 8000 });
  const pf = pngInfo(Buffer.from(full.image?.data ?? '', 'base64'));
  rep.check('Resolução total (max_dimension 8000) igual à da tela', pf && pf.width === W && pf.height === H, pf ? `${pf.width}x${pf.height}` : 'sem imagem');

  const reg = await tool('winctl_screenshot', { region: { x: 100, y: 100, width: 300, height: 200 } });
  const pr = pngInfo(Buffer.from(reg.image?.data ?? '', 'base64'));
  rep.check('Captura de região 300x200', pr && pr.width === 300 && pr.height === 200, pr ? `${pr.width}x${pr.height}` : reg.text);

  const jpg = await tool('winctl_screenshot', { format: 'jpeg', quality: 70 });
  const jb = Buffer.from(jpg.image?.data ?? '', 'base64');
  rep.check('Captura em JPEG (image/jpeg, assinatura FFD8)', jpg.image?.mimeType === 'image/jpeg' && jb[0] === 0xff && jb[1] === 0xd8, `${jb.length} bytes`);

  const cur = await tool('winctl_screenshot', { include_cursor: true, max_dimension: 800 });
  rep.check('Captura com cursor desenhado', !cur.isError && Boolean(cur.image));
  const mon = await tool('winctl_screenshot', { monitor: 1, max_dimension: 800 });
  const all = await tool('winctl_screenshot', { monitor: 'all', max_dimension: 800 });
  rep.check('Captura por monitor 1 e por monitor "all"', !mon.isError && !all.isError && Boolean(mon.image) && Boolean(all.image));
  const bad = await tool('winctl_screenshot', { monitor: 15 });
  rep.check('Monitor inexistente gera erro claro, sem travar', bad.isError && bad.ms < 5000 && bad.text.length > 20, `${bad.ms} ms: ${bad.text.slice(0, 90)}`);

  const times = [];
  let allOk = true;
  for (let i = 0; i < 6; i++) {
    const r = await tool('winctl_screenshot', { max_dimension: 1000 });
    times.push(r.ms);
    allOk &&= !r.isError && Boolean(r.image);
  }
  rep.check('6 capturas consecutivas, todas válidas e abaixo de 10 s', allOk && Math.max(...times) < 10000, `ms: ${times.join(', ')}`);

  fx = new Fixture();
  await fx.start();
  await sleep(600);
  const rect = await windowRect();
  rep.check('Janela de teste aberta', Boolean(rect) && rect.hwnd === fx.hwnd, rect ? `hwnd ${rect.hwnd} em (${rect.x},${rect.y}) ${rect.width}x${rect.height}` : 'não encontrada');
  if (rect) {
    const r = await tool('winctl_screenshot', { region: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, max_dimension: 1200 });
    const s = pngStats(Buffer.from(r.image?.data ?? '', 'base64'));
    rep.check('A captura mostra a tela real: a janela de teste (fundo branco) aparece na região', s.decoded && s.whiteFraction > 0.35 && s.distinctColors > 15, s.decoded ? `${(s.whiteFraction * 100).toFixed(0)}% branco, ${s.distinctColors} cores` : 'não decodificado');
  }
}

// ===================================================================================== ESTÁGIO 3
async function stage3() {
  rep.stage(3, 'Controle: janelas, mouse, teclado, área de transferência, aplicativos');

  // ---- janelas
  const all = json(await tool('winctl_window_list', { response_format: 'json' }));
  rep.check('Lista de janelas com janela em primeiro plano', Boolean(all) && all.windows.length >= 1 && all.foreground_hwnd > 0, `${all?.windows.length} janelas`);
  const rect = await windowRect();
  rep.check('Janela de teste encontrada por título (processo, classe, tamanho)', rect?.hwnd === fx.hwnd && rect.process === 'powershell' && rect.width > 100 && rect.height > 100);
  const byProc = json(await tool('winctl_window_list', { process_name: 'powershell', response_format: 'json' }));
  rep.check('Filtro por nome do processo', byProc?.windows.some((w) => w.hwnd === fx.hwnd));
  rep.check('Foco na janela de teste (activate + active)', await focusFixture());

  const min = await tool('winctl_window_action', { hwnd: fx.hwnd, action: 'minimize' });
  await sleep(400);
  const r1 = await windowRect();
  rep.check('Minimizar', !min.isError && /minimi/i.test(r1?.state ?? ''), r1?.state);
  await tool('winctl_window_action', { hwnd: fx.hwnd, action: 'restore' });
  await sleep(400);
  const r2 = await windowRect();
  rep.check('Restaurar', r2?.state === 'normal', r2?.state);
  await tool('winctl_window_action', { hwnd: fx.hwnd, action: 'maximize' });
  await sleep(400);
  const r3 = await windowRect();
  rep.check('Maximizar', /maximi/i.test(r3?.state ?? ''), r3?.state);
  await tool('winctl_window_action', { hwnd: fx.hwnd, action: 'restore' });
  await sleep(400);
  rep.check('Foco novamente na janela de teste', await focusFixture());

  const w1 = await tool('winctl_window_wait', { title_contains: 'WinCtl Fixture', timeout_ms: 3000 });
  rep.check('winctl_window_wait encontra janela existente', !w1.isError, `${w1.ms} ms`);
  const w2 = await tool('winctl_window_wait', { title_contains: 'janela-que-nao-existe-xyz', timeout_ms: 1500 });
  rep.check('winctl_window_wait respeita o prazo quando a janela não existe', w2.isError && w2.ms < 4000, `${w2.ms} ms: ${w2.text.slice(0, 80)}`);

  // ---- mouse
  const pos = json(await tool('winctl_mouse_position', { response_format: 'json' }));
  rep.check('Posição do mouse', Number.isInteger(pos?.x) && Number.isInteger(pos?.y), `(${pos?.x},${pos?.y})`);
  const area = await findOne({ name: 'área de teste do mouse' });
  rep.check('Área segura de teste do mouse localizada por UIA', Boolean(area), area ? `centro (${area.cx},${area.cy})` : 'não achada');
  if (area) {
    const mv = await tool('winctl_mouse_move', { x: area.cx, y: area.cy });
    const p2 = json(await tool('winctl_mouse_position', { response_format: 'json' }));
    rep.check('Mover o cursor para a área de teste', !mv.isError && Math.abs(p2.x - area.cx) <= 1 && Math.abs(p2.y - area.cy) <= 1, `(${p2?.x},${p2?.y})`);

    let mark = fx.mark();
    await tool('winctl_mouse_click', { x: area.cx, y: area.cy });
    const d1 = await fx.waitFor((e) => e.type === 'mouse_down', 3000, mark);
    rep.check('Clique esquerdo chega à área (confirmado pela janela de teste)', d1?.button === 'Left' && d1.clicks === 1 && d1.x > 0 && d1.x < 330 && d1.y > 0 && d1.y < 120, d1 ? `(${d1.x},${d1.y}) ${d1.button}` : 'sem evento');

    mark = fx.mark();
    await tool('winctl_mouse_click', { x: area.cx, y: area.cy, clicks: 2 });
    const d2 = await fx.waitFor((e) => e.type === 'mouse_down' && e.clicks === 2, 3000, mark);
    rep.check('Clique duplo', Boolean(d2));

    mark = fx.mark();
    await tool('winctl_mouse_click', { x: area.cx, y: area.cy, button: 'right' });
    const d3 = await fx.waitFor((e) => e.type === 'mouse_down' && e.button === 'Right', 3000, mark);
    rep.check('Clique direito', Boolean(d3));

    mark = fx.mark();
    await tool('winctl_mouse_button', { action: 'down', x: area.cx, y: area.cy });
    await sleep(120);
    await tool('winctl_mouse_button', { action: 'up' });
    const dn = await fx.waitFor((e) => e.type === 'mouse_down', 2000, mark);
    const up = await fx.waitFor((e) => e.type === 'mouse_up', 2000, mark);
    rep.check('Pressionar e soltar o botão separadamente', Boolean(dn) && Boolean(up));

    mark = fx.mark();
    const drag = await tool('winctl_mouse_drag', { from_x: area.cx - 40, from_y: area.cy, to_x: area.cx + 40, to_y: area.cy });
    const dd = await fx.waitFor((e) => e.type === 'mouse_down', 2000, mark);
    const du = await fx.waitFor((e) => e.type === 'mouse_up', 2000, mark);
    rep.check('Arrastar (pressiona na origem, solta no destino)', !drag.isError && Boolean(dd) && Boolean(du) && du.x > dd.x + 20, dd && du ? `de x=${dd.x} até x=${du.x}` : 'sem eventos');

    mark = fx.mark();
    await tool('winctl_mouse_scroll', { amount: 2, x: area.cx, y: area.cy });
    const wu = await fx.waitFor((e) => e.type === 'mouse_wheel' && e.delta > 0, 2000, mark);
    await tool('winctl_mouse_scroll', { amount: -1, x: area.cx, y: area.cy });
    const wd = await fx.waitFor((e) => e.type === 'mouse_wheel' && e.delta < 0, 2000, mark);
    rep.check('Rolagem para cima e para baixo', Boolean(wu) && Boolean(wd), `${wu?.delta}, ${wd?.delta}`);

    mark = fx.mark();
    await tool('winctl_mouse_click', { x: area.cx, y: area.cy, modifiers: ['ctrl'] });
    await fx.waitFor((e) => e.type === 'mouse_down', 2000, mark);
    await sleep(100);
    const stuck = await tool('winctl_key_press', { keys: 'shift', hold_ms: 10 });
    rep.check('Clique com modificador Ctrl não deixa a tecla presa', !stuck.isError);
  }

  const outside = await tool('winctl_mouse_move', { x: 30000, y: 30000 });
  rep.check('Coordenada fora da tela é recusada com os limites válidos', outside.isError && /tela|limite|fora/i.test(outside.text), outside.text.slice(0, 100));

  // ---- teclado (nunca digita sem confirmar que o foco está na janela de teste)
  const focusOk = await focusFixture();
  rep.check('Foco confirmado na janela de teste antes de digitar', focusOk);
  const txt = await findOne({ automation_id: 'txtInput' });
  if (focusOk && txt) {
    await tool('winctl_mouse_click', { x: txt.cx, y: txt.cy });
    await sleep(150);
    let mark = fx.mark();
    const typed = 'Olá, ação 123 ÇÃO!';
    const kt = await tool('winctl_key_type', { text: typed });
    const tc = await fx.waitFor((e) => e.type === 'text_changed' && e.text === typed, 4000, mark);
    rep.check('Digitar texto Unicode no campo de teste', !kt.isError && Boolean(tc), tc ? `"${tc.text}"` : `último: ${JSON.stringify(fx.since(mark).filter((e) => e.type === 'text_changed').pop())}`);

    mark = fx.mark();
    await tool('winctl_key_press', { keys: 'ctrl+a' });
    const ka = await fx.waitFor((e) => e.type === 'key_down' && e.key === 'A' && e.ctrl === true, 2000, mark);
    rep.check('Atalho Ctrl+A chega com o modificador', Boolean(ka));
    await tool('winctl_key_press', { keys: 'delete' });
    const cleared = await fx.waitFor((e) => e.type === 'text_changed' && e.text === '', 2000, mark);
    rep.check('Tecla Delete apaga a seleção', Boolean(cleared));

    mark = fx.mark();
    await tool('winctl_key_type', { text: 'abc' });
    await tool('winctl_key_press', { keys: 'left', repeat: 2 });
    await sleep(200);
    const lefts = fx.since(mark).filter((e) => e.type === 'key_down' && e.key === 'Left').length;
    rep.check('Repetição de teclas (Left x2)', lefts === 2, `${lefts}`);

    await tool('winctl_key_press', { keys: 'ctrl+a' });
    await tool('winctl_key_press', { keys: 'delete' });
    mark = fx.mark();
    await tool('winctl_key_hold', { keys: 'shift', action: 'down' });
    await tool('winctl_key_press', { keys: 'a' });
    await tool('winctl_key_hold', { keys: 'shift', action: 'up' });
    const upper = await fx.waitFor((e) => e.type === 'text_changed' && e.text === 'A', 2000, mark);
    rep.check('Manter Shift pressionado, digitar e soltar produz maiúscula', Boolean(upper));

    await tool('winctl_key_press', { keys: 'ctrl+a' });
    await tool('winctl_key_press', { keys: 'delete' });
    mark = fx.mark();
    const seq = await tool('winctl_key_sequence', { steps: [{ op: 'type', text: 'xy' }, { op: 'wait', ms: 120 }, { op: 'press', keys: 'backspace' }, { op: 'type', text: 'z' }] });
    const sq = await fx.waitFor((e) => e.type === 'text_changed' && e.text === 'xz', 3000, mark);
    rep.check('Sequência com tempo (digitar, esperar, Backspace, digitar)', !seq.isError && Boolean(sq), seq.text.slice(0, 80));

    const seqLong = await tool('winctl_key_sequence', { steps: Array.from({ length: 101 }, () => ({ op: 'wait', ms: 10 })) });
    rep.check('Sequência acima do limite de passos é recusada', seqLong.isError);
    const seqTime = await tool('winctl_key_sequence', { steps: [{ op: 'wait', ms: 10000 }, { op: 'wait', ms: 10000 }, { op: 'wait', ms: 10000 }, { op: 'wait', ms: 10000 }] });
    rep.check('Sequência acima do limite de duração é recusada', seqTime.isError, seqTime.text.slice(0, 90));
  } else {
    rep.check('Campo de texto localizado para os testes de teclado', false, 'sem foco ou sem campo; teclado NÃO foi usado');
  }
  const destructive = await tool('winctl_key_press', { keys: 'alt+f4' });
  rep.check('Alt+F4 é bloqueado por padrão', destructive.isError && /bloquead|segurança/i.test(destructive.text), destructive.text.slice(0, 90));
  const unknown = await tool('winctl_key_press', { keys: 'ctrl+bananas' });
  rep.check('Tecla desconhecida gera erro com os nomes aceitos', unknown.isError && /Nomes aceitos|desconhecida/i.test(unknown.text));

  // ---- área de transferência (restaura o conteúdo original, quando for texto)
  const cb = json(await tool('winctl_clipboard_get', { response_format: 'json' }));
  const textOrEmpty = cb && (cb.has_text || !(cb.formats?.length > 0));
  if (textOrEmpty) {
    clipboardBackup = cb.has_text ? cb.text : null;
    const sample = 'Área de transferência ÇÃO 123 ✓';
    const set = await tool('winctl_clipboard_set', { text: sample });
    const got = await tool('winctl_clipboard_get', {});
    rep.check('Definir e ler a área de transferência (Unicode), com verificação', !set.isError && /confirmada/.test(set.text) && got.text.includes(sample), set.text.slice(0, 90));
    if (focusOk && txt) {
      await focusFixture();
      await tool('winctl_mouse_click', { x: txt.cx, y: txt.cy });
      await tool('winctl_key_press', { keys: 'ctrl+a' });
      const mark = fx.mark();
      await tool('winctl_key_press', { keys: 'ctrl+v' });
      const pasted = await fx.waitFor((e) => e.type === 'text_changed' && e.text === sample, 3000, mark);
      rep.check('Ctrl+V cola o que a ferramenta colocou na área de transferência', Boolean(pasted));
    }
    const restore = clipboardBackup === null ? await tool('winctl_clipboard_clear', {}) : await tool('winctl_clipboard_set', { text: clipboardBackup });
    rep.check('Conteúdo original da área de transferência restaurado', !restore.isError);
  } else {
    rep.skip('Escrita na área de transferência', 'o conteúdo atual não é texto (imagem ou arquivos); não foi sobrescrito');
  }

  // ---- aplicativos
  const apps = await tool('winctl_app_list', { name_contains: 'powershell', response_format: 'json' });
  const aj = json(apps);
  rep.check('Lista de aplicativos por nome', aj?.processes?.some((p) => p.pid === fx.pid), `${aj?.processes?.length} processo(s)`);
  const ai = json(await tool('winctl_app_info', { hwnd: fx.hwnd, response_format: 'json' }));
  rep.check('Informações do processo a partir do hwnd (caminho do executável)', /windowspowershell.*powershell\.exe/i.test(ai?.path ?? ''), ai?.path);
  const aiPid = await tool('winctl_app_info', { pid: fx.pid });
  rep.check('Informações do processo a partir do pid', !aiPid.isError && aiPid.text.includes(String(fx.pid)));

  const l1 = await tool('winctl_app_launch', { target: 'cmd' });
  const l2 = await tool('winctl_app_launch', { target: path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe') });
  const l3 = await tool('winctl_app_launch', { target: 'file:///C:/Windows/System32/calc.exe' });
  const l4 = await tool('winctl_app_launch', { target: '\\\\servidor\\pasta\\a.exe' });
  rep.check('Abertura de cmd, cmd.exe por caminho, file: e UNC é recusada pela política', [l1, l2, l3, l4].every((r) => r.isError && r.ms < 3000), [l1, l2, l3, l4].map((r) => r.text.slice(0, 40)).join(' | '));

  // Mapa de Caracteres (charmap): aplicativo clássico, sem estado do usuário para restaurar. O teste só o encerra se ele mesmo o iniciou.
  launchedNotepadSince.ms = Date.now();
  const nl = await tool('winctl_app_launch', { target: 'charmap', wait_ms: 12000, timeout_ms: 30000 });
  rep.check('Abrir um aplicativo real (Mapa de Caracteres) e aguardar a janela aparecer', !nl.isError && /Janela\(s\) nova\(s\)/.test(nl.text), nl.text.split('\n').slice(0, 2).join(' / ').slice(0, 160));
  const nhwnd = hwndOf(nl.text.split('Janela(s)')[1] ?? '');
  if (nhwnd) {
    const ni = await tool('winctl_app_info', { hwnd: nhwnd });
    rep.check('Processo da janela aberta identificado', !ni.isError, ni.text.split('\n')[0].slice(0, 120));
    const big = await tool('winctl_ui_tree', { hwnd: nhwnd, max_depth: 8, max_nodes: 600, timeout_ms: 8000 });
    const bn = Number((/(\d+) elemento\(s\)/.exec(big.text) ?? [])[1] ?? 0);
    rep.check('UIA em aplicativo real (profundidade 8, até 600 elementos, prazo 8 s): responde dentro dos limites', !big.isError && bn >= 1 && bn <= 600 && big.ms < 9500, `${bn} elementos em ${big.ms} ms`);
  }
  cleanupNotepad();
  await sleep(500);
  await focusFixture();
}

function cleanupNotepad() {
  if (!launchedNotepadSince.ms) return;
  // Encerra apenas os Mapas de Caracteres iniciados DURANTE este teste (os que o usuário já tinha abertos são preservados).
  runPowerShell(`$t=[DateTimeOffset]::FromUnixTimeMilliseconds(${launchedNotepadSince.ms}).LocalDateTime; Get-Process -Name charmap -ErrorAction SilentlyContinue | Where-Object { $_.StartTime -gt $t } | Stop-Process -Force -ErrorAction SilentlyContinue`);
}

// ===================================================================================== ESTÁGIO 4
async function stage4() {
  rep.stage(4, 'Acessibilidade (UI Automation)');
  await focusFixture();

  const tree = await tool('winctl_ui_tree', { hwnd: fx.hwnd, max_depth: 2 });
  const count = Number((/(\d+) elemento\(s\)/.exec(tree.text) ?? [])[1]);
  rep.check('Inspeção da janela: árvore com os controles esperados', !tree.isError && /btnClicar/.test(tree.text) && /txtInput/.test(tree.text) && count > 10, `${count} elementos em ${tree.ms} ms`);
  const shallow = await tool('winctl_ui_tree', { hwnd: fx.hwnd, max_depth: 1 });
  const cShallow = Number((/(\d+) elemento\(s\)/.exec(shallow.text) ?? [])[1]);
  rep.check('Limite de profundidade respeitado e sinalizado', cShallow < count && /limite de profundidade/.test(shallow.text), `${cShallow} < ${count}`);
  const few = await tool('winctl_ui_tree', { hwnd: fx.hwnd, max_depth: 4, max_nodes: 5 });
  const cFew = Number((/(\d+) elemento\(s\)/.exec(few.text) ?? [])[1]);
  rep.check('Limite de elementos respeitado e sinalizado', cFew <= 5 && /limite de elementos/.test(few.text), `${cFew} elementos`);
  const tooDeep = await tool('winctl_ui_tree', { hwnd: fx.hwnd, max_depth: 50 });
  rep.check('Profundidade acima do máximo é recusada na validação', tooDeep.isError, tooDeep.text.slice(0, 100));
  const tooMany = await tool('winctl_ui_tree', { hwnd: fx.hwnd, max_nodes: 100000 });
  rep.check('Quantidade de elementos acima do máximo é recusada', tooMany.isError);

  const btn = await findOne({ automation_id: 'btnClicar' });
  rep.check('Achar botão por AutomationId', btn?.name === 'Clicar' && btn.type === 'Button' && btn.patterns.includes('Invoke'), btn ? `${btn.type} "${btn.name}" {${btn.patterns}}` : 'não achado');
  const byName = await findOne({ name: 'Opção ativa' });
  rep.check('Achar por nome', byName?.type === 'CheckBox');
  const byType = json(await tool('winctl_ui_find', { hwnd: fx.hwnd, control_type: 'CheckBox', response_format: 'json' }));
  rep.check('Achar por tipo de controle', byType?.count === 1 && byType.matches[0].id === 'chkOpcao');
  const limited = json(await tool('winctl_ui_find', { hwnd: fx.hwnd, control_type: 'Text', limit: 2, response_format: 'json' }));
  rep.check('Limite de resultados da busca', limited?.count === 2, `${limited?.count}`);

  if (btn) {
    const inf = await tool('winctl_ui_info', { ref: btn.ref });
    rep.check('Propriedades do elemento (nome, id, habilitado, padrões)', !inf.isError && /Clicar/.test(inf.text) && /btnClicar/.test(inf.text) && /Invoke/.test(inf.text), inf.text.split('\n')[0].slice(0, 120));

    let mark = fx.mark();
    const inv = await tool('winctl_ui_action', { ref: btn.ref, action: 'invoke' });
    const ev = await fx.waitFor((e) => e.type === 'button_click', 3000, mark);
    rep.check('Invocar o botão (confirmado pela janela de teste)', !inv.isError && Boolean(ev), ev ? `contagem ${ev.count}` : inv.text.slice(0, 100));

    mark = fx.mark();
    const clk = await tool('winctl_ui_click', { ref: btn.ref });
    const ev2 = await fx.waitFor((e) => e.type === 'button_click', 3000, mark);
    rep.check('Clique por coordenadas no centro do elemento (winctl_ui_click)', !clk.isError && Boolean(ev2));

    const fp = await tool('winctl_ui_from_point', { x: btn.cx, y: btn.cy });
    rep.check('Elemento sob um ponto da tela (winctl_ui_from_point)', !fp.isError && /Clicar/.test(fp.text), fp.text.split('\n')[0].slice(0, 100));
  }

  const chk = await findOne({ automation_id: 'chkOpcao' });
  if (chk) {
    let mark = fx.mark();
    await tool('winctl_ui_action', { ref: chk.ref, action: 'toggle', state: 'on' });
    const on = await fx.waitFor((e) => e.type === 'checkbox' && e.checked === true, 3000, mark);
    mark = fx.mark();
    await tool('winctl_ui_action', { ref: chk.ref, action: 'toggle', state: 'off' });
    const off = await fx.waitFor((e) => e.type === 'checkbox' && e.checked === false, 3000, mark);
    rep.check('Marcar e desmarcar caixa de seleção com estado desejado', Boolean(on) && Boolean(off));
  }

  const edit = await findOne({ automation_id: 'txtInput' });
  if (edit) {
    const mark = fx.mark();
    const val = 'definido via UIA ÇÃO 456';
    const st = await tool('winctl_ui_set_text', { ref: edit.ref, text: val });
    const ev = await fx.waitFor((e) => e.type === 'text_changed' && e.text === val, 3000, mark);
    rep.check('Definir texto de um campo (ValuePattern)', !st.isError && Boolean(ev));
  }

  const combo = await findOne({ automation_id: 'cmbCor' });
  if (combo) {
    let mark = fx.mark();
    const s1 = await tool('winctl_ui_select_option', { ref: combo.ref, option: 'Verde' });
    const e1 = await fx.waitFor((e) => e.type === 'combo' && e.selected === 'Verde', 3000, mark);
    mark = fx.mark();
    const s2 = await tool('winctl_ui_select_option', { ref: combo.ref, index: 2 });
    const e2 = await fx.waitFor((e) => e.type === 'combo' && e.selected === 'Azul', 3000, mark);
    rep.check('Selecionar opção de lista suspensa por nome e por índice', !s1.isError && !s2.isError && Boolean(e1) && Boolean(e2), `${s1.text.slice(0, 60)} | ${s2.text.slice(0, 60)}`);
  }

  const item = await findOne({ name: 'Item dois' });
  if (item) {
    const mark = fx.mark();
    await tool('winctl_ui_action', { ref: item.ref, action: 'select' });
    const ev = await fx.waitFor((e) => e.type === 'list' && e.selected === 'Item dois', 3000, mark);
    rep.check('Selecionar item de lista (SelectionItem)', Boolean(ev));
  }
  const tab = await findOne({ automation_id: 'tabDois' });
  if (tab) {
    const mark = fx.mark();
    await tool('winctl_ui_action', { ref: tab.ref, action: 'select' });
    const ev = await fx.waitFor((e) => e.type === 'tab' && e.selected === 'Aba dois', 3000, mark);
    rep.check('Selecionar aba', Boolean(ev));
  }
  const menu = await findOne({ automation_id: 'mnuArquivo' });
  if (menu) {
    await tool('winctl_ui_action', { ref: menu.ref, action: 'expand' });
    await sleep(500);
    const mi = await findOne({ automation_id: 'mnuItemTeste' });
    if (mi) {
      const mark = fx.mark();
      await tool('winctl_ui_action', { ref: mi.ref, action: 'invoke' });
      const ev = await fx.waitFor((e) => e.type === 'menu_click', 3000, mark);
      rep.check('Expandir menu e invocar item', Boolean(ev));
    } else {
      rep.check('Expandir menu e invocar item', false, 'item do menu não apareceu na árvore após expandir');
    }
    if (await focusFixture()) await tool('winctl_key_press', { keys: 'esc' });
  }

  const w1 = await tool('winctl_ui_wait', { hwnd: fx.hwnd, automation_id: 'btnClicar', timeout_ms: 3000 });
  rep.check('winctl_ui_wait: elemento existente é encontrado de imediato', !w1.isError, `${w1.ms} ms`);
  const w2 = await tool('winctl_ui_wait', { hwnd: fx.hwnd, name: 'elemento-que-nao-existe', timeout_ms: 1500 });
  rep.check('winctl_ui_wait respeita o prazo quando o elemento não existe', w2.isError && w2.ms < 4500, `${w2.ms} ms: ${w2.text.slice(0, 80)}`);
  const w3 = await tool('winctl_ui_wait', { hwnd: fx.hwnd, name: 'elemento-que-nao-existe', condition: 'gone', timeout_ms: 3000 });
  rep.check('winctl_ui_wait condition=gone para elemento ausente', !w3.isError, `${w3.ms} ms`);

  const stale = await tool('winctl_ui_info', { ref: 'e99999' });
  rep.check('Referência inexistente gera erro com orientação, sem travar', stale.isError && /ui_tree|ui_find/.test(stale.text) && stale.ms < 3000, stale.text.slice(0, 100));

  // Janela real e pesada, só leitura: a barra de tarefas do Explorer. Prova que o limite de tempo e de elementos funciona fora da janela de teste.
  const lst = json(await tool('winctl_window_list', { process_name: 'explorer', include_hidden: true, response_format: 'json' }));
  const tray = lst?.windows?.find((w) => w.class === 'Shell_TrayWnd') ?? lst?.windows?.[0];
  if (tray) {
    const t = await tool('winctl_ui_tree', { hwnd: tray.hwnd, max_depth: 8, max_nodes: 600, timeout_ms: 8000 });
    const n = Number((/(\d+) elemento\(s\)/.exec(t.text) ?? [])[1] ?? 0);
    rep.check('Árvore da barra de tarefas do Explorer (janela do sistema) volta dentro do prazo e do limite', t.ms < 9500 && n <= 600, `${t.isError ? 'erro: ' + t.text.slice(0, 80) : n + ' elementos'} em ${t.ms} ms`);
  } else {
    rep.skip('Árvore de janela real', 'nenhuma janela do Explorer encontrada');
  }
}

// ===================================================================================== ESTÁGIO 5
async function stage5() {
  rep.stage(5, 'Estabilidade');

  const seqTimes = [];
  let okAll = true;
  const cheap = [['winctl_screen_info', {}], ['winctl_window_list', { limit: 10 }], ['winctl_mouse_position', {}], ['winctl_app_list', { limit: 5 }], ['winctl_window_active', {}]];
  for (let i = 0; i < 30; i++) {
    const [n, a] = cheap[i % cheap.length];
    const r = await tool(n, a);
    seqTimes.push(r.ms);
    okAll &&= !r.isError;
  }
  const sorted = [...seqTimes].sort((a, b) => a - b);
  rep.check('30 chamadas consecutivas, todas bem-sucedidas', okAll, `mediana ${sorted[15]} ms, p95 ${sorted[28]} ms, máx ${sorted[29]} ms`);

  const btn = await findOne({ automation_id: 'btnClicar' });
  const batch = [
    ['winctl_screenshot', { max_dimension: 1000 }], ['winctl_screenshot', { max_dimension: 800 }], ['winctl_screen_info', {}],
    ['winctl_window_list', {}], ['winctl_window_list', { title_contains: 'Fixture' }], ['winctl_app_list', {}],
    ['winctl_ui_find', { hwnd: fx.hwnd, automation_id: 'btnClicar' }], ['winctl_ui_tree', { hwnd: fx.hwnd, max_depth: 2 }],
    ['winctl_mouse_position', {}], ['winctl_diag_status', {}], ['winctl_security_check', { since_minutes: 30 }], ['winctl_window_active', {}],
  ];
  const t0 = Date.now();
  const results = await Promise.all(batch.map(([n, a]) => tool(n, a)));
  const wall = Date.now() - t0;
  const sum = results.reduce((s, r) => s + r.ms, 0);
  rep.check('12 chamadas simultâneas de ferramentas diferentes, todas bem-sucedidas', results.every((r) => !r.isError), `${wall} ms no total; soma das durações ${sum} ms`);
  const failed = results.map((r, i) => (r.isError ? `${batch[i][0]}: ${r.text.slice(0, 80)}` : null)).filter(Boolean);
  if (failed.length) rep.note(`falhas: ${failed.join(' | ')}`);
  rep.check('Chamadas em workers diferentes realmente andam em paralelo (tempo total < soma)', wall < sum * 0.85, `${wall} < ${Math.round(sum * 0.85)}`);

  const moves = await Promise.all(Array.from({ length: 6 }, (_, i) => tool('winctl_mouse_move', { x: (btn?.cx ?? 900) + i * 3, y: btn?.cy ?? 300 })));
  rep.check('6 movimentos de mouse simultâneos são serializados sem erro', moves.every((r) => !r.isError), moves.map((r) => r.ms).join(', ') + ' ms');

  // Operação de interação longa não pode travar o restante
  const long = tool('winctl_key_sequence', { steps: [{ op: 'wait', ms: 1800 }] });
  await sleep(250);
  const blocked = await tool('winctl_mouse_move', { x: btn?.cx ?? 900, y: btn?.cy ?? 300, timeout_ms: 700 });
  rep.check('Outra operação de interação, com a trava ocupada, falha no prazo (não fica pendente)', blocked.isError && blocked.ms < 2000, `${blocked.ms} ms: ${blocked.text.slice(0, 120)}`);
  const readDuring = await tool('winctl_screen_info', {});
  rep.check('Ferramentas de leitura seguem respondendo durante a operação longa', !readDuring.isError && readDuring.ms < 1500, `${readDuring.ms} ms`);
  const longRes = await long;
  rep.check('A operação longa termina normalmente', !longRes.isError, `${longRes.ms} ms`);

  // Operação lenta + timeout
  const slow = tool('winctl_test_sleep', { worker: 'uia', ms: 9000, timeout_ms: 1500 });
  await sleep(300);
  const shot = await tool('winctl_screenshot', { max_dimension: 800 });
  const find = await tool('winctl_mouse_position', {});
  rep.check('Com o worker de acessibilidade travado, captura e mouse continuam funcionando', !shot.isError && !find.isError, `screenshot ${shot.ms} ms, mouse ${find.ms} ms`);
  const slowRes = await slow;
  rep.check('Operação lenta é interrompida pelo prazo configurado (1500 ms)', slowRes.isError && slowRes.ms >= 1300 && slowRes.ms < 4000, `${slowRes.ms} ms: ${slowRes.text.slice(0, 140)}`);
  const afterKill = await tool('winctl_ui_find', { hwnd: fx.hwnd, automation_id: 'btnClicar', response_format: 'json' });
  rep.check('Depois do timeout o worker é reiniciado e volta a funcionar', !afterKill.isError && json(afterKill)?.count === 1, `${afterKill.ms} ms`);
  const st = json(await tool('winctl_diag_status', { response_format: 'json' }));
  const uia = st?.workers.find((w) => w.name === 'uia');
  rep.check('Diagnóstico registra o timeout e o reinício do worker', uia?.stats.timeouts >= 1 && uia.stats.restarts >= 1, `timeouts=${uia?.stats.timeouts} reinícios=${uia?.stats.restarts}`);

  // Erro em uma ferramenta não derruba as outras
  const fail = await tool('winctl_test_fail', { worker: 'screen' });
  const shotAfter = await tool('winctl_screenshot', { max_dimension: 800 });
  rep.check('Erro dentro de um worker vira resultado isError e não afeta as demais ferramentas', fail.isError && !shotAfter.isError && Boolean(shotAfter.image), fail.text.slice(0, 100));
  const invalid = await tool('winctl_mouse_click', { x: 'abc', y: 5 });
  const unknownArg = await tool('winctl_screen_info', { parametro_inexistente: 1 });
  rep.check('Parâmetros inválidos ou desconhecidos são recusados rapidamente', invalid.isError && unknownArg.isError && invalid.ms < 1000 && unknownArg.ms < 1000);
  const unknownTool = await tool('winctl_ferramenta_inexistente', {});
  rep.check('Ferramenta inexistente retorna erro e o servidor continua vivo', unknownTool.isError && !(await tool('winctl_screen_info', {})).isError);

  // Cancelamento pelo cliente
  const ac = new AbortController();
  const cancelled = tool('winctl_test_sleep', { worker: 'diag', ms: 15000, timeout_ms: 30000 }, { signal: ac.signal, timeout: 40000 });
  await sleep(500);
  const tc = Date.now();
  ac.abort();
  const cr = await cancelled;
  rep.check('Cancelamento pelo cliente encerra a chamada na hora', cr.isError && Date.now() - tc < 2000, `${Date.now() - tc} ms`);
  const secAfter = await tool('winctl_security_check', { since_minutes: 5 });
  rep.check('Depois do cancelamento, o worker de diagnóstico responde de novo', !secAfter.isError, `${secAfter.ms} ms`);

  // Entradas presas são soltas após uma falha (prova ponta a ponta, confirmada pela janela de teste)
  if (await focusFixture()) {
    const edit2 = await findOne({ automation_id: 'txtInput' });
    const area2 = await findOne({ name: 'área de teste do mouse' });
    if (edit2 && area2) {
      await tool('winctl_mouse_click', { x: edit2.cx, y: edit2.cy });
      await tool('winctl_key_press', { keys: 'ctrl+a' });
      await tool('winctl_key_press', { keys: 'delete' });
      await tool('winctl_key_hold', { keys: 'shift', action: 'down' });
      let mk = fx.mark();
      await tool('winctl_key_press', { keys: 'b' });
      const held = await fx.waitFor((e) => e.type === 'text_changed' && e.text === 'B', 2000, mk);
      rep.check('Controle do teste: com o Shift preso, a tecla "b" produz "B"', Boolean(held));
      await tool('winctl_mouse_button', { action: 'down', x: area2.cx, y: area2.cy });
      const ac2 = new AbortController();
      const seqAbort = tool('winctl_key_sequence', { steps: [{ op: 'wait', ms: 8000 }] }, { signal: ac2.signal, timeout: 20000 });
      await sleep(400);
      mk = fx.mark();
      ac2.abort();
      await seqAbort;
      const upEv = await fx.waitFor((e) => e.type === 'mouse_up' && e.button === 'Left', 5000, mk);
      rep.check('Após o cancelamento de uma ferramenta de entrada, o botão do mouse preso é solto', Boolean(upEv));
      await sleep(500);
      await tool('winctl_mouse_click', { x: edit2.cx, y: edit2.cy });
      mk = fx.mark();
      await tool('winctl_key_press', { keys: 'a' });
      const lower = await fx.waitFor((e) => e.type === 'text_changed' && /a$/i.test(e.text), 3000, mk);
      rep.check('Após o cancelamento, o Shift preso é solto (a tecla "a" volta a ser minúscula)', lower?.text === 'Ba', lower ? `texto "${lower.text}"` : 'sem evento');
      const logNow = fs.readFileSync(path.join(logDir, 'winctl.log'), 'utf8');
      rep.check('O log registra a liberação das entradas presas', /entradas liberadas após falha/.test(logNow));
      await tool('winctl_key_press', { keys: 'ctrl+a' });
      await tool('winctl_key_press', { keys: 'delete' });
    } else {
      rep.check('Localizar os controles do teste de entradas presas', false, 'campo ou área não encontrados');
    }
  } else {
    rep.check('Foco na janela de teste para o teste de entradas presas', false, 'teclado NÃO foi usado');
  }

  // Modo somente leitura
  const RO = await startServer({ env: { WINCTL_READONLY: '1', WINCTL_TEST_TOOLS: '' }, logDir: fs.mkdtempSync(path.join(os.tmpdir(), 'winctl-ro-')) });
  try {
    const writes = [
      ['winctl_mouse_move', { x: 10, y: 10 }], ['winctl_mouse_click', {}], ['winctl_key_press', { keys: 'a' }], ['winctl_key_type', { text: 'x' }],
      ['winctl_window_action', { hwnd: 1, action: 'minimize' }], ['winctl_ui_action', { ref: 'e1', action: 'invoke' }], ['winctl_clipboard_set', { text: 'x' }], ['winctl_app_launch', { target: 'notepad' }],
    ];
    const wr = await Promise.all(writes.map(([n, a]) => call(RO.client, n, a)));
    rep.check('Modo somente leitura (WINCTL_READONLY=1) bloqueia todas as ferramentas que alteram o estado', wr.every((r) => r.isError && /somente leitura/i.test(r.text)), wr.map((r, i) => (r.isError && /somente leitura/i.test(r.text) ? '' : writes[i][0])).filter(Boolean).join(', ') || 'todas bloqueadas');
    const rr = await Promise.all([call(RO.client, 'winctl_screen_info', {}), call(RO.client, 'winctl_window_list', {}), call(RO.client, 'winctl_screenshot', { max_dimension: 600 })]);
    rep.check('No modo somente leitura, as ferramentas de leitura continuam funcionando', rr.every((r) => !r.isError));
    const { tools } = await RO.client.listTools();
    rep.check('As ferramentas de teste não existem fora do modo de teste', !tools.some((t) => t.name.startsWith('winctl_test_')), `${tools.length} ferramentas`);
  } finally {
    await RO.close();
  }
}

// ===================================================================================== ESTÁGIO 6
async function stage6() {
  rep.stage(6, 'Smart App Control e Code Integrity');

  const sec = json(await tool('winctl_security_check', { since_minutes: Math.ceil((Date.now() - startedMs) / 60000) + 2, response_format: 'json' }));
  rep.check('Servidor informa Smart App Control ATIVADO (modo de imposição)', /ativado/i.test(sec?.smart_app_control ?? ''), sec?.smart_app_control);
  rep.check('Servidor não roda como administrador', sec?.is_admin === false);
  rep.check('Nenhum bloqueio do Code Integrity cita este projeto (visão do servidor)', sec?.block_events_matching_path === 0, `total na janela: ${sec?.block_events_total}; do projeto: ${sec?.block_events_matching_path}`);

  const ps = runPowerShell(String.raw`
$since = [DateTimeOffset]::FromUnixTimeMilliseconds(__MS__).LocalDateTime
$log = 'Microsoft-Windows-CodeIntegrity/Operational'
try {
  $ev = @(Get-WinEvent -FilterHashtable @{LogName=$log; Id=3033,3034,3076,3077,3118; StartTime=$since} -ErrorAction Stop)
} catch {
  if ($_.FullyQualifiedErrorId -like '*NoMatchingEventsFound*') { $ev = @() } else { Write-Output ('ERR=' + $_.Exception.Message); $ev = @() }
}
Write-Output ('COUNT=' + $ev.Count)
foreach ($e in ($ev | Select-Object -First 8)) { Write-Output ('EV=' + $e.Id + '|' + (($e.Message -split "\r?\n")[0])) }
$any = Get-WinEvent -LogName $log -MaxEvents 1 -ErrorAction SilentlyContinue
Write-Output ('LOGREADABLE=' + [bool]$any)
Write-Output ('SAC=' + (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' -Name VerifiedAndReputablePolicyState).VerifiedAndReputablePolicyState)
Write-Output ('ADMIN=' + ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))
`.replace('__MS__', String(startedMs - 60000)));
  const lines = ps.out.split(/\r?\n/);
  const get = (k) => (lines.find((l) => l.startsWith(`${k}=`)) ?? '').slice(k.length + 1);
  const evs = lines.filter((l) => l.startsWith('EV='));
  rep.check('Verificação independente (Get-WinEvent): o log do Code Integrity foi lido sem erro', !get('ERR'), get('ERR') || `log legível=${get('LOGREADABLE')}`);
  const ours = evs.filter((l) => /WinCtlMcp|node\.exe|powershell/i.test(l));
  rep.check('Verificação independente: nenhum evento 3033/3034/3076/3077/3118 cita node.exe, PowerShell ou o projeto durante os testes', ours.length === 0, `eventos na janela: ${get('COUNT')}; relacionados: ${ours.length}${ours.length ? ' => ' + ours[0].slice(0, 200) : ''}`);
  rep.check('Registro (somente leitura): VerifiedAndReputablePolicyState = 1 (SAC ativado) após os testes', get('SAC') === '1', `valor ${get('SAC')}`);
  rep.check('Processo de teste não elevado', get('ADMIN') === 'False');

  // Varredura estática do código-fonte
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ps1|js|mjs|json)$/.test(e.name)) files.push(p);
    }
  };
  for (const d of ['src', 'scripts', path.join('test', 'fixture')]) walk(path.join(ROOT, d));
  const forbidden = /Set-ExecutionPolicy|-ExecutionPolicy\s+Bypass|Add-MpPreference|Set-MpPreference|bcdedit|testsigning|Set-ItemProperty|New-ItemProperty|Remove-ItemProperty|\breg(\.exe)?\s+add|Add-Type\s+-(TypeDefinition|MemberDefinition|Path|Language)|\bcsc\.exe\b|\bnetsh\b/i;
  const hits = [];
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
      // A lista de bloqueio de policy.js cita programas perigosos justamente para RECUSAR a abertura deles.
      if (/policy\.js$/.test(f) && /^\s*'[^']+\.exe'/.test(l)) return;
      if (forbidden.test(l)) hits.push(`${path.relative(ROOT, f)}:${i + 1}`);
    });
  }
  rep.check('Código não altera políticas, registro nem compila assemblies (varredura estática de src, scripts e fixture)', hits.length === 0, hits.length ? hits.join(', ') : `${files.length} arquivos examinados`);

  // Registro do servidor
  const logFile = path.join(logDir, 'winctl.log');
  const raw = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean);
  let valid = true;
  const recs = raw.map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      valid = false;
      return null;
    }
  }).filter(Boolean);
  const toolRecs = recs.filter((r) => r.msg === 'ferramenta');
  rep.check('Log do servidor: todas as linhas são JSON válido', valid, `${recs.length} linhas`);
  rep.check('Log: cada chamada de ferramenta tem horário, nome, duração e resultado', toolRecs.length > 100 && toolRecs.every((r) => r.ts && r.tool && Number.isFinite(r.ms) && typeof r.ok === 'boolean'), `${toolRecs.length} chamadas registradas`);
  const logText = raw.join('\n');
  rep.check('Log não contém textos digitados nem conteúdo da área de transferência', !/Olá, ação 123|definido via UIA|Área de transferência ÇÃO/.test(logText));
  rep.check('Log registra os timeouts e reinícios de worker forçados no estágio 5', /worker encerrado à força|excedeu/i.test(logText) || recs.some((r) => /encerrado/.test(r.msg ?? '')));

  fs.mkdirSync(path.join(ROOT, 'logs'), { recursive: true });
  fs.copyFileSync(logFile, path.join(ROOT, 'logs', 'integration_server.log'));

  // Encerramento limpo: nenhum processo auxiliar órfão
  const final = json(await tool('winctl_diag_status', { response_format: 'json' }));
  const pids = (final?.workers ?? []).map((w) => w.pid).filter(Boolean);
  const closeMs = await S.close();
  await sleep(3500);
  const orphans = [...new Set([...pids, ...workerPids])].filter(pidAlive);
  rep.check('Encerramento limpo: o servidor fecha e nenhum PowerShell auxiliar fica órfão', orphans.length === 0, `fechou em ${closeMs} ms; órfãos: ${orphans.join(',') || 'nenhum'}`);
  rep.check('O servidor encerrou o processo ao fechar a conexão', S.pid ? !pidAlive(S.pid) : true, `pid ${S.pid}`);
  const logAfter = fs.readFileSync(logFile, 'utf8');
  rep.check('Log registra o encerramento ordenado', /"msg":"encerrado"/.test(logAfter));
}

// ===================================================================================== EXECUÇÃO
async function runStage(fn, label) {
  try {
    await fn();
  } catch (e) {
    if (!rep.current) rep.stage(0, label);
    rep.check(`${label}: exceção inesperada`, false, String(e?.stack ?? e).split('\n').slice(0, 3).join(' | '));
  }
}

console.log(`Teste de integração do winctl; Node ${process.version}; log do servidor de teste em ${logDir}`);
try {
  await runStage(stage1, 'Estágio 1');
  if (S) {
    await runStage(stage2, 'Estágio 2');
    await runStage(stage3, 'Estágio 3');
    if (fx?.hwnd) await runStage(stage4, 'Estágio 4');
    if (fx?.hwnd) await runStage(stage5, 'Estágio 5');
    await runStage(stage6, 'Estágio 6');
  }
} finally {
  cleanupNotepad();
  await fx?.stop();
  try {
    if (S) await S.close();
  } catch {
    /* ignorado */
  }
}

const totals = rep.totals();
console.log(`\nRESULTADO: ${totals.passed} passaram, ${totals.failed} falharam, ${totals.ignored ?? totals.skipped} ignoradas, de ${totals.total}.`);
if (rep.failed.length) {
  console.log('Falhas:');
  for (const f of rep.failed) console.log(`  - ${f.name}${f.detail ? ` (${f.detail})` : ''}`);
}
fs.mkdirSync(path.join(ROOT, 'logs'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'logs', 'relatorio_integracao.md'), rep.toMarkdown({ Node: process.version, Máquina: `${os.type()} ${os.release()} ${process.arch}` }), 'utf8');
fs.writeFileSync(path.join(ROOT, 'logs', 'relatorio_integracao.json'), JSON.stringify({ totals, stages: rep.stages }, null, 2), 'utf8');
process.exitCode = totals.failed > 0 ? 1 : 0;
