/**
 * Criar e inspecionar backups ZIP (PDF + JSON). Funcoes puras: relogio, idioma e textos chegam por parametro;
 * nada toca armazenamento, DOM ou rede. A restauracao propriamente dita fica em restore.ts.
 */
import { cycleDuration } from '../../core/domain/cycles/index.ts';
import { formatLongDate } from '../../ui/forecast/format.ts';
import type { Locale, Messages } from '../i18n/index.ts';
import { BackupArchiveError, BACKUP_FORMAT_VERSION, parseBackupJson, writeBackupJson } from './format.ts';
import type { BackupContent, BackupDocument } from './format.ts';
import { buildPdf } from './pdf.ts';
import type { PdfBlock } from './pdf.ts';
import { buildZip, readZip, ZipError } from './zip.ts';

export const BACKUP_FOLDER = 'GasTrack Backups';

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/** Data civil local "YYYY-MM-DD" de um Date (sem UTC). */
export function civilDate(d: Date): string {
  return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** ISO 8601 com o deslocamento do fuso local, ex.: 2026-12-27T07:46:05-03:00. */
export function localIso(d: Date): string {
  const off = -d.getTimezoneOffset();
  const sign = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  return `${civilDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

export interface BackupSummary {
  readonly total: number;
  readonly closed: number;
  readonly hasOpen: boolean;
}

export function summarize(content: BackupContent): BackupSummary {
  const open = content.cycles.filter((c) => c.endDate === null).length;
  return { total: content.cycles.length, closed: content.cycles.length - open, hasOpen: open > 0 };
}

export interface CreatedBackup {
  readonly zip: Uint8Array;
  /** Nome padrao do ZIP, sem sufixo de unicidade: GasTrack_Backup_YYYY-MM-DD.zip */
  readonly zipName: string;
  readonly pdfName: string;
  readonly jsonName: string;
  readonly createdAt: string;
  readonly checksum: string;
  readonly summary: BackupSummary;
}

function pdfBlocks(content: BackupContent, meta: { appVersion: string; createdAt: string; checksum: string }, m: Messages, locale: Locale): PdfBlock[] {
  const t = m.backup.pdf;
  const s = summarize(content);
  const line = (style: 'body' | 'small' | 'mono', text: string): PdfBlock => ({ kind: 'text', style, text });
  const kv = (k: string, v: string): PdfBlock => line('body', `${k}: ${v}`);
  const sorted = content.cycles;
  const first = sorted[0];
  const lastClosed = [...sorted].reverse().find((c) => c.endDate !== null);
  const cw = [4, 22, 22, 7];
  const row = (a: string, b: string, c: string, d: string, id: string): string =>
    `${a.padEnd(cw[0] as number)} ${b.padEnd(cw[1] as number)} ${c.padEnd(cw[2] as number)} ${d.padStart(cw[3] as number)}  ${id}`;
  const blocks: PdfBlock[] = [
    line('small', 'GasTrack'),
    { kind: 'text', style: 'title', text: t.title },
    { kind: 'space', size: 6 },
    kv(t.generatedAt, meta.createdAt.replace('T', ' ')),
    kv(t.appVersion, meta.appVersion),
    kv(t.formatVersion, String(BACKUP_FORMAT_VERSION)),
    { kind: 'rule' },
    { kind: 'text', style: 'h1', text: t.summary },
    kv(t.total, String(s.total)),
    kv(t.closed, String(s.closed)),
    kv(t.open, s.hasOpen ? t.yes : t.no),
  ];
  if (first !== undefined) blocks.push(kv(t.firstStart, formatLongDate(first.startDate, locale)));
  if (lastClosed?.endDate) blocks.push(kv(t.lastEnd, formatLongDate(lastClosed.endDate, locale)));
  blocks.push({ kind: 'rule' }, { kind: 'text', style: 'h1', text: t.cycles });
  if (sorted.length === 0) blocks.push(line('body', t.none));
  else {
    blocks.push(line('mono', row(t.colNumber, t.colStart, t.colEnd, t.colDays, t.colId)));
    sorted.forEach((c, i) => {
      const days = c.endDate === null ? null : cycleDuration({ id: c.id, startDate: c.startDate, endDate: c.endDate }).totalDays;
      blocks.push(line('mono', row(String(i + 1), c.startDate, c.endDate ?? t.ongoing, days === null ? '-' : String(days), c.id)));
    });
  }
  blocks.push(
    { kind: 'rule' },
    { kind: 'text', style: 'h1', text: t.settings },
    kv(t.language, content.settings.language === 'system' ? m.settings.languageSystem : m.settings.languageNames[content.settings.language]),
    kv(t.motion, m.settings.motion[content.settings.motion]),
    kv(t.reminders, content.settings.reminderEnabled ? t.on : t.off),
    kv(t.notice, t.days(content.settings.noticeDays)),
    kv(t.theme, m.theme[content.theme]),
    { kind: 'rule' },
    { kind: 'text', style: 'h1', text: t.integrity },
    kv(t.algorithm, 'SHA-256'),
    line('body', `${t.checksum}:`),
    line('mono', meta.checksum),
    { kind: 'space', size: 8 },
    line('small', t.note),
  );
  return blocks;
}

/** Cria o ZIP (PDF + JSON) a partir de uma copia consistente dos dados. */
export function createBackup(content: BackupContent, ctx: { now: Date; appVersion: string; messages: Messages; locale: Locale }): CreatedBackup {
  const day = civilDate(ctx.now);
  const createdAt = localIso(ctx.now);
  const { json, checksum } = writeBackupJson(content, ctx.appVersion, createdAt);
  const pdfName = `Backup_${day}.pdf`;
  const jsonName = `Backup_${day}.json`;
  const pdf = buildPdf(pdfBlocks(content, { appVersion: ctx.appVersion, createdAt, checksum }, ctx.messages, ctx.locale), {
    title: ctx.messages.backup.pdf.title,
    author: 'GasTrack',
    creationDate: `D:${day.replaceAll('-', '')}${pad(ctx.now.getHours())}${pad(ctx.now.getMinutes())}${pad(ctx.now.getSeconds())}${createdAt.slice(-6).replace(':', "'")}'`,
    footerLeft: `${ctx.messages.backup.pdf.footer} ${day} · ${checksum.slice(0, 12)}`,
    footerPage: ctx.messages.backup.pdf.page,
  });
  const zip = buildZip([{ name: pdfName, data: pdf }, { name: jsonName, data: new TextEncoder().encode(json) }], ctx.now);
  return { zip, zipName: `GasTrack_Backup_${day}.zip`, pdfName, jsonName, createdAt, checksum, summary: summarize(content) };
}

const ENTRY = /^Backup_(\d{4}-\d{2}-\d{2})\.(pdf|json)$/;

export interface InspectedBackup {
  readonly info: BackupDocument;
  readonly summary: BackupSummary;
}

/** Valida o ZIP inteiro SEM tocar nos dados atuais. Lanca BackupArchiveError. */
export async function inspectBackup(bytes: Uint8Array): Promise<InspectedBackup> {
  let entries;
  try {
    entries = await readZip(bytes);
  } catch (error) {
    if (error instanceof ZipError) throw new BackupArchiveError(error.kind, error.message);
    throw error;
  }
  let pdf: Uint8Array | undefined;
  let json: Uint8Array | undefined;
  let day = '';
  for (const e of entries) {
    const m = ENTRY.exec(e.name);
    if (m === null || (day !== '' && day !== m[1])) throw new BackupArchiveError('unexpected-entry', e.name);
    day = m[1] as string;
    if (m[2] === 'pdf') { if (pdf !== undefined) throw new BackupArchiveError('unexpected-entry', e.name); pdf = e.data; }
    else { if (json !== undefined) throw new BackupArchiveError('unexpected-entry', e.name); json = e.data; }
  }
  if (pdf === undefined || json === undefined) throw new BackupArchiveError('missing-files');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(json); } catch { throw new BackupArchiveError('not-backup', 'JSON nao e UTF-8'); }
  const document = parseBackupJson(text);
  // O PDF precisa ser um PDF e trazer o checksum do mesmo JSON (mesmo conjunto de dados).
  const head = String.fromCharCode(...pdf.subarray(0, 5));
  const ascii = Array.from(pdf, (b) => (b < 128 ? String.fromCharCode(b) : ' ')).join('');
  if (head !== '%PDF-' || !ascii.includes(document.checksum)) throw new BackupArchiveError('checksum', 'PDF nao corresponde ao JSON');
  return { info: document, summary: summarize(document.content) };
}

/**
 * Nome livre na pasta: GasTrack_Backup_YYYY-MM-DD.zip; se existir, acrescenta o horario e, se preciso, um contador.
 * Nunca devolve um nome ja usado (nunca sobrescreve).
 */
export async function uniqueZipName(base: string, now: Date, exists: (name: string) => Promise<boolean>): Promise<string> {
  const stem = base.replace(/\.zip$/, '');
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const candidates = [`${stem}.zip`, `${stem}_${time}.zip`];
  for (let i = 2; i <= 99; i++) candidates.push(`${stem}_${time}_${i}.zip`);
  for (const name of candidates) if (!(await exists(name))) return name;
  throw new BackupArchiveError('storage', 'sem nome livre');
}
