// The insert PDF, built on the client (CAP-54; ADR-001; physical-link.md § Insert discs and § Sheet index, amended
// 2026-11-09; SCREENS.md #8): data → PDF bytes with `pdf-lib` (built-in Helvetica, nothing embedded) and QR codes from
// `qrcode` drawn as vector squares. Discs first — front pages (code large, brand, ISO country · year, grey cut circle
// for a circle punch; page 1 carries the 20 mm calibration square) each followed by its back page (brand · variant,
// producer, type / material, acquired on, a 12 mm QR `collectors://cap/<id>`, columns mirrored) — then one sheet
// index page per sheet. CAP-123 (physical-link.md § Inside labels): between the discs and the index, the inside labels
// (Ø 25 mm cut, single-sided: type, brand, variant, country fitted inside a 21 mm circle), one page per sheet mirroring
// its grid when it fits A4, else a dense flow with the pocket number. Page 1 carries the 20 mm calibration square when
// it is a disc or label page. `planInserts` is the pure page plan the tests read; `buildInsertsPdf` draws it. CAP-150
// (ADR-016, v0.10): the catalogue number `Nº 0042` as the label's 5th line, on the disc front next to the year and in
// each sheet index cell.
import { formatLocationCode, type Album, type Cap } from '@capcollector/shared';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import QRCode from 'qrcode';

import { catalogLabel } from '../cap/catalog.js';
import { countryName } from '../i18n/countries.js';
import { locale, t } from '../i18n/i18n.js';
import { MATERIAL_LABEL, TYPE_LABEL } from '../i18n/labels.js';
import { APP_SCHEME } from '../router/deep-link.js';
import {
  A4_PORTRAIT,
  CALIBRATION_BAND_MM,
  CALIBRATION_MM,
  LABEL_MM,
  LABEL_TEXT_MM,
  MARGIN_MM,
  PT_PER_MM,
  QR_MM,
  backSlot,
  chord,
  discDiameter,
  discGrid,
  indexGeometry,
  labelGridFits,
  labelGridSlot,
  layoutDiscs,
  layoutLabelsFlow,
  type DiscGrid,
  type DiscSlot,
  type IndexGeometry,
  type LabelSlot,
} from './layout.js';

/** What goes in the PDF (SCREENS.md #8, CAP-123): any combination, at least one for anything to print. */
export interface PrintWhat {
  readonly discs: boolean;
  readonly labels: boolean;
  readonly index: boolean;
}

export const PRINT_ALL: PrintWhat = { discs: true, labels: true, index: true };

export interface IndexSheet {
  readonly sheet: number;
  /** The caps on that sheet (any order). */
  readonly caps: readonly Cap[];
}

export interface InsertsInput {
  /** Needs `pocketMm` and `pitchMm` (the print screen asks for them first). */
  readonly album: Album;
  /** Caps of the scope, in sheet / pocket order: a disc and / or an inside label each. */
  readonly discs: readonly Cap[];
  /** Sheets to print an index page for. */
  readonly sheets: readonly IndexSheet[];
  readonly what: PrintWhat;
  readonly printedOn: Date;
}

export type PagePlan =
  | { readonly kind: 'front'; readonly calibration: boolean; readonly slots: readonly DiscSlot[] }
  | { readonly kind: 'back'; readonly slots: readonly DiscSlot[] }
  | {
      readonly kind: 'labels';
      /** Grid: the page mirrors `sheet`; flow: dense, each label with its pocket number. */
      readonly mode: 'grid' | 'flow';
      readonly sheet?: number;
      readonly calibration: boolean;
      readonly slots: readonly LabelSlot[];
    }
  | { readonly kind: 'index'; readonly sheet: number; readonly geometry: IndexGeometry };

/** The QR payload of a disc: the app's deep link to the cap (CAP-33). */
export function qrPayload(capId: string): string {
  return `${APP_SCHEME}://cap/${capId}`;
}

function measurements(album: Album): { pocketMm: number; pitchMm: number } {
  if (album.pocketMm === undefined || album.pitchMm === undefined) throw new Error('album pocket/pitch not measured');
  return { pocketMm: album.pocketMm, pitchMm: album.pitchMm };
}

/** Pages in print order: front, back, front, back…, then the inside labels, then the index pages. */
export function planInserts(input: InsertsInput): { grid: DiscGrid | null; pages: PagePlan[] } {
  const { pocketMm, pitchMm } = measurements(input.album);
  const pages: PagePlan[] = [];
  let grid: DiscGrid | null = null;
  if (input.what.discs && input.discs.length > 0) {
    grid = discGrid(discDiameter(pocketMm));
    const slots = layoutDiscs(input.discs.length, grid);
    const fronts = (slots.at(-1)?.sheet ?? 0) + 1;
    for (let sheet = 0; sheet < fronts; sheet++) {
      const onSheet = slots.filter((s) => s.sheet === sheet);
      const g = grid;
      pages.push({ kind: 'front', calibration: sheet === 0, slots: onSheet });
      pages.push({ kind: 'back', slots: onSheet.map((s) => backSlot(s, g)) });
    }
  }
  if (input.what.labels && input.discs.length > 0) pages.push(...planLabels(input, pages.length === 0));
  if (input.what.index) {
    const cols = input.album.cols ?? 6;
    const rows = input.album.rows ?? 7;
    for (const { sheet } of [...input.sheets].sort((a, b) => a.sheet - b.sheet)) {
      pages.push({ kind: 'index', sheet, geometry: indexGeometry(cols, rows, pitchMm) });
    }
  }
  return { grid, pages };
}

/** Inside-label pages: one per sheet in grid mode (blank where nothing of the scope sits), else a dense flow. */
function planLabels(input: InsertsInput, calibrationFirst: boolean): PagePlan[] {
  const cols = input.album.cols ?? 6;
  const rows = input.album.rows ?? 7;
  if (!labelGridFits(cols, rows)) {
    return layoutLabelsFlow(input.discs.length, calibrationFirst).map((slots, i) => ({
      kind: 'labels' as const,
      mode: 'flow' as const,
      calibration: calibrationFirst && i === 0,
      slots: slots.map((slot) => {
        const location = input.discs[slot.index]?.location;
        return location?.kind === 'album' ? { ...slot, pocket: location.pocket } : slot;
      }),
    }));
  }
  const bySheet = new Map<number, { index: number; pocket: number }[]>();
  input.discs.forEach((cap, index) => {
    if (cap.location?.kind !== 'album') return;
    const list = bySheet.get(cap.location.sheet) ?? [];
    list.push({ index, pocket: cap.location.pocket });
    bySheet.set(cap.location.sheet, list);
  });
  return [...bySheet.entries()]
    .sort(([a], [b]) => a - b)
    .map(([sheet, caps], i) => {
      const calibration = calibrationFirst && i === 0;
      return {
        kind: 'labels' as const,
        mode: 'grid' as const,
        sheet,
        calibration,
        slots: caps.map(({ index, pocket }) => labelGridSlot(index, pocket, cols, calibration)),
      };
    });
}

// ── inside label text (pure: the tests measure with the real Helvetica) ──

/** Text width in points at `size` (the built-in Helvetica / Helvetica-Bold in the PDF). */
export type Measure = (text: string, size: number, bold: boolean) => number;

export interface LabelText {
  /** Type in the UI language, already in capitals (small caps). */
  readonly type?: string;
  readonly brand: string;
  readonly variant?: string;
  /** The localised country name, and the ISO code used when the name doesn't fit. */
  readonly country?: { readonly name: string; readonly code: string };
  /** v0.10 (ADR-016, CAP-150): the catalogue number as shown, `Nº 0042`; absent for a cap without one. */
  readonly catalog?: string;
}

export interface LabelLine {
  readonly role: 'type' | 'brand' | 'variant' | 'country' | 'catalog';
  readonly text: string;
  readonly size: number;
  readonly bold: boolean;
  /** Vertical offset of the line's centre from the label's centre, mm (down is positive). */
  readonly dy: number;
}

export const LABEL_TYPE_PT = 5.5;
export const LABEL_BRAND_MAX_PT = 9;
export const LABEL_VARIANT_MAX_PT = 6;
export const LABEL_COUNTRY_PT = 5.5;
/** The catalogue number at the bottom (physical-link.md § Inside labels, line 5: small, 5–6 pt). */
export const LABEL_CATALOG_PT = 5.5;
/** Nothing is drawn smaller (physical-link.md § Inside labels). */
export const LABEL_MIN_PT = 5;
const STEP_PT = 0.25;
const TEXT_R = LABEL_TEXT_MM / 2;

const lineHeight = (size: number) => (size * 1.2) / PT_PER_MM;

/** Room for a line centred `dy` from the centre: the chord at its farther edge, in points. */
function room(dy: number, size: number): number {
  return Math.max(0, chord(TEXT_R, Math.abs(dy) + lineHeight(size) / 2) - 0.4) * PT_PER_MM;
}

/** Cut `text` and end it in "…" until it fits `max` points. */
function ellipsize(text: string, size: number, bold: boolean, max: number, measure: Measure): string {
  if (measure(text, size, bold) <= max) return text;
  let cut = text;
  while (cut.length > 0 && measure(`${cut.trimEnd()}…`, size, bold) > max) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** Centres of stacked lines of these heights, the block centred on 0. */
function stack(heights: readonly number[]): number[] {
  const total = heights.reduce((a, b) => a + b, 0);
  let top = -total / 2;
  return heights.map((h) => {
    const centre = top + h / 2;
    top += h;
    return centre;
  });
}

/** The largest size from `max` down to the minimum at which `text` fits at `dy`; null below the minimum. */
function fitSize(text: string, max: number, bold: boolean, dy: number, measure: Measure): number | null {
  for (let size = max; size >= LABEL_MIN_PT - 1e-9; size -= STEP_PT) {
    if (measure(text, size, bold) <= room(dy, size)) return size;
  }
  return null;
}

/**
 * The lines of an inside label (physical-link.md § Inside labels): type in small capitals, the brand bold at the
 * largest size from 9 pt that fits in at most 2 lines inside the text circle's chords, the variant on 1 line from
 * 6 pt, then the country name (or its ISO code), and last the catalogue number (v0.10, CAP-150). Nothing below 5 pt;
 * still too long ends in "…". Missing fields are skipped and the block stays vertically centred. The number never
 * pushes the brand down: when the brand only fits with the variant's line at 5 pt, the variant is shrunk first.
 */
export function labelLines(text: LabelText, measure: Measure): LabelLine[] {
  const nominal = layoutLabel(text, measure, LABEL_VARIANT_MAX_PT);
  if (!text.catalog || !text.variant) return nominal;
  // The number's line costs the brand room: give the variant's line the minimum size first, and keep that layout when
  // the brand comes out larger or no longer cut.
  const shrunk = layoutLabel(text, measure, LABEL_MIN_PT);
  return brandScore(shrunk) > brandScore(nominal) ? shrunk : nominal;
}

/** How well the brand fits: its size, minus a step when it had to end in "…". */
function brandScore(lines: readonly LabelLine[]): number {
  const brand = lines.filter((l) => l.role === 'brand');
  return (brand[0]?.size ?? 0) - (brand.some((l) => l.text.endsWith('…')) ? 1 : 0);
}

/** One layout of the label with the variant's line at most `variantPt`. */
function layoutLabel(text: LabelText, measure: Measure, variantPt: number): LabelLine[] {
  const words = text.brand.trim().split(/\s+/).filter(Boolean);
  const brand = words.join(' ');
  const splits = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')]);

  /** Line centres for `brandLines` brand lines at `size`, the optional lines at their nominal sizes. */
  const centres = (size: number, brandLines: number) => {
    const heights = [
      ...(text.type ? [lineHeight(LABEL_TYPE_PT)] : []),
      ...Array.from({ length: brandLines }, () => lineHeight(size)),
      ...(text.variant ? [lineHeight(variantPt)] : []),
      ...(text.country ? [lineHeight(LABEL_COUNTRY_PT)] : []),
      ...(text.catalog ? [lineHeight(LABEL_CATALOG_PT)] : []),
    ];
    const ys = stack(heights);
    const first = text.type ? 1 : 0;
    return { ys, brand: ys.slice(first, first + brandLines), after: ys.slice(first + brandLines) };
  };
  const fits = (line: string, size: number, dy: number) => measure(line, size, true) <= room(dy, size);

  let brandSize = LABEL_MIN_PT;
  let brandTexts: string[] | null = null;
  for (let size = LABEL_BRAND_MAX_PT; size >= LABEL_MIN_PT - 1e-9 && brandTexts === null; size -= 0.5) {
    const one = centres(size, 1);
    if (fits(brand, size, one.brand[0] ?? 0)) {
      brandTexts = [brand];
      brandSize = size;
      break;
    }
    const two = centres(size, 2);
    const split = splits.find(
      ([a, b]) => fits(a ?? '', size, two.brand[0] ?? 0) && fits(b ?? '', size, two.brand[1] ?? 0),
    );
    if (split) {
      brandTexts = [split[0] ?? '', split[1] ?? ''];
      brandSize = size;
    }
  }
  if (brandTexts === null) {
    // Still too long at 5 pt: as many words as fit on line 1, the rest on line 2 ending in "…".
    brandSize = LABEL_MIN_PT;
    const layout = centres(brandSize, words.length > 1 ? 2 : 1);
    const max = (i: number) => room(layout.brand[i] ?? 0, brandSize);
    if (words.length > 1) {
      let n = 1;
      while (n < words.length - 1 && fits(words.slice(0, n + 1).join(' '), brandSize, layout.brand[0] ?? 0)) n += 1;
      brandTexts = [
        ellipsize(words.slice(0, n).join(' '), brandSize, true, max(0), measure),
        ellipsize(words.slice(n).join(' '), brandSize, true, max(1), measure),
      ];
    } else {
      brandTexts = [ellipsize(brand, brandSize, true, max(0), measure)];
    }
  }

  const layout = centres(brandSize, brandTexts.length);
  const lines: LabelLine[] = [];
  const add = (role: LabelLine['role'], value: string, maxSize: number, bold: boolean, dy: number) => {
    const size = fitSize(value, maxSize, bold, dy, measure);
    lines.push({
      role,
      text: size === null ? ellipsize(value, LABEL_MIN_PT, bold, room(dy, LABEL_MIN_PT), measure) : value,
      size: size ?? LABEL_MIN_PT,
      bold,
      dy,
    });
  };
  if (text.type) add('type', text.type, LABEL_TYPE_PT, false, layout.ys[0] ?? 0);
  brandTexts.forEach((line, i) =>
    lines.push({ role: 'brand', text: line, size: brandSize, bold: true, dy: layout.brand[i] ?? 0 }),
  );
  let next = 0;
  if (text.variant) add('variant', text.variant, variantPt, false, layout.after[next++] ?? 0);
  if (text.country) {
    const dy = layout.after[next++] ?? 0;
    const name = fitSize(text.country.name, LABEL_COUNTRY_PT, false, dy, measure);
    if (name !== null) lines.push({ role: 'country', text: text.country.name, size: name, bold: false, dy });
    else add('country', text.country.code, LABEL_COUNTRY_PT, false, dy);
  }
  if (text.catalog) add('catalog', text.catalog, LABEL_CATALOG_PT, false, layout.after[next] ?? 0);
  return lines;
}

/**
 * What an inside label shows for `cap`: type, brand, variant, country and (v0.10) the catalogue number. Nothing else
 * (no code, QR or year): the number never changes, so it can be printed (ADR-016).
 */
export function labelText(cap: Cap): LabelText {
  const catalog = catalogLabel(cap);
  return {
    ...(cap.type ? { type: t(TYPE_LABEL[cap.type]).toLocaleUpperCase(locale()) } : {}),
    brand: cap.brand,
    ...(cap.variant ? { variant: cap.variant } : {}),
    ...(cap.country ? { country: { name: countryName(cap.country), code: cap.country } } : {}),
    ...(catalog === null ? {} : { catalog }),
  };
}

// ── drawing ──

const INK = rgb(0.106, 0.102, 0.09);
const MUTED = rgb(0.36, 0.35, 0.33);
const CUT = rgb(0.6, 0.6, 0.6);

/** Text WinAnsi Helvetica can draw: accents kept where the font has them, stripped otherwise, the rest as `?`. */
export function drawable(font: PDFFont, text: string): string {
  const charset = new Set(font.getCharacterSet());
  return [...text]
    .map((ch) => {
      if (charset.has(ch.codePointAt(0) ?? 0)) return ch;
      const bare = ch.normalize('NFD').replace(/\p{M}/gu, '');
      return [...bare].every((c) => charset.has(c.codePointAt(0) ?? 0)) && bare !== '' ? bare : '?';
    })
    .join('');
}

class Drawer {
  constructor(
    private readonly page: PDFPage,
    private readonly regular: PDFFont,
    private readonly bold: PDFFont,
    private readonly heightMm: number,
  ) {}

  private y(mm: number): number {
    return (this.heightMm - mm) * PT_PER_MM;
  }

  /** Centred text at `cy` (baseline-centred), shrunk from `size` down to `min` pt to fit `maxWidthMm`, then cut. */
  centred(
    text: string,
    cx: number,
    cy: number,
    maxWidthMm: number,
    size: number,
    opts: { bold?: boolean; min?: number; color?: ReturnType<typeof rgb> } = {},
  ): void {
    const font = opts.bold ? this.bold : this.regular;
    let value = drawable(font, text);
    if (value === '' || maxWidthMm <= 0) return;
    const max = maxWidthMm * PT_PER_MM;
    let s = size;
    const min = opts.min ?? 4;
    while (s > min && font.widthOfTextAtSize(value, s) > max) s -= 0.25;
    while (value.length > 1 && font.widthOfTextAtSize(value, s) > max) value = `${value.slice(0, -2)}…`;
    const width = font.widthOfTextAtSize(value, s);
    this.page.drawText(value, {
      x: cx * PT_PER_MM - width / 2,
      y: this.y(cy) - font.heightAtSize(s) * 0.35,
      size: s,
      font,
      color: opts.color ?? INK,
    });
  }

  /** `text` already fitted: centred on `cx`, its line centred on `cy`. */
  line(text: string, cx: number, cy: number, size: number, bold: boolean, color = INK): void {
    const font = bold ? this.bold : this.regular;
    const value = drawable(font, text);
    const width = font.widthOfTextAtSize(value, size);
    this.page.drawText(value, {
      x: cx * PT_PER_MM - width / 2,
      y: this.y(cy) - font.heightAtSize(size) * 0.35,
      size,
      font,
      color,
    });
  }

  text(text: string, x: number, y: number, size: number, bold = false, color = INK): void {
    const font = bold ? this.bold : this.regular;
    this.page.drawText(drawable(font, text), { x: x * PT_PER_MM, y: this.y(y), size, font, color });
  }

  circle(cx: number, cy: number, r: number, color = CUT, width = 0.5): void {
    this.page.drawEllipse({
      x: cx * PT_PER_MM,
      y: this.y(cy),
      xScale: r * PT_PER_MM,
      yScale: r * PT_PER_MM,
      borderColor: color,
      borderWidth: width,
    });
  }

  rect(
    x: number,
    y: number,
    w: number,
    hgt: number,
    fill?: ReturnType<typeof rgb>,
    border?: ReturnType<typeof rgb>,
  ): void {
    this.page.drawRectangle({
      x: x * PT_PER_MM,
      y: this.y(y + hgt),
      width: w * PT_PER_MM,
      height: hgt * PT_PER_MM,
      ...(fill ? { color: fill } : {}),
      ...(border ? { borderColor: border, borderWidth: 0.5 } : {}),
    });
  }

  qr(payload: string, cx: number, top: number, sizeMm: number): void {
    const code = QRCode.create(payload, { errorCorrectionLevel: 'M' });
    const n = code.modules.size;
    const m = sizeMm / n;
    const x0 = cx - sizeMm / 2;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (code.modules.get(r, c)) this.rect(x0 + c * m, top + r * m, m, m, INK);
      }
    }
  }
}

function capName(cap: Cap): string {
  return [cap.brand, cap.variant].filter(Boolean).join(t('collection.separator'));
}

function drawFront(d: Drawer, cap: Cap, slot: DiscSlot, diameter: number): void {
  const r = diameter / 2;
  const { cx, cy } = slot;
  d.circle(cx, cy, r);
  const code = cap.location ? formatLocationCode(cap.location) : '';
  d.centred(code, cx, cy - r * 0.38, chord(r, r * 0.55) - 2, 13, { bold: true, min: 6 });
  d.centred(cap.brand, cx, cy + r * 0.22, chord(r, r * 0.3) - 2, 8, { min: 4.5 });
  d.centred(discSmallLine(cap), cx, cy + r * 0.55, chord(r, r * 0.65) - 2, 6, { min: 4, color: MUTED });
}

/** The disc front's small line: ISO country · year · `Nº 0042` (physical-link.md § Insert discs, v0.10). */
export function discSmallLine(cap: Cap): string {
  return [cap.country, cap.year === undefined ? undefined : String(cap.year), catalogLabel(cap) ?? undefined]
    .filter(Boolean)
    .join(t('collection.separator'));
}

/** The sheet index cell's bottom line: year · `Nº 0042` (physical-link.md § Sheet index, v0.10). */
export function indexSmallLine(cap: Cap): string {
  return [cap.year === undefined ? undefined : String(cap.year), catalogLabel(cap) ?? undefined]
    .filter(Boolean)
    .join(t('collection.separator'));
}

function drawBack(d: Drawer, cap: Cap, slot: DiscSlot, diameter: number): void {
  const r = diameter / 2;
  const { cx, cy } = slot;
  d.circle(cx, cy, r);
  const lines = [
    capName(cap),
    cap.producer,
    [cap.type && t(TYPE_LABEL[cap.type]), cap.material && t(MATERIAL_LABEL[cap.material])]
      .filter(Boolean)
      .join(t('collection.separator')),
    cap.acquiredOn,
  ];
  const qrTop = cy + r - QR_MM - 2.2;
  const lineGap = Math.min(2.4, (qrTop - (cy - r + 3)) / lines.length);
  lines.forEach((line, i) => {
    if (!line) return;
    const y = cy - r + 4 + i * lineGap;
    d.centred(line, cx, y, chord(r, y - cy) - 2.5, i === 0 ? 5.5 : 5, { bold: i === 0, min: 3.5 });
  });
  d.qr(qrPayload(cap.capId), cx, qrTop, QR_MM);
}

function drawLabel(d: Drawer, cap: Cap, slot: LabelSlot, measure: Measure): void {
  const { cx, cy } = slot;
  d.circle(cx, cy, LABEL_MM / 2);
  for (const line of labelLines(labelText(cap), measure)) {
    d.line(line.text, cx, cy + line.dy, line.size, line.bold, line.role === 'brand' ? INK : MUTED);
  }
  // Flow mode: the pocket number in 5 pt at the bottom edge, to match each label to its pocket.
  if (slot.pocket !== undefined) d.line(String(slot.pocket), cx, cy + LABEL_MM / 2 - 1.2, LABEL_MIN_PT, false, MUTED);
}

function drawCalibration(d: Drawer): void {
  d.rect(MARGIN_MM, MARGIN_MM, CALIBRATION_MM, CALIBRATION_MM, undefined, INK);
  d.text(t('print.calibration'), MARGIN_MM + CALIBRATION_MM + 3, MARGIN_MM + CALIBRATION_MM / 2 + 1.5, 9);
}

const dateFormat = () => new Intl.DateTimeFormat(locale('date'), { day: 'numeric', month: 'short', year: 'numeric' });

function drawIndex(d: Drawer, input: InsertsInput, sheet: IndexSheet, g: IndexGeometry): void {
  const album = input.album;
  const cols = album.cols ?? 6;
  const rows = album.rows ?? 7;
  d.text(
    t('print.indexHeader', {
      letter: album.letter,
      sheet: String(sheet.sheet),
      date: dateFormat().format(input.printedOn),
    }),
    MARGIN_MM,
    MARGIN_MM + 6,
    12,
    true,
  );
  d.text(
    t('print.indexScale', { percent: String(Math.round(g.scale * 100)) }),
    MARGIN_MM,
    MARGIN_MM + 11,
    8,
    false,
    MUTED,
  );
  const byPocket = new Map<number, Cap>();
  for (const cap of sheet.caps) if (cap.location?.kind === 'album') byPocket.set(cap.location.pocket, cap);
  const pocketR = ((album.pocketMm ?? 0) * g.scale) / 2;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const n = row * cols + col + 1;
      const x = g.x0 + col * g.cell;
      const y = g.y0 + row * g.cell;
      const cx = x + g.cell / 2;
      const cy = y + g.cell / 2;
      d.rect(x, y, g.cell, g.cell, undefined, CUT);
      d.circle(cx, cy, pocketR, CUT, 0.4);
      const cap = byPocket.get(n);
      if (!cap) continue;
      d.text(String(n), x + 1, y + 3, 5.5, false, MUTED);
      const code = formatLocationCode({ kind: 'album', album: album.letter, sheet: sheet.sheet, pocket: n });
      d.centred(code, cx, cy - pocketR * 0.4, pocketR * 1.6, 7, { bold: true, min: 4 });
      d.centred(capName(cap), cx, cy + pocketR * 0.15, pocketR * 1.8, 6.5, { min: 3.5 });
      d.centred(indexSmallLine(cap), cx, cy + pocketR * 0.55, pocketR * 1.6, 5.5, { min: 3.5, color: MUTED });
    }
  }
}

/** The PDF bytes for `input`. Throws when there is nothing to print. */
export async function buildInsertsPdf(input: InsertsInput): Promise<Uint8Array> {
  const { grid, pages } = planInserts(input);
  if (pages.length === 0) throw new Error('nothing to print');
  const doc = await PDFDocument.create();
  doc.setTitle(t('print.pdfTitle', { letter: input.album.letter }));
  doc.setCreator(t('app.name'));
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const measure: Measure = (text, size, isBold) => {
    const font = isBold ? bold : regular;
    return font.widthOfTextAtSize(drawable(font, text), size);
  };
  for (const plan of pages) {
    const page = doc.addPage([A4_PORTRAIT.width * PT_PER_MM, A4_PORTRAIT.height * PT_PER_MM]);
    const d = new Drawer(page, regular, bold, A4_PORTRAIT.height);
    if (plan.kind === 'index') {
      const sheet = input.sheets.find((s) => s.sheet === plan.sheet);
      if (sheet) drawIndex(d, input, sheet, plan.geometry);
      continue;
    }
    if (plan.kind === 'labels') {
      if (plan.calibration) drawCalibration(d);
      if (plan.mode === 'grid' && plan.sheet !== undefined) {
        const top = MARGIN_MM + (plan.calibration ? CALIBRATION_BAND_MM : 0);
        d.text(
          t('print.labelsHeader', { letter: input.album.letter, sheet: String(plan.sheet) }),
          MARGIN_MM,
          top + 7,
          12,
          true,
        );
      }
      for (const slot of plan.slots) {
        const cap = input.discs[slot.index];
        if (cap) drawLabel(d, cap, slot, measure);
      }
      continue;
    }
    if (!grid) continue;
    if (plan.kind === 'front' && plan.calibration) drawCalibration(d);
    for (const slot of plan.slots) {
      const cap = input.discs[slot.index];
      if (!cap) continue;
      if (plan.kind === 'front') drawFront(d, cap, slot, grid.diameter);
      else drawBack(d, cap, slot, grid.diameter);
    }
  }
  return doc.save();
}
