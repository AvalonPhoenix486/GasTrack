import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { test } from 'node:test';
import { messagesFor } from '../i18n/index.ts';
import type { Settings } from '../settings.ts';
import { BackupArchiveError, canonicalJson, parseBackupJson, writeBackupJson } from './format.ts';
import type { BackupContent, BackupErrorKind } from './format.ts';
import { restoreBackup } from './restore.ts';
import { createBackup, inspectBackup, uniqueZipName } from './service.ts';
import { sha256Hex } from './sha256.ts';
import { browserBackupStore, nativeBackupStore, toBase64 } from './store.ts';
import { buildZip, crc32, readZip, ZipError } from './zip.ts';

const enc = new TextEncoder();
const dec = new TextDecoder();
const NOW = new Date(2026, 11, 27, 7, 46, 5); // 2026-12-27 07:46:05 (fuso local do teste)
const settings: Settings = { language: 'en', motion: 'off', reminderEnabled: false, noticeDays: 5 };
const content: BackupContent = {
  cycles: [
    { id: '11111111-1111-4111-8111-111111111111', startDate: '2026-01-01', endDate: '2026-01-30' },
    { id: '22222222-2222-4222-8222-222222222222', startDate: '2026-02-01', endDate: '2026-03-02' },
    { id: '33333333-3333-4333-8333-333333333333', startDate: '2026-03-05', endDate: null },
  ],
  settings,
  theme: 'dark',
};
const m = messagesFor('pt-BR');
const make = (c: BackupContent = content, now: Date = NOW) => createBackup(c, { now, appVersion: '0.1.0', messages: m, locale: 'pt-BR' });
const rejects = async (p: Promise<unknown>, kind: BackupErrorKind): Promise<void> => {
  await assert.rejects(p, (e: unknown) => e instanceof BackupArchiveError && e.kind === kind, `esperava ${kind}`);
};
/** Troca o JSON dentro de um ZIP valido, mantendo o PDF. */
const withJson = (mutate: (doc: Record<string, unknown>) => void, rechecksum = false): Uint8Array => {
  const doc = JSON.parse(writeBackupJson(content, '0.1.0', '2026-12-27T07:46:05-03:00').json) as Record<string, any>;
  mutate(doc);
  if (rechecksum) doc['integrity'].data_sha256 = sha256Hex(enc.encode(canonicalJson(doc['data'])));
  const good = make();
  return buildZip([{ name: 'Backup_2026-12-27.pdf', data: pdfOf(good.zip) }, { name: 'Backup_2026-12-27.json', data: enc.encode(JSON.stringify(doc)) }], NOW);
};
const pdfOf = (zip: Uint8Array): Uint8Array => { const e = syncEntries(zip); return e.find((x) => x.name.endsWith('.pdf'))!.data; };
/** Le as entradas "stored" do ZIP que nos mesmos geramos (sincrono, so para os testes). */
function syncEntries(zip: Uint8Array): { name: string; data: Uint8Array }[] {
  const v = new DataView(zip.buffer, zip.byteOffset);
  const out: { name: string; data: Uint8Array }[] = [];
  let p = 0;
  while (v.getUint32(p, true) === 0x04034b50) {
    const size = v.getUint32(p + 18, true); const n = v.getUint16(p + 26, true);
    out.push({ name: dec.decode(zip.subarray(p + 30, p + 30 + n)), data: zip.slice(p + 30 + n, p + 30 + n + size) });
    p += 30 + n + size;
  }
  return out;
}

test('sha256 e crc32: vetores conhecidos', () => {
  assert.equal(sha256Hex(enc.encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Hex(new Uint8Array(0)), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex(enc.encode('a'.repeat(1000))), '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3');
  assert.equal(crc32(enc.encode('123456789')), 0xcbf43926);
});

test('ZIP: ida e volta (stored) e leitura de entrada com deflate', async () => {
  const data = enc.encode('olá '.repeat(500));
  const zip = buildZip([{ name: 'a.txt', data }, { name: 'b.bin', data: new Uint8Array([1, 2, 3]) }], NOW);
  const back = await readZip(zip);
  assert.deepEqual(back.map((e) => e.name), ['a.txt', 'b.bin']);
  assert.deepEqual(back[0]!.data, data);
  // entrada deflate montada a mao
  const comp = deflateRawSync(data);
  const name = enc.encode('d.txt');
  const local = new Uint8Array(30 + name.length); const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(8, 8, true); lv.setUint32(14, crc32(data), true);
  lv.setUint32(18, comp.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, name.length, true); local.set(name, 30);
  const cd = new Uint8Array(46 + name.length); const cv = new DataView(cd.buffer);
  cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(10, 8, true); cv.setUint32(16, crc32(data), true);
  cv.setUint32(20, comp.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, name.length, true); cd.set(name, 46);
  const end = new Uint8Array(22); const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, 1, true); ev.setUint16(10, 1, true); ev.setUint32(12, cd.length, true); ev.setUint32(16, local.length + comp.length, true);
  const z = new Uint8Array([...local, ...comp, ...cd, ...end]);
  assert.deepEqual((await readZip(z))[0]!.data, data);
});

test('ZIP: rejeita lixo, truncado, CRC errado, nomes perigosos, duplicados e excesso de tamanho', async () => {
  await assert.rejects(readZip(enc.encode('isto nao e um zip, mas tem mais de vinte e dois bytes')), (e: unknown) => e instanceof ZipError && e.kind === 'not-zip');
  const zip = buildZip([{ name: 'a.txt', data: enc.encode('conteudo') }], NOW);
  await assert.rejects(readZip(zip.subarray(0, zip.length - 10)), ZipError);
  const flipped = zip.slice(); flipped[40] = (flipped[40] as number) ^ 0xff;
  await assert.rejects(readZip(flipped), (e: unknown) => e instanceof ZipError && e.kind === 'corrupt');
  for (const bad of ['../x.txt', '/abs.txt', 'a/../b.txt', 'a\\b.txt', 'C:evil.txt', 'dir/']) {
    await assert.rejects(readZip(buildZip([{ name: bad, data: new Uint8Array(1) }], NOW)), (e: unknown) => e instanceof ZipError && e.kind === 'unsafe', bad);
  }
  await assert.rejects(readZip(buildZip([{ name: 'a', data: new Uint8Array(1) }, { name: 'a', data: new Uint8Array(1) }], NOW)), (e: unknown) => e instanceof ZipError && e.kind === 'unsafe');
  await assert.rejects(readZip(zip, { maxEntries: 8, maxEntryBytes: 3, maxTotalBytes: 3, maxArchiveBytes: 100 }), (e: unknown) => e instanceof ZipError && e.kind === 'too-large');
});

test('criar backup: ZIP com PDF e JSON, nomes no padrao e conteudo completo', async () => {
  const b = make();
  assert.equal(b.zipName, 'GasTrack_Backup_2026-12-27.zip');
  assert.deepEqual(syncEntries(b.zip).map((e) => e.name), ['Backup_2026-12-27.pdf', 'Backup_2026-12-27.json']);
  const json = JSON.parse(dec.decode(syncEntries(b.zip)[1]!.data)) as Record<string, any>;
  assert.equal(json.format, 'gastrack-backup');
  assert.equal(json.backup_format_version, 1);
  assert.equal(json.app_version, '0.1.0');
  assert.match(json.created_at, /^2026-12-27T07:46:05[+-]\d\d:\d\d$/);
  assert.equal(json.data.cycles.length, 3);
  assert.deepEqual(json.data.cycles[2], { id: '33333333-3333-4333-8333-333333333333', start_date: '2026-03-05', end_date: null });
  assert.deepEqual(json.data.settings, { language: 'en', motion: 'off', reminder_enabled: false, notice_days: 5 });
  assert.equal(json.data.theme, 'dark');
  assert.equal(json.integrity.algorithm, 'SHA-256');
  assert.equal(json.integrity.data_sha256, b.checksum);
  assert.deepEqual(b.summary, { total: 3, closed: 2, hasOpen: true });
});

test('PDF: estrutura valida (xref confere), varias paginas e informacoes corretas', () => {
  const many: BackupContent = { ...content, cycles: Array.from({ length: 120 }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, startDate: `${2000 + (i >> 2)}-${String((i % 4) * 3 + 1).padStart(2, '0')}-01`, endDate: `${2000 + (i >> 2)}-${String((i % 4) * 3 + 1).padStart(2, '0')}-20`,
  })) };
  for (const c of [content, many]) {
    const pdf = pdfOf(make(c).zip);
    const text = Array.from(pdf, (b) => String.fromCharCode(b)).join('');
    assert.ok(text.startsWith('%PDF-1.4') && text.trimEnd().endsWith('%%EOF'));
    const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)![1]);
    assert.ok(text.startsWith('xref', startxref));
    const n = Number(/xref\n0 (\d+)/.exec(text.slice(startxref))![1]);
    const offsets = [...text.slice(startxref).matchAll(/^(\d{10}) \d{5} n $/gm)].map((x) => Number(x[1]));
    assert.equal(offsets.length, n - 1);
    offsets.forEach((o, i) => assert.ok(text.startsWith(`${i + 1} 0 obj`, o), `obj ${i + 1}`));
    const pages = Number(/\/Count (\d+)/.exec(text)![1]);
    assert.equal(c === content ? pages : pages > 1, c === content ? 1 : true);
    assert.ok(text.includes('GasTrack \u2013 Backup'.replace('\u2013', '\x96')), 'titulo (WinAnsi)');
    assert.ok(text.includes(make(c).checksum), 'checksum no PDF');
    assert.ok(text.includes('2026-01-30') || c === many);
    assert.ok(text.includes('em andamento') || c === many);
  }
});

test('mais de um backup no mesmo dia: nomes diferentes, sem sobrescrever', async () => {
  const taken = new Set<string>();
  const exists = (n: string): Promise<boolean> => Promise.resolve(taken.has(n));
  const names: string[] = [];
  for (let i = 0; i < 4; i++) {
    const name = await uniqueZipName('GasTrack_Backup_2026-12-27.zip', i < 3 ? NOW : new Date(2026, 11, 27, 9, 0, 0), exists);
    taken.add(name); names.push(name);
  }
  assert.deepEqual(names, ['GasTrack_Backup_2026-12-27.zip', 'GasTrack_Backup_2026-12-27_074605.zip', 'GasTrack_Backup_2026-12-27_074605_2.zip', 'GasTrack_Backup_2026-12-27_090000.zip']);
  assert.equal(new Set(names).size, 4);
});

test('importar backup valido: ida e volta devolve exatamente os mesmos dados', async () => {
  const { info: document, summary } = await inspectBackup(make().zip);
  assert.deepEqual(document.content, content);
  assert.equal(document.appVersion, '0.1.0');
  assert.equal(document.formatVersion, 1);
  assert.deepEqual(summary, { total: 3, closed: 2, hasOpen: true });
  const empty: BackupContent = { cycles: [], settings, theme: 'light' };
  assert.deepEqual((await inspectBackup(make(empty).zip)).info.content, empty);
});

test('rejeita: ZIP corrompido, sem arquivos obrigatorios, entradas extras, JSON/PDF alterados, versao futura, dados invalidos', async () => {
  const good = make().zip;
  const flipped = good.slice(); flipped[100] = (flipped[100] as number) ^ 0x55;
  await rejects(inspectBackup(flipped), 'corrupt');
  await rejects(inspectBackup(good.subarray(0, good.length - 30)), 'not-zip');
  await rejects(inspectBackup(enc.encode('nao e zip, mas e comprido o bastante para passar do tamanho minimo')), 'not-zip');
  const parts = syncEntries(good);
  await rejects(inspectBackup(buildZip([parts[1]!], NOW)), 'missing-files');
  await rejects(inspectBackup(buildZip([parts[0]!], NOW)), 'missing-files');
  await rejects(inspectBackup(buildZip([...parts, { name: 'extra.txt', data: enc.encode('x') }], NOW)), 'unexpected-entry');
  await rejects(inspectBackup(buildZip([parts[0]!, { name: 'Backup_2026-12-28.json', data: parts[1]!.data }], NOW)), 'unexpected-entry');
  await rejects(inspectBackup(buildZip([{ name: parts[0]!.name, data: enc.encode('%PDF-1.4 outro') }, parts[1]!], NOW)), 'checksum'); // PDF de outros dados
  await rejects(inspectBackup(withJson((d) => { d['data'].theme = 'light'; })), 'checksum');                                          // JSON adulterado
  await rejects(inspectBackup(withJson((d) => { d['backup_format_version'] = 2; })), 'future-version');
  await rejects(inspectBackup(withJson((d) => { d['backup_format_version'] = 0; })), 'invalid');
  await rejects(inspectBackup(withJson((d) => { d['format'] = 'outra-coisa'; })), 'not-backup');
  await rejects(inspectBackup(withJson((d) => { delete d['integrity']; })), 'invalid');
  await rejects(inspectBackup(withJson((d) => { d['created_at'] = 'ontem'; })), 'invalid');
  await rejects(inspectBackup(withJson((d) => { d['data'].settings.language = 'klingon'; }, true)), 'invalid-data');
  await rejects(inspectBackup(withJson((d) => { d['data'].settings.notice_days = 4; }, true)), 'invalid-data');
  await rejects(inspectBackup(withJson((d) => { d['data'].theme = 'neon'; }, true)), 'invalid-data');
  await rejects(inspectBackup(withJson((d) => { delete d['data'].cycles; }, true)), 'invalid-data');
  await rejects(inspectBackup(withJson((d) => { d['data'].cycles[0].start_date = '2026-02-30'; }, true)), 'invalid-data');
  await rejects(inspectBackup(withJson((d) => { d['data'].cycles[1].start_date = '2026-01-10'; }, true)), 'invalid-data');                 // sobreposicao
  await rejects(inspectBackup(withJson((d) => { d['data'].cycles[1].id = d['data'].cycles[0].id; }, true)), 'invalid-data');              // id repetido
});

test('formato: campos extras desconhecidos em data nao quebram (compatibilidade); versao 1 lida hoje', () => {
  const { json } = writeBackupJson(content, '0.1.0', '2026-12-27T07:46:05-03:00');
  const doc = JSON.parse(json) as Record<string, any>;
  doc['data'].novo_campo_futuro = { x: 1 };
  doc['integrity'].data_sha256 = sha256Hex(enc.encode(canonicalJson(doc['data'])));
  assert.deepEqual(parseBackupJson(JSON.stringify(doc)).content, content);
});

// ---- restauracao transacional ----
interface World { cycles: string; settings: string | null; theme: string | null }
function ports(world: World, opts: { failSettings?: boolean; failTheme?: boolean; failCycles?: boolean; failRollback?: boolean } = {}) {
  return {
    snapshot: (): World => ({ ...world }),
    replaceCycles: (c: BackupContent['cycles']): Promise<void> => {
      if (opts.failCycles) return Promise.reject(new Error('quota'));
      world.cycles = JSON.stringify(c); return Promise.resolve();
    },
    saveSettings: (s: Settings): boolean => { if (opts.failSettings) return false; world.settings = JSON.stringify(s); return true; },
    saveTheme: (t: string): boolean => { if (opts.failTheme) return false; world.theme = t; return true; },
    rollback: (before: World): Promise<void> => {
      if (opts.failRollback) return Promise.reject(new Error('sem acesso'));
      Object.assign(world, before); return Promise.resolve();
    },
  };
}
const original = (): World => ({ cycles: '[{"id":"antigo"}]', settings: '{"language":"pt-BR"}', theme: 'light' });

test('restaurar: registros e configuracoes passam a ser os do backup', async () => {
  const w = original();
  await restoreBackup(content, ports(w));
  assert.equal(w.cycles, JSON.stringify(content.cycles));
  assert.equal(w.settings, JSON.stringify(settings));
  assert.equal(w.theme, 'dark');
});

test('falha durante a restauracao: o estado anterior e preservado (cada ponto de falha)', async () => {
  for (const opts of [{ failCycles: true }, { failSettings: true }, { failTheme: true }]) {
    const w = original();
    await rejects(restoreBackup(content, ports(w, opts)), 'restore-failed');
    assert.deepEqual(w, original(), JSON.stringify(opts));
  }
  const w = original();
  await rejects(restoreBackup(content, ports(w, { failTheme: true, failRollback: true })), 'restore-unrecovered');
});

test('cancelar: inspecionar nao altera nada (so a confirmacao chama restoreBackup)', async () => {
  const w = original();
  await inspectBackup(make().zip);
  assert.deepEqual(w, original());
});

test('ida e volta completa: exporta, limpa o ambiente, importa e compara', async () => {
  const w: World = { cycles: JSON.stringify(content.cycles), settings: JSON.stringify(settings), theme: 'dark' };
  const { zip } = make();
  Object.assign(w, { cycles: '[]', settings: null, theme: null }); // ambiente limpo
  const { info: document } = await inspectBackup(zip);
  await restoreBackup(document.content, ports(w));
  assert.deepEqual(JSON.parse(w.cycles), content.cycles);
  assert.deepEqual(JSON.parse(w.settings!), settings);
  assert.equal(w.theme, 'dark');
});

// ---- armazenamento ----
test('armazenamento Android: pasta "GasTrack Backups", dados em base64, nao sobrescreve', async () => {
  const calls: unknown[] = [];
  const files = new Set<string>();
  const store = nativeBackupStore({
    exists: ({ name }) => Promise.resolve({ exists: files.has(name) }),
    save: (o) => { calls.push(o); files.add(o.name); return Promise.resolve({ name: o.name, path: `Documents/${o.folder}/${o.name}`, uri: 'content://media/external_primary/file/1', size: 3 }); },
    openFolder: () => Promise.resolve(), openFile: () => Promise.resolve(),
  });
  const b = make();
  const name = await uniqueZipName(b.zipName, NOW, (n) => store.exists(n));
  const saved = await store.save(name, b.zip);
  assert.equal(saved.location, 'Documents/GasTrack Backups/GasTrack_Backup_2026-12-27.zip');
  assert.equal(saved.uri, 'content://media/external_primary/file/1');
  assert.equal(saved.size, 3);
  assert.equal((calls[0] as { folder: string }).folder, 'GasTrack Backups');
  assert.deepEqual(Uint8Array.from(Buffer.from((calls[0] as { data: string }).data, 'base64')), b.zip);
  assert.equal(await uniqueZipName(b.zipName, NOW, (n) => store.exists(n)), 'GasTrack_Backup_2026-12-27_074605.zip');
  assert.equal(toBase64(new Uint8Array(70000).fill(255)).length, Math.ceil(70000 / 3) * 4);
  const failing = nativeBackupStore({ exists: () => Promise.resolve({ exists: false }), save: () => Promise.reject(new Error('EACCES')), openFolder: () => Promise.resolve(), openFile: () => Promise.resolve() });
  await rejects(failing.save('x.zip', new Uint8Array(1)), 'storage');
});

test('armazenamento no navegador: baixa o arquivo com o nome padrao', async () => {
  const got: string[] = [];
  const saved = await browserBackupStore((n) => got.push(n)).save('GasTrack_Backup_2026-12-27.zip', make().zip);
  assert.deepEqual(got, ['GasTrack_Backup_2026-12-27.zip']);
  assert.equal(saved.name, 'GasTrack_Backup_2026-12-27.zip');
});

test('texto do local: Documents vira Documentos e o nome do arquivo sai do caminho', async () => {
  const { placeText, sizeText } = await import('../view/parts.ts');
  assert.equal(placeText('Documents/GasTrack Backups/a.zip', 'a.zip', 'Documentos'), 'Documentos/GasTrack Backups');
  assert.equal(placeText('Downloads', 'a.zip', 'Documentos'), 'Downloads');
  assert.equal(sizeText(900), '900 B');
  assert.equal(sizeText(2048), '2 KB');
});
