import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { z, responseFormat, TOOL_ANNOTATIONS } from '../server/schemas.js';
import { text, asJson, clip } from '../utils/format.js';
import { ValidationError, PolicyError, NotFoundError } from '../utils/errors.js';
import { resolveFsPath, allowedRoots, sensitiveReason, globToRegExp, isInside } from './policy.js';

// Todas as operações de arquivo são assíncronas: uma pasta enorme nunca congela o servidor
// (os prazos das chamadas dependem do laço de eventos do Node).

const fmtSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
const fmtDate = (d) => d.toISOString().slice(0, 16).replace('T', ' ');
const MAX_LINE = 2000;

/** Detecta a codificação pelo BOM e se o arquivo parece binário. */
async function sniff(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(8000);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    const head = buf.subarray(0, bytesRead);
    if (head[0] === 0xff && head[1] === 0xfe) return { encoding: 'utf16le', bom: 2, binary: false };
    if (head[0] === 0xfe && head[1] === 0xff) return { encoding: 'utf16be', bom: 2, binary: true };
    const bom = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0;
    return { encoding: 'utf8', bom, binary: head.includes(0) };
  } finally {
    await fh.close();
  }
}

async function readWhole(file, maxBytes) {
  const st = await fsp.stat(file);
  if (!st.isFile()) throw new ValidationError(`${file} não é um arquivo.`);
  if (st.size > maxBytes) throw new ValidationError(`O arquivo tem ${fmtSize(st.size)}, acima do limite de ${fmtSize(maxBytes)} para esta operação.`);
  const s = await sniff(file);
  if (s.binary) throw new ValidationError(`${file} parece ser binário e não é tratado como texto.`);
  const buf = await fsp.readFile(file);
  return { content: buf.subarray(s.bom).toString(s.encoding), encoding: s.encoding, bomBytes: buf.subarray(0, s.bom) };
}

/** Grava por arquivo temporário + rename: um erro no meio nunca deixa o arquivo pela metade. */
async function atomicWrite(file, data) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.winctl-${process.pid}-${Date.now()}.tmp`);
  await fsp.writeFile(tmp, data);
  try {
    await fsp.rename(tmp, file);
  } catch (e) {
    await fsp.rm(tmp, { force: true });
    throw e;
  }
}

const exists = (p) => fsp.lstat(p).then(() => true, () => false);

/** Percorre pastas em largura, sem seguir links/junções, respeitando profundidade, prazo e pastas sensíveis. */
async function* walk(base, { maxDepth, includeHidden, config, deadline, signal, state }) {
  const roots = allowedRoots(config);
  const queue = [{ dir: base, depth: 1 }];
  while (queue.length) {
    if (signal?.aborted || Date.now() > deadline - 400) {
      state.truncated = 'time';
      return;
    }
    const { dir, depth } = queue.shift();
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      state.unreadable++;
      continue;
    }
    entries.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
    for (const e of entries) {
      if (!includeHidden && (e.name.startsWith('.') || /^(desktop\.ini|thumbs\.db|ntuser\.dat.*|\$recycle\.bin)$/i.test(e.name))) continue;
      const full = path.join(dir, e.name);
      if (!config.allowSensitivePaths && sensitiveReason(full, roots)) continue;
      yield { entry: e, full, depth };
      if (e.isDirectory() && !e.isSymbolicLink() && depth < maxDepth) queue.push({ dir: full, depth: depth + 1 });
    }
  }
}

export function registerFilesystemTools({ define, config }) {
  const L = config.limits;
  const fsOpts = { timeout: 'files', exclusive: false };

  define(
    {
      name: 'winctl_fs_list',
      title: 'Listar pasta',
      description: 'Lista uma pasta (e subpastas até depth), com tamanho e data. pattern filtra nomes ("*.pdf"). Pastas terminam com "\\"; links não são seguidos.',
      shape: {
        path: z.string().min(1).max(1000).describe('Pasta (caminho absoluto)'),
        depth: z.number().int().min(1).max(10).default(1).describe('Níveis de subpastas'),
        pattern: z.string().max(200).optional().describe('Filtro de nome, com * e ?'),
        include_hidden: z.boolean().default(false),
        limit: z.number().int().min(1).max(L.fsListMax).default(200),
        response_format: responseFormat,
      },
      annotations: TOOL_ANNOTATIONS.read,
      ...fsOpts,
    },
    async ({ args, deadline, signal }) => {
      const base = resolveFsPath(args.path, config, { mustExist: true });
      if (!(await fsp.stat(base)).isDirectory()) throw new ValidationError(`${base} não é uma pasta.`);
      const rx = globToRegExp(args.pattern);
      const state = { truncated: '', unreadable: 0 };
      const items = [];
      for await (const { entry, full } of walk(base, { maxDepth: args.depth, includeHidden: args.include_hidden, config, deadline, signal, state })) {
        if (rx && !rx.test(entry.name)) continue; // as subpastas continuam sendo percorridas
        let st = null;
        try {
          st = await fsp.lstat(full);
        } catch {
          /* sem acesso */
        }
        items.push({ path: path.relative(base, full), dir: entry.isDirectory(), link: entry.isSymbolicLink(), size: st?.size ?? null, modified: st ? st.mtime.toISOString() : null });
        if (items.length >= args.limit) {
          state.truncated = 'limit';
          break;
        }
      }
      if (args.response_format === 'json') return asJson({ base, items, truncated: state.truncated || null, unreadable_dirs: state.unreadable });
      const dirs = items.filter((i) => i.dir).length;
      const head = `${base}: ${items.length} itens (${dirs} pastas, ${items.length - dirs} arquivos)${state.truncated === 'limit' ? ', cortado no limit' : state.truncated === 'time' ? ', cortado pelo prazo' : ''}${state.unreadable ? `; ${state.unreadable} pasta(s) sem acesso` : ''}.`;
      // Junções e links aparecem como link (o Windows não os marca como pasta) e não são percorridos.
      const lines = items.map((i) => (i.link ? `${i.path} (link)` : i.dir ? `${i.path}\\` : `${i.path}  ${i.size === null ? '?' : fmtSize(i.size)}  ${i.modified ? fmtDate(new Date(i.modified)) : ''}`));
      return text([head, ...lines].join('\n'));
    },
  );

  define(
    {
      name: 'winctl_fs_search',
      title: 'Procurar arquivos',
      description: 'Procura arquivos sob uma pasta por nome (pattern, ex.: "*.docx") e/ou conteúdo (text; regex=true para expressão regular). Devolve caminhos e, para conteúdo, as linhas encontradas.',
      shape: {
        path: z.string().min(1).max(1000).describe('Pasta onde procurar'),
        pattern: z.string().max(200).optional().describe('Filtro de nome, com * e ?'),
        text: z.string().min(1).max(500).optional().describe('Texto a procurar dentro dos arquivos'),
        regex: z.boolean().default(false),
        case_sensitive: z.boolean().default(false),
        max_results: z.number().int().min(1).max(L.fsSearchMax).default(50),
        max_depth: z.number().int().min(1).max(50).default(20),
        max_file_kb: z.number().int().min(1).max(51200).default(2048).describe('Ignora arquivos maiores ao procurar conteúdo'),
        include_hidden: z.boolean().default(false),
      },
      annotations: TOOL_ANNOTATIONS.read,
      ...fsOpts,
    },
    async ({ args, deadline, signal }) => {
      if (!args.pattern && !args.text) throw new ValidationError('Informe pattern (nome) e/ou text (conteúdo).');
      const base = resolveFsPath(args.path, config, { mustExist: true });
      const nameRx = globToRegExp(args.pattern);
      let textRx = null;
      if (args.text) {
        const flags = args.case_sensitive ? '' : 'i';
        try {
          textRx = new RegExp(args.regex ? args.text : args.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
        } catch (e) {
          throw new ValidationError(`Expressão regular inválida: ${e.message}`);
        }
      }
      const state = { truncated: '', unreadable: 0 };
      const results = [];
      let scanned = 0;
      for await (const { entry, full } of walk(base, { maxDepth: args.max_depth, includeHidden: args.include_hidden, config, deadline, signal, state })) {
        if (!entry.isFile()) continue;
        if (nameRx && !nameRx.test(entry.name)) continue;
        scanned++;
        if (!textRx) {
          results.push(full);
        } else {
          let st;
          try {
            st = await fsp.stat(full);
            if (st.size > args.max_file_kb * 1024) continue;
            const s = await sniff(full);
            if (s.binary) continue;
            const content = (await fsp.readFile(full)).subarray(s.bom).toString(s.encoding);
            const hits = [];
            const lines = content.split(/\r?\n/);
            for (let i = 0; i < lines.length && hits.length < 3; i++) {
              const line = lines[i].length > MAX_LINE ? lines[i].slice(0, MAX_LINE) : lines[i];
              if (textRx.test(line)) hits.push(`  ${i + 1}: ${clip(line, 200)}`);
            }
            if (hits.length) results.push(`${full}\n${hits.join('\n')}`);
          } catch {
            continue;
          }
          if (Date.now() > deadline - 400) {
            state.truncated = 'time';
            break;
          }
        }
        if (results.length >= args.max_results) {
          state.truncated = 'limit';
          break;
        }
      }
      const why = state.truncated === 'limit' ? ' (atingiu max_results)' : state.truncated === 'time' ? ' (parou pelo prazo; restrinja a pasta ou aumente timeout_ms)' : '';
      if (!results.length) return text(`Nada encontrado em ${base} (${scanned} arquivos examinados)${why}.`);
      return text([`${results.length} resultado(s) em ${base}${why}:`, ...results].join('\n'));
    },
  );

  define(
    {
      name: 'winctl_fs_read',
      title: 'Ler arquivo',
      description: 'Lê arquivos de texto, inteiros ou em partes: offset (linha inicial, a partir de 1) e limit (linhas). paths lê vários arquivos de uma vez. Detecta UTF-8 e UTF-16.',
      shape: {
        path: z.string().min(1).max(1000).optional().describe('Arquivo'),
        paths: z.array(z.string().min(1).max(1000)).min(1).max(20).optional().describe('Vários arquivos de uma vez'),
        offset: z.number().int().min(1).default(1).describe('Primeira linha'),
        limit: z.number().int().min(1).max(5000).default(L.fsReadDefaultLines).describe('Máximo de linhas'),
        line_numbers: z.boolean().default(true),
      },
      annotations: TOOL_ANNOTATIONS.read,
      ...fsOpts,
    },
    async ({ args }) => {
      const list = [...(args.path ? [args.path] : []), ...(args.paths ?? [])];
      if (!list.length) throw new ValidationError('Informe path ou paths.');
      const out = [];
      for (const raw of list) {
        try {
          const file = resolveFsPath(raw, config, { mustExist: true });
          const st = await fsp.stat(file);
          if (!st.isFile()) throw new ValidationError(`${file} não é um arquivo.`);
          const s = await sniff(file);
          if (s.binary) throw new ValidationError(`${file} parece ser binário (${fmtSize(st.size)}); não é lido como texto.`);
          const stream = fs.createReadStream(file, { encoding: s.encoding, start: s.bom });
          const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
          const lines = [];
          let n = 0;
          let more = false;
          let bytes = 0;
          for await (const line of rl) {
            n++;
            if (n < args.offset) continue;
            if (lines.length >= args.limit || bytes > L.fsReadMaxBytes) {
              more = true;
              break;
            }
            const l = line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)}… [linha cortada]` : line;
            bytes += l.length;
            lines.push(args.line_numbers ? `${n}\t${l}` : l);
          }
          rl.close();
          stream.destroy();
          const range = lines.length ? `linhas ${args.offset}-${args.offset + lines.length - 1}` : `nenhuma linha a partir de ${args.offset} (o arquivo tem ${n})`;
          out.push(`== ${file} (${fmtSize(st.size)}, ${range}${more ? `; há mais: use offset=${args.offset + lines.length}` : ''})\n${lines.join('\n')}`);
        } catch (e) {
          if (list.length === 1) throw e;
          out.push(`== ${raw}\nERRO: ${e.message}`);
        }
      }
      return text(out.join('\n\n'));
    },
  );

  define(
    {
      name: 'winctl_fs_write',
      title: 'Gravar arquivo',
      description: 'Grava texto em um arquivo (UTF-8). mode: create (padrão, falha se existir), overwrite ou append. Cria as pastas que faltarem.',
      shape: {
        path: z.string().min(1).max(1000),
        content: z.string().max(L.fsWriteMaxChars),
        mode: z.enum(['create', 'overwrite', 'append']).default('create'),
      },
      annotations: TOOL_ANNOTATIONS.write,
      mutating: true,
      redact: ['content'],
      ...fsOpts,
    },
    async ({ args }) => {
      const file = resolveFsPath(args.path, config, { access: 'write' });
      const present = await exists(file);
      if (present && (await fsp.stat(file)).isDirectory()) throw new ValidationError(`${file} é uma pasta.`);
      if (args.mode === 'create' && present) throw new ValidationError(`${file} já existe. Use mode="overwrite" ou winctl_fs_edit.`);
      await fsp.mkdir(path.dirname(file), { recursive: true });
      if (args.mode === 'append' && present) {
        const s = await sniff(file);
        await fsp.appendFile(file, Buffer.from(args.content, s.encoding === 'utf16le' ? 'utf16le' : 'utf8'));
      } else if (args.mode === 'create') {
        await fsp.writeFile(file, args.content, { encoding: 'utf8', flag: 'wx' });
      } else {
        await atomicWrite(file, Buffer.from(args.content, 'utf8'));
      }
      return text(`${args.mode === 'append' ? 'Acrescentado a' : present ? 'Substituído' : 'Criado'}: ${file} (${args.content.length} caracteres).`);
    },
  );

  define(
    {
      name: 'winctl_fs_edit',
      title: 'Editar arquivo',
      description: 'Substitui trechos exatos de um arquivo de texto. Cada old_text deve aparecer uma única vez (ou use replace_all). Mantém codificação e quebras de linha. Ou todas as edições entram, ou nenhuma.',
      shape: {
        path: z.string().min(1).max(1000),
        edits: z
          .array(z.strictObject({ old_text: z.string().min(1), new_text: z.string(), replace_all: z.boolean().default(false) }))
          .min(1)
          .max(50),
      },
      annotations: TOOL_ANNOTATIONS.write,
      mutating: true,
      redact: ['edits'],
      ...fsOpts,
    },
    async ({ args }) => {
      const file = resolveFsPath(args.path, config, { access: 'write', mustExist: true });
      const { content, encoding, bomBytes } = await readWhole(file, Math.max(L.fsReadMaxBytes, 10_000_000));
      const crlf = content.includes('\r\n');
      let next = content;
      let total = 0;
      args.edits.forEach((e, i) => {
        const fix = (s) => (crlf && !s.includes('\r') ? s.replace(/\n/g, '\r\n') : s);
        const oldT = fix(e.old_text);
        const newT = fix(e.new_text);
        const count = next.split(oldT).length - 1;
        if (count === 0) throw new NotFoundError(`Edição ${i + 1}: old_text não foi encontrado. Nenhuma edição foi aplicada.`, 'Leia o arquivo de novo (winctl_fs_read) e copie o trecho exato.');
        if (count > 1 && !e.replace_all) throw new ValidationError(`Edição ${i + 1}: old_text aparece ${count} vezes. Nenhuma edição foi aplicada.`, 'Inclua mais contexto para torná-lo único, ou use replace_all=true.');
        next = e.replace_all ? next.split(oldT).join(newT) : next.replace(oldT, () => newT);
        total += e.replace_all ? count : 1;
      });
      await atomicWrite(file, Buffer.concat([bomBytes, Buffer.from(next, encoding)]));
      return text(`${file}: ${total} substituição(ões) em ${args.edits.length} edição(ões).`);
    },
  );

  const op = z.discriminatedUnion('op', [
    z.strictObject({ op: z.literal('mkdir'), path: z.string() }),
    z.strictObject({ op: z.literal('copy'), from: z.string(), to: z.string(), overwrite: z.boolean().optional() }),
    z.strictObject({ op: z.literal('move'), from: z.string(), to: z.string(), overwrite: z.boolean().optional() }),
    z.strictObject({ op: z.literal('rename'), path: z.string(), new_name: z.string() }),
    z.strictObject({ op: z.literal('delete'), path: z.string(), permanent: z.boolean().optional() }),
    z.strictObject({ op: z.literal('zip'), sources: z.array(z.string()).min(1).max(100), to: z.string(), overwrite: z.boolean().optional() }),
    z.strictObject({ op: z.literal('unzip'), from: z.string(), to: z.string(), overwrite: z.boolean().optional() }),
    z.strictObject({ op: z.literal('stat'), path: z.string() }),
  ]);

  define(
    {
      name: 'winctl_fs_batch',
      title: 'Operações de arquivos em lote',
      description: `Executa várias operações em ordem, numa só chamada: mkdir, copy/move {from,to} (to = caminho final), rename {path,new_name}, delete (vai para a Lixeira; permanent=true exige WINCTL_ALLOW_DESTRUCTIVE=1), zip {sources,to}, unzip {from,to}, stat. Para na primeira falha, salvo stop_on_error=false. Para ZIPs grandes, aumente timeout_ms.`,
      shape: {
        ops: z.array(op).min(1).max(L.fsBatchMaxOps),
        stop_on_error: z.boolean().default(true),
      },
      annotations: TOOL_ANNOTATIONS.write,
      mutating: true,
      ...fsOpts,
    },
    async ({ args, call }) => {
      const lines = [];
      let failed = 0;
      for (const [i, o] of args.ops.entries()) {
        try {
          lines.push(`${i + 1}. OK ${await runOp(o, call)}`);
        } catch (e) {
          failed++;
          lines.push(`${i + 1}. ERRO ${o.op}: ${e.message}${e.hint ? ` ${e.hint}` : ''}`);
          if (args.stop_on_error) {
            if (i + 1 < args.ops.length) lines.push(`Parado: ${args.ops.length - i - 1} operação(ões) seguinte(s) não executada(s).`);
            break;
          }
        }
      }
      return text([`${args.ops.length - failed} de ${args.ops.length} concluída(s)${failed ? `, ${failed} com erro` : ''}.`, ...lines].join('\n'));
    },
  );

  async function runOp(o, call) {
    switch (o.op) {
      case 'mkdir': {
        const p = resolveFsPath(o.path, config, { access: 'write' });
        await fsp.mkdir(p, { recursive: true });
        return `mkdir ${p}`;
      }
      case 'stat': {
        const p = resolveFsPath(o.path, config, { mustExist: true });
        const st = await fsp.lstat(p);
        return `${p}: ${st.isDirectory() ? 'pasta' : st.isSymbolicLink() ? 'link' : `arquivo, ${fmtSize(st.size)}`}, modificado ${fmtDate(st.mtime)}, criado ${fmtDate(st.birthtime)}`;
      }
      case 'copy': {
        const from = resolveFsPath(o.from, config, { mustExist: true, label: 'from' });
        const to = resolveFsPath(o.to, config, { access: 'write', label: 'to' });
        if (from === to) throw new ValidationError('Origem e destino são o mesmo caminho.');
        if ((await fsp.stat(from)).isDirectory() && isInside(to, from)) throw new ValidationError('Não é possível copiar uma pasta para dentro dela mesma.');
        if ((await exists(to)) && !o.overwrite) throw new ValidationError(`${to} já existe. Use overwrite=true.`);
        await fsp.mkdir(path.dirname(to), { recursive: true });
        await fsp.cp(from, to, { recursive: true, force: Boolean(o.overwrite), errorOnExist: !o.overwrite, dereference: false });
        return `copy ${from} -> ${to}`;
      }
      case 'move':
      case 'rename': {
        const from = resolveFsPath(o.op === 'move' ? o.from : o.path, config, { access: 'delete', mustExist: true, label: o.op === 'move' ? 'from' : 'path' });
        let toRaw = o.to;
        if (o.op === 'rename') {
          if (!o.new_name || /[\\/:*?"<>|]/.test(o.new_name) || /[. ]$/.test(o.new_name)) throw new ValidationError('new_name deve ser só um nome válido, sem pasta.');
          toRaw = path.join(path.dirname(from), o.new_name);
        }
        const to = resolveFsPath(toRaw, config, { access: 'write', label: 'to' });
        if (from === to) throw new ValidationError('Origem e destino são o mesmo caminho.');
        if (await exists(to)) {
          if (!o.overwrite) throw new ValidationError(`${to} já existe.${o.op === 'move' ? ' Use overwrite=true para substituir um arquivo.' : ''}`);
          if ((await fsp.stat(to)).isDirectory()) throw new PolicyError('O destino é uma pasta existente; mover por cima de pastas não é permitido.');
        }
        await fsp.mkdir(path.dirname(to), { recursive: true });
        try {
          await fsp.rename(from, to);
        } catch (e) {
          if (e.code !== 'EXDEV') throw e;
          await fsp.cp(from, to, { recursive: true, force: Boolean(o.overwrite), errorOnExist: !o.overwrite });
          await fsp.rm(from, { recursive: true });
        }
        return `${o.op} ${from} -> ${to}`;
      }
      case 'delete': {
        const p = resolveFsPath(o.path, config, { access: 'delete', mustExist: true });
        if (o.permanent) {
          if (!config.allowDestructive) throw new PolicyError('Exclusão permanente está bloqueada.', 'Sem permanent, o item vai para a Lixeira (recuperável). Para permitir, defina WINCTL_ALLOW_DESTRUCTIVE=1.');
          await fsp.rm(p, { recursive: true });
          return `delete (permanente) ${p}`;
        }
        await call('files', 'fs.recycle', { path: p });
        return `delete (Lixeira) ${p}`;
      }
      case 'zip': {
        const sources = o.sources.map((s) => resolveFsPath(s, config, { mustExist: true, label: 'sources' }));
        const to = resolveFsPath(o.to, config, { access: 'write', label: 'to' });
        if (!/\.zip$/i.test(to)) throw new ValidationError('to deve terminar em .zip.');
        await fsp.mkdir(path.dirname(to), { recursive: true });
        const r = await call('files', 'zip.create', { sources, dest: to, overwrite: Boolean(o.overwrite) });
        return `zip ${to}: ${r.files} arquivo(s), ${fmtSize(r.source_bytes)} -> ${fmtSize(r.zip_bytes)}${r.skipped_count ? `; ${r.skipped_count} ignorado(s): ${r.skipped.slice(0, 5).join('; ')}` : ''}`;
      }
      case 'unzip': {
        const from = resolveFsPath(o.from, config, { mustExist: true, label: 'from' });
        const to = resolveFsPath(o.to, config, { access: 'write', label: 'to' });
        const r = await call('files', 'zip.extract', { source: from, dest: to, overwrite: Boolean(o.overwrite), max_bytes: L.zipMaxBytes });
        return `unzip ${from} -> ${r.dest}: ${r.files} arquivo(s), ${fmtSize(r.bytes)}`;
      }
      default:
        throw new ValidationError(`Operação desconhecida: ${o.op}`);
    }
  }
}
