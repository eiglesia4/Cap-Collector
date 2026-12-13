// Catalogue number in the app (CAP-149; ADR-016 §5–6; SCREENS.md § Catalogue number): the `Nº 0042` label and its
// fallbacks, the "Álbum A · Hoja 3 · Fila 3 · Columna 5" line, Detail (number under the title, tap to copy, "Where is
// it?"), the Collection tile, sort `catalog` and the "¿Ya la tienes?" / Already in collection reference.
import { Cap, type Album } from '@capcollector/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ApiClient, RequestOptions } from '../src/api/client';
import { capRef, catalogLabel, positionText, rowColText, savedText, shortId } from '../src/cap/catalog';
import { capsPath, DEFAULT_QUERY, SORTS } from '../src/collection/query';
import { CapTile } from '../src/components/cap-tile';
import { whereLine } from '../src/components/similar-banner';
import type { AppContext } from '../src/context';
import { setLanguage, t } from '../src/i18n/i18n';
import { matchRoute } from '../src/router/routes';
import { CapDetailScreen } from '../src/screens/cap-detail-screen';
import { ulid, wireCap } from './support/caps';
import { fakeApi, fakePlatform, flush, shellContext } from './support/fakes';

const ID = ulid(4200);
const TS = '2026-11-01T00:00:00.000Z';

const ALBUMS: Album[] = [
  {
    albumId: ulid(90),
    letter: 'A',
    name: 'Leuchtturm GRANDE',
    kind: 'album',
    sheets: 10,
    cols: 6,
    rows: 7,
    createdAt: TS,
    updatedAt: TS,
  } as Album,
];

const cap = (fields: Record<string, unknown> = {}) => Cap.parse(wireCap(4200, fields));

const settle = async (n = 6) => {
  for (let i = 0; i < n; i++) await flush();
};

type Respond = (path: string) => unknown;

async function detail(wire: Record<string, unknown>, albums: Respond = () => ALBUMS) {
  const calls: string[] = [];
  const request = vi.fn(async <T>(path: string, options: RequestOptions<T>): Promise<T> => {
    calls.push(path);
    let value: unknown;
    if (path === `/caps/${ID}`) value = wire;
    else if (path === `/caps/${ID}/history`) value = [];
    else if (path.startsWith('/caps?')) value = { items: [] };
    else if (path === '/albums') value = albums(path);
    if (value instanceof Error) throw value;
    const parsed = options.schema.safeParse(value);
    if (!parsed.success) throw parsed.error;
    return parsed.data;
  });
  const ctx: AppContext = {
    ...(await shellContext({ api: fakeApi({ request: request as ApiClient['request'] }), platform: fakePlatform() })),
    navigate: vi.fn(),
    skipSignIn: vi.fn(),
  };
  const el = CapDetailScreen(ctx, matchRoute(`/cap/${ID}`)!);
  document.body.replaceChildren(el);
  await settle();
  return { el, calls };
}

afterEach(() => {
  setLanguage('en');
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('catalogue number helpers', () => {
  it('[T-app-294] "No. 0042" / "Nº 0042", null without a number; the short ID only as fallback; the saved toast text', () => {
    expect(catalogLabel(cap({ catalogNo: 42 }))).toBe('No. 0042');
    expect(catalogLabel(cap({ catalogNo: 12345 }))).toBe('No. 12345');
    expect(catalogLabel(cap())).toBeNull();
    expect(capRef(cap({ catalogNo: 7 }))).toBe('No. 0007');
    expect(capRef(cap())).toBe(shortId(ID));
    expect(shortId(ID)).toBe(`…${ID.slice(-6)}`);
    expect(savedText(cap({ catalogNo: 42 }))).toBe('Saved · No. 0042');
    expect(savedText(cap())).toBe(t('form.saved'));
    setLanguage('es');
    expect(catalogLabel(cap({ catalogNo: 42 }))).toBe('Nº 0042');
    expect(savedText(cap({ catalogNo: 42 }))).toBe('Guardada · Nº 0042');
  });

  it('[T-app-295] pocket 17 on a 6-column album reads "Fila 3 · Columna 5"; a box "Caja B"; an unknown album gives null', () => {
    setLanguage('es');
    const pocket = { kind: 'album', album: 'A', sheet: 3, pocket: 17 } as const;
    expect(positionText(pocket, ALBUMS)).toBe('Álbum A · Hoja 3 · Fila 3 · Columna 5');
    expect(rowColText(pocket, ALBUMS)).toBe('Fila 3 · Columna 5');
    expect(positionText({ kind: 'box', album: 'B' }, null)).toBe('Caja B');
    expect(positionText({ kind: 'frame', album: 'C' }, null)).toBe('Marco C');
    // Album not loaded yet, or not in the list: the code alone.
    expect(positionText(pocket, null)).toBeNull();
    expect(positionText({ ...pocket, album: 'Z' }, ALBUMS)).toBeNull();
    expect(rowColText({ kind: 'box', album: 'B' }, ALBUMS)).toBeNull();
    expect(rowColText(undefined, ALBUMS)).toBeNull();
    setLanguage('en');
    expect(positionText(pocket, ALBUMS)).toBe('Album A · Sheet 3 · Row 3 · Column 5');
  });
});

describe('cap detail catalogue number', () => {
  it('[T-app-296] "No. 0042" under the title, monospaced; a tap copies "0042" and says "Copied"', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...window.navigator, clipboard: { writeText } });
    const { el } = await detail(wireCap(4200, { brand: 'Mahou', catalogNo: 42 }));
    const number = el.querySelector<HTMLButtonElement>('.detail-catalog-no');
    expect(number?.textContent).toBe('No. 0042');
    // Right under the title.
    expect(el.querySelector('.detail-title')?.nextElementSibling).toBe(number);
    number?.click();
    await flush();
    expect(writeText).toHaveBeenCalledWith('0042');
    expect(document.querySelector('.toast')?.textContent).toBe(t('catalog.copied'));
  });

  it('[T-app-297] no number shown when the cap has no catalogNo', async () => {
    const { el } = await detail(wireCap(4200, { brand: 'Mahou' }));
    expect(el.querySelector('.detail-title')?.textContent).toBe('Mahou');
    expect(el.querySelector('.detail-catalog-no, [data-catalog-no]')).toBeNull();
  });

  it('[T-app-298] "Where is it?": the code in bold and "Album A · Sheet 3 · Row 3 · Column 5"; box; no location; albums unavailable', async () => {
    const placed = await detail(wireCap(4200, { location: { kind: 'album', album: 'A', sheet: 3, pocket: 17 } }));
    expect(placed.el.querySelector('.where-row strong.where-code')?.textContent).toBe('A·3·17');
    const line = placed.el.querySelector<HTMLElement>('[data-position]');
    expect(line?.hidden).toBe(false);
    expect(line?.textContent).toBe('Album A · Sheet 3 · Row 3 · Column 5');
    expect(placed.calls).toContain('/albums');

    const box = await detail(wireCap(4200, { location: { kind: 'box', album: 'B' } }));
    expect(box.el.querySelector('.where-code')?.textContent).toBe('Box B');
    expect(box.el.querySelector('[data-position]')).toBeNull();
    expect(box.calls).not.toContain('/albums');

    const none = await detail(wireCap(4200));
    expect(none.el.querySelector('.where-code')?.textContent).toBe(t('capDetail.notInAlbum'));

    // GET /albums fails: the code alone, no position line.
    const failing = await detail(
      wireCap(4200, { location: { kind: 'album', album: 'A', sheet: 3, pocket: 17 } }),
      () => new Error('offline'),
    );
    expect(failing.el.querySelector('.where-code')?.textContent).toBe('A·3·17');
    expect(failing.el.querySelector<HTMLElement>('[data-position]')?.hidden).toBe(true);
  });
});

describe('collection catalogue number', () => {
  it('[T-app-299] the tile shows "No. 0042" small in its corner; none without a number', () => {
    const tile = CapTile(cap({ catalogNo: 42 }));
    const corner = tile.querySelector('.cap-link > .cap-no');
    expect(corner?.textContent).toBe('No. 0042');
    expect(CapTile(cap()).querySelector('.cap-no')).toBeNull();
  });

  it('[T-app-300] sort «Catalogue no.» sends sort=catalog; the search placeholder mentions the number', () => {
    expect(SORTS).toContain('catalog');
    const params = new URLSearchParams(capsPath({ ...DEFAULT_QUERY, sort: 'catalog' }).split('?')[1]);
    expect(params.get('sort')).toBe('catalog');
    // A typed number goes as `q`, as typed: the API reads it (ADR-016 §3).
    const typed = new URLSearchParams(capsPath({ ...DEFAULT_QUERY, q: 'Nº 42' }).split('?')[1]);
    expect(typed.get('q')).toBe('Nº 42');
    setLanguage('es');
    expect(t('collection.searchPlaceholder')).toBe('Marca, texto, A·3·17 o Nº');
    expect(t('collection.sortCatalog')).toBe('Nº catálogo');
  });
});

describe('similar tiles and Already in collection', () => {
  it('[T-app-301] the reference is "No. 0042", the short ID only without a number; with the albums, "Row · Column" too', () => {
    const numbered = whereLine(cap({ catalogNo: 42, location: { kind: 'album', album: 'A', sheet: 3, pocket: 17 } }));
    expect(numbered.querySelector('[data-catalog-no]')?.textContent).toBe('No. 0042');
    expect(numbered.querySelector('[data-short-id]')).toBeNull();
    expect(numbered.querySelector('[data-row-col]')).toBeNull();

    const fallback = whereLine(cap());
    expect(fallback.querySelector('[data-short-id]')?.textContent).toBe(`…${ID.slice(-6)}`);
    expect(fallback.querySelector('[data-catalog-no]')).toBeNull();

    // #4: with the albums list, the pocket's row and column follow the code.
    const withAlbums = whereLine(
      cap({ catalogNo: 42, location: { kind: 'album', album: 'A', sheet: 3, pocket: 17 } }),
      ALBUMS,
    );
    expect(withAlbums.querySelector('[data-row-col]')?.textContent).toBe('Row 3 · Column 5');
    expect(withAlbums.textContent).toBe(
      `A·3·17 · Row 3 · Column 5 · No. 0042`.replaceAll(' · ', t('collection.separator')),
    );
  });
});
