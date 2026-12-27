/**
 * Gerador de PDF minimo, sem dependencias: texto em A4 com as fontes padrao Helvetica/Courier (WinAnsi),
 * varias paginas e rodape. Fluxos sem compressao (o texto fica legivel por qualquer leitor e verificavel).
 * Caracteres fora do WinAnsi viram "?".
 */
export type PdfStyle = 'title' | 'h1' | 'h2' | 'body' | 'small' | 'mono';

export type PdfBlock =
  | { readonly kind: 'text'; readonly style: PdfStyle; readonly text: string }
  | { readonly kind: 'space'; readonly size: number }
  | { readonly kind: 'rule' };

export interface PdfOptions {
  readonly title: string;
  readonly author: string;
  /** "D:YYYYMMDDHHmmSS+hh'mm'" ou "D:YYYYMMDDHHmmSSZ". */
  readonly creationDate: string;
  readonly footerLeft: string;
  readonly footerPage: (page: number, pages: number) => string;
}

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN_X = 56;
const TOP = 780;
const BOTTOM = 64;
const TEXT_W = PAGE_W - 2 * MARGIN_X;

const STYLES: Readonly<Record<PdfStyle, { font: 'F1' | 'F2' | 'F3'; size: number; color: string }>> = {
  title: { font: 'F2', size: 22, color: '0.286 0 0.22' },
  h1: { font: 'F2', size: 14, color: '0.286 0 0.22' },
  h2: { font: 'F2', size: 11, color: '0 0 0' },
  body: { font: 'F1', size: 10, color: '0 0 0' },
  small: { font: 'F1', size: 8.5, color: '0.35 0.35 0.35' },
  mono: { font: 'F3', size: 8.5, color: '0 0 0' },
};

const WIN_ANSI: Readonly<Record<number, number>> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89,
  0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95,
  0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};

function winAnsi(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) {
    const c = ch.codePointAt(0) as number;
    if (c === 0x09) out.push(0x20, 0x20);
    else if (c < 0x20 || c === 0x7f) out.push(0x20);
    else if (c < 0x80 || (c >= 0xa0 && c <= 0xff)) out.push(c);
    else out.push(WIN_ANSI[c] ?? 0x3f);
  }
  return out;
}

/** Largura estimada (pt), conservadora para Helvetica; exata para Courier. */
function width(text: string, font: 'F1' | 'F2' | 'F3', size: number): number {
  const n = [...text].length;
  return n * size * (font === 'F3' ? 0.6 : font === 'F2' ? 0.62 : 0.57);
}

function wrap(text: string, style: PdfStyle): string[] {
  const { font, size } = STYLES[style];
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (style === 'mono') { lines.push(paragraph); continue; } // linhas de tabela: ja formatadas
    let line = '';
    for (const word of paragraph.split(' ')) {
      const candidate = line === '' ? word : `${line} ${word}`;
      if (line !== '' && width(candidate, font, size) > TEXT_W) { lines.push(line); line = word; } else line = candidate;
    }
    lines.push(line);
  }
  return lines;
}

interface Placed { readonly style: PdfStyle | 'rule'; readonly text: string; readonly y: number }

function layout(blocks: readonly PdfBlock[]): Placed[][] {
  const pages: Placed[][] = [[]];
  let y = TOP;
  const page = (): Placed[] => pages[pages.length - 1] as Placed[];
  const need = (h: number): void => { if (y - h < BOTTOM) { pages.push([]); y = TOP; } };
  for (const b of blocks) {
    if (b.kind === 'space') { y -= b.size; continue; }
    if (b.kind === 'rule') { need(10); y -= 6; page().push({ style: 'rule', text: '', y }); y -= 6; continue; }
    const { size } = STYLES[b.style];
    const lh = size * 1.4;
    for (const line of wrap(b.text, b.style)) {
      need(lh);
      y -= lh;
      page().push({ style: b.style, text: line, y });
    }
  }
  return pages;
}

function literal(text: string): number[] {
  const out: number[] = [0x28];
  for (const b of winAnsi(text)) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) out.push(0x5c);
    out.push(b);
  }
  out.push(0x29);
  return out;
}

export function buildPdf(blocks: readonly PdfBlock[], options: PdfOptions): Uint8Array {
  const pages = layout(blocks);
  const total = pages.length;
  const enc = new TextEncoder();
  const objects: number[][] = []; // objeto n = objects[n - 1]
  const asciiBytes = (s: string): number[] => [...enc.encode(s)];
  const add = (parts: (string | number[])[]): number => {
    const bytes: number[] = [];
    for (const p of parts) for (const b of typeof p === 'string' ? asciiBytes(p) : p) bytes.push(b);
    objects.push(bytes);
    return objects.length;
  };
  // 1 Catalog, 2 Pages, 3-5 fontes, 6 Info; paginas a partir do 7 (pagina i: 7 + 2i, conteudo: 8 + 2i)
  add(['<< /Type /Catalog /Pages 2 0 R >>']);
  add([`<< /Type /Pages /Kids [${pages.map((_, i) => `${7 + 2 * i} 0 R`).join(' ')}] /Count ${total} >>`]);
  add(['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>']);
  add(['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>']);
  add(['<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>']);
  add(['<< /Title ', literal(options.title), ' /Author ', literal(options.author), ' /Producer ', literal('GasTrack'), ' /CreationDate ', literal(options.creationDate), ' >>']);
  pages.forEach((items, i) => {
    const content: number[][] = [];
    const text = (font: string, size: number, color: string, x: number, y: number, s: string): void => {
      content.push([...asciiBytes(`BT ${color} rg /${font} ${size} Tf 1 0 0 1 ${x} ${y.toFixed(2)} Tm `), ...literal(s), ...asciiBytes(' Tj ET\n')]);
    };
    for (const it of items) {
      if (it.style === 'rule') content.push(asciiBytes(`0.75 0.75 0.75 RG 0.6 w ${MARGIN_X} ${it.y.toFixed(2)} m ${PAGE_W - MARGIN_X} ${it.y.toFixed(2)} l S\n`));
      else { const st = STYLES[it.style]; text(st.font, st.size, st.color, MARGIN_X, it.y, it.text); }
    }
    text('F1', 8, '0.35 0.35 0.35', MARGIN_X, 36, options.footerLeft);
    const label = options.footerPage(i + 1, total);
    text('F1', 8, '0.35 0.35 0.35', PAGE_W - MARGIN_X - width(label, 'F1', 8) * 0.93, 36, label);
    const body: number[] = [];
    for (const c of content) for (const b of c) body.push(b);
    add([`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${8 + 2 * i} 0 R >>`]);
    add([`<< /Length ${body.length} >>\nstream\n`, body, '\nendstream']);
  });

  const out: number[] = [];
  const push = (bytes: readonly number[]): void => { for (const b of bytes) out.push(b); }; // sem spread: o corpo pode ser grande
  push([...'%PDF-1.4\n'].map((c) => c.charCodeAt(0)));
  push([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
  const offsets: number[] = [];
  objects.forEach((obj, i) => {
    offsets.push(out.length);
    push(asciiBytes(`${i + 1} 0 obj\n`)); push(obj); push(asciiBytes('\nendobj\n'));
  });
  const xref = out.length;
  const entries = offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  push(asciiBytes(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  return Uint8Array.from(out);
}
