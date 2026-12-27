/**
 * Formato do backup (JSON) e sua validacao. Sem DOM, sem relogio, sem armazenamento.
 * O JSON e a fonte oficial da restauracao; o conteudo importado NAO e confiado: versao, checksum,
 * campos e tipos sao conferidos e os ciclos passam pela validacao do dominio.
 *
 * { format, backup_format_version, app_version, created_at, data: { cycles, settings, theme }, integrity }
 */
import { historyFromCycles, listCycles } from '../../core/domain/cycles/index.ts';
import type { Cycle } from '../../core/domain/cycles/index.ts';
import { isLanguagePreference } from '../i18n/index.ts';
import { NOTICE_DAY_OPTIONS, isMotionPreference } from '../settings.ts';
import type { Settings } from '../settings.ts';
import type { ThemePreference } from '../preferences.ts';
import { sha256Hex } from './sha256.ts';

export const BACKUP_FORMAT = 'gastrack-backup';
export const BACKUP_FORMAT_VERSION = 1;

export type BackupErrorKind =
  | 'not-zip' | 'corrupt' | 'unsafe' | 'too-large'           // ZIP
  | 'missing-files' | 'unexpected-entry'                      // conteudo do ZIP
  | 'not-backup' | 'future-version' | 'invalid' | 'checksum' | 'invalid-data'   // JSON / PDF
  | 'restore-failed' | 'restore-unrecovered' | 'storage';    // restauracao / gravacao

export class BackupArchiveError extends Error {
  readonly kind: BackupErrorKind;

  constructor(kind: BackupErrorKind, detail = '') {
    super(`Backup recusado (${kind})${detail === '' ? '' : `: ${detail}`}`);
    this.name = 'BackupArchiveError';
    this.kind = kind;
  }
}

export interface BackupContent {
  readonly cycles: readonly Cycle[];
  readonly settings: Settings;
  readonly theme: ThemePreference;
}

export interface BackupDocument {
  readonly appVersion: string;
  readonly createdAt: string;
  readonly formatVersion: number;
  readonly checksum: string;
  readonly content: BackupContent;
}

/** JSON com chaves em ordem alfabetica e sem espacos: base estavel do checksum. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const r = value as Record<string, unknown>;
    return `{${Object.keys(r).sort().filter((k) => r[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson(r[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

const dataChecksum = (data: unknown): string => sha256Hex(new TextEncoder().encode(canonicalJson(data)));

function dataOf(c: BackupContent): Record<string, unknown> {
  return {
    cycles: c.cycles.map((x) => ({ id: x.id, start_date: x.startDate, end_date: x.endDate })),
    settings: {
      language: c.settings.language, motion: c.settings.motion,
      reminder_enabled: c.settings.reminderEnabled, notice_days: c.settings.noticeDays,
    },
    theme: c.theme,
  };
}

/** `createdAt`: ISO 8601 com deslocamento, informado por quem chama. */
export function writeBackupJson(content: BackupContent, appVersion: string, createdAt: string): { json: string; checksum: string } {
  const data = dataOf(content);
  const checksum = dataChecksum(data);
  const doc = {
    format: BACKUP_FORMAT,
    backup_format_version: BACKUP_FORMAT_VERSION,
    app_version: appVersion,
    created_at: createdAt,
    data,
    integrity: { algorithm: 'SHA-256', data_sha256: checksum },
  };
  return { json: JSON.stringify(doc, null, 2), checksum };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const CREATED_AT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(Z|[+-]\d{2}:\d{2})$/;

/** Le e valida. Lanca BackupArchiveError; nunca devolve dados parciais. */
export function parseBackupJson(text: string): BackupDocument {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { throw new BackupArchiveError('not-backup', 'JSON ilegivel'); }
  if (!isRecord(doc) || doc['format'] !== BACKUP_FORMAT) throw new BackupArchiveError('not-backup', 'nao e um backup do GasTrack');
  const version = doc['backup_format_version'];
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw new BackupArchiveError('invalid', 'versao do formato');
  if (version > BACKUP_FORMAT_VERSION) throw new BackupArchiveError('future-version', String(version));
  const appVersion = doc['app_version'];
  const createdAt = doc['created_at'];
  if (typeof appVersion !== 'string' || appVersion === '' || appVersion.length > 32) throw new BackupArchiveError('invalid', 'app_version');
  const m = typeof createdAt === 'string' ? CREATED_AT.exec(createdAt) : null;
  if (m === null || Number(m[2]) < 1 || Number(m[2]) > 12 || Number(m[3]) < 1 || Number(m[3]) > 31 || Number(m[4]) > 23 || Number(m[5]) > 59 || Number(m[6]) > 59) {
    throw new BackupArchiveError('invalid', 'created_at');
  }
  const integrity = doc['integrity'];
  if (!isRecord(integrity) || integrity['algorithm'] !== 'SHA-256' || typeof integrity['data_sha256'] !== 'string' || !/^[0-9a-f]{64}$/.test(integrity['data_sha256'])) {
    throw new BackupArchiveError('invalid', 'integrity');
  }
  const data = doc['data'];
  if (!isRecord(data)) throw new BackupArchiveError('invalid', 'data');
  if (dataChecksum(data) !== integrity['data_sha256']) throw new BackupArchiveError('checksum', 'checksum diferente');
  return {
    appVersion,
    createdAt: createdAt as string,
    formatVersion: version,
    checksum: integrity['data_sha256'],
    content: contentOf(data),
  };
}

function contentOf(data: Record<string, unknown>): BackupContent {
  const bad = (what: string): never => { throw new BackupArchiveError('invalid-data', what); };
  const rawCycles = data['cycles'];
  if (!Array.isArray(rawCycles)) return bad('cycles');
  const mapped = rawCycles.map((c): unknown => (isRecord(c) ? { id: c['id'], startDate: c['start_date'], endDate: c['end_date'] } : null));
  let cycles: readonly Cycle[];
  try { cycles = listCycles(historyFromCycles(mapped)); } catch { return bad('ciclos invalidos ou sobrepostos'); }
  const s = data['settings'];
  if (!isRecord(s)) return bad('settings');
  const language = s['language'];
  const motion = s['motion'];
  const reminder = s['reminder_enabled'];
  const notice = s['notice_days'];
  if (!isLanguagePreference(language) || !isMotionPreference(motion) || typeof reminder !== 'boolean'
    || typeof notice !== 'number' || !NOTICE_DAY_OPTIONS.includes(notice)) return bad('settings');
  const theme = data['theme'];
  if (theme !== 'system' && theme !== 'light' && theme !== 'dark') return bad('theme');
  return { cycles, settings: { language, motion, reminderEnabled: reminder, noticeDays: notice }, theme };
}
