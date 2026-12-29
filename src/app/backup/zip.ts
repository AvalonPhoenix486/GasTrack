/**
 * ZIP minimo, sem dependencias: grava sem compressao ("stored", com CRC-32) e le "stored" ou "deflate".
 * A leitura NAO confia no arquivo: limites de tamanho/quantidade, nomes seguros, CRC conferido,
 * sem criptografia, sem ZIP64, sem multiplos discos. Nunca extrai para o disco nem executa nada.
 */
export interface ZipEntry {
  readonly name: string;
  readonly data: Uint8Array;
}

export type ZipErrorKind = 'not-zip' | 'corrupt' | 'unsafe' | 'too-large';

export class ZipError extends Error {
  readonly kind: ZipErrorKind;

  constructor(kind: ZipErrorKind, detail: string) {
    super(`ZIP recusado (${kind}): ${detail}`);
    this.name = 'ZipError';
    this.kind = kind;
  }
}

export interface ZipLimits {
  readonly maxEntries: number;
  readonly maxEntryBytes: number;
  readonly maxTotalBytes: number;
  readonly maxArchiveBytes: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 8,
  maxEntryBytes: 20 * 1024 * 1024,
  maxTotalBytes: 40 * 1024 * 1024,
  maxArchiveBytes: 50 * 1024 * 1024,
};

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = (CRC_TABLE[(c ^ (data[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const UTF8_FLAG = 0x0800;

function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** Monta um ZIP (sem compressao). `modified` e informado por quem chama (este modulo nao consulta o relogio). */
export function buildZip(entries: readonly ZipEntry[], modified: Date): Uint8Array {
  const enc = new TextEncoder();
  const { time, date } = dosDateTime(modified);
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name);
    const crc = crc32(e.data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, SIG_LOCAL, true); lv.setUint16(4, 20, true); lv.setUint16(6, UTF8_FLAG, true); lv.setUint16(8, 0, true);
    lv.setUint16(10, time, true); lv.setUint16(12, date, true); lv.setUint32(14, crc, true);
    lv.setUint32(18, e.data.length, true); lv.setUint32(22, e.data.length, true); lv.setUint16(26, name.length, true); lv.setUint16(28, 0, true);
    local.set(name, 30);
    const cd = new Uint8Array(46 + name.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, SIG_CENTRAL, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, UTF8_FLAG, true); cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true); cv.setUint16(14, date, true); cv.setUint32(16, crc, true);
    cv.setUint32(20, e.data.length, true); cv.setUint32(24, e.data.length, true); cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cd.set(name, 46);
    chunks.push(local, e.data);
    central.push(cd);
    offset += local.length + e.data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, SIG_EOCD, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) { out.set(c, p); p += c.length; }
  return out;
}

function safeName(name: string): boolean {
  if (name === '' || name.length > 200 || name.startsWith('/') || name.endsWith('/')) return false;
  if (/[\\\0:]/.test(name)) return false;
  return !name.split('/').some((part) => part === '' || part === '.' || part === '..');
}

async function inflateRaw(data: Uint8Array, expected: number): Promise<Uint8Array> {
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  void writer.write(data as unknown as BufferSource).then(() => writer.close()).catch(() => undefined);
  const reader = stream.readable.getReader();
  const out = new Uint8Array(expected);
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.length > expected) throw new ZipError('corrupt', 'dados descomprimidos maiores que o declarado');
      out.set(value, n);
      n += value.length;
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error instanceof ZipError ? error : new ZipError('corrupt', 'fluxo deflate invalido');
  }
  if (n !== expected) throw new ZipError('corrupt', 'tamanho descomprimido diferente do declarado');
  return out;
}

/** Le e valida todas as entradas. Lanca ZipError; nunca devolve dados parciais. */
export async function readZip(bytes: Uint8Array, limits: ZipLimits = DEFAULT_ZIP_LIMITS): Promise<ZipEntry[]> {
  if (bytes.length > limits.maxArchiveBytes) throw new ZipError('too-large', 'arquivo grande demais');
  if (bytes.length < 22) throw new ZipError('not-zip', 'arquivo pequeno demais');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError('not-zip', 'fim do diretorio central nao encontrado');
  const disk = view.getUint16(eocd + 4, true);
  const cdDisk = view.getUint16(eocd + 6, true);
  const countHere = view.getUint16(eocd + 8, true);
  const count = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (disk !== 0 || cdDisk !== 0 || countHere !== count) throw new ZipError('unsafe', 'ZIP em varios discos');
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new ZipError('unsafe', 'ZIP64 nao suportado');
  if (count === 0 || count > limits.maxEntries) throw new ZipError(count === 0 ? 'corrupt' : 'unsafe', 'quantidade de entradas');
  if (cdOffset + cdSize > eocd) throw new ZipError('corrupt', 'diretorio central fora dos limites');

  const dec = new TextDecoder('utf-8', { fatal: true });
  const seen = new Set<string>();
  const out: ZipEntry[] = [];
  let total = 0;
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cdOffset + cdSize || view.getUint32(p, true) !== SIG_CENTRAL) throw new ZipError('corrupt', 'entrada do diretorio central');
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const crc = view.getUint32(p + 16, true);
    const csize = view.getUint32(p + 20, true);
    const usize = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    if (p + 46 + nameLen + extraLen + commentLen > cdOffset + cdSize) throw new ZipError('corrupt', 'nome fora dos limites');
    let name: string;
    try { name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen)); } catch { throw new ZipError('unsafe', 'nome invalido'); }
    p += 46 + nameLen + extraLen + commentLen;
    if (!safeName(name)) throw new ZipError('unsafe', 'nome de entrada inseguro');
    if (seen.has(name)) throw new ZipError('unsafe', 'entrada duplicada');
    seen.add(name);
    if (flags & 1) throw new ZipError('unsafe', 'entrada criptografada');
    if (method !== 0 && method !== 8) throw new ZipError('unsafe', 'metodo de compressao nao suportado');
    if (usize > limits.maxEntryBytes || csize > limits.maxEntryBytes) throw new ZipError('too-large', 'entrada grande demais');
    total += usize;
    if (total > limits.maxTotalBytes) throw new ZipError('too-large', 'total descomprimido grande demais');
    if (method === 0 && csize !== usize) throw new ZipError('corrupt', 'tamanhos incoerentes');
    if (localOffset + 30 > cdOffset || view.getUint32(localOffset, true) !== SIG_LOCAL) throw new ZipError('corrupt', 'cabecalho local');
    const start = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    if (start + csize > cdOffset) throw new ZipError('corrupt', 'dados fora dos limites');
    const raw = bytes.subarray(start, start + csize);
    const data = method === 0 ? raw.slice() : await inflateRaw(raw, usize);
    if (crc32(data) !== crc) throw new ZipError('corrupt', `CRC invalido em ${name}`);
    out.push({ name, data });
  }
  return out;
}
