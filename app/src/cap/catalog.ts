// Catalogue number and plain-words location of a cap (ADR-016 §5–6, SCREENS.md § Catalogue number, CAP-149):
// `Nº 0042` / `No. 0042` from the shared `formatCatalogNo` (null for a cap created before the backfill), the reference
// the "¿Ya la tienes?" tiles and Already in collection show (the number, the short ID only as fallback), and the
// "Álbum A · Hoja 3 · Fila 3 · Columna 5" line from `pocketPosition` with that album's `cols`.
import { formatCatalogNo, pocketPosition, type Album, type Cap, type Location } from '@capcollector/shared';

import { t } from '../i18n/i18n.js';

/** Characters of the ULID shown as the short ID (ADR-014 §3). */
export const SHORT_ID_LENGTH = 6;

/** "…7KQ2XA": the last 6 characters of a cap's ULID. */
export function shortId(capId: string): string {
  return t('similar.shortId', { id: capId.slice(-SHORT_ID_LENGTH) });
}

/** `Nº 0042` (es) / `No. 0042` (en), or null when the cap has no `catalogNo` yet. */
export function catalogLabel(cap: Pick<Cap, 'catalogNo'>): string | null {
  return cap.catalogNo === undefined ? null : t('catalog.label', { no: formatCatalogNo(cap.catalogNo) });
}

/** The cap's reference on the similar tiles and #4: its number, or the short ID when it has none (ADR-016 §6). */
export function capRef(cap: Pick<Cap, 'capId' | 'catalogNo'>): string {
  return catalogLabel(cap) ?? shortId(cap.capId);
}

/** How long the batch's "Guardada · Nº 0042" toast stays (SCREENS.md § Batch mode: 4 s). */
export const SAVED_TOAST_MS = 4000;

/** Toast after saving a new cap (SCREENS.md § Batch mode): "Guardada · Nº 0042", or "Guardada" without a number. */
export function savedText(cap: Pick<Cap, 'catalogNo'>): string {
  const label = catalogLabel(cap);
  return label === null ? t('form.saved') : t('catalog.saved', { label });
}

/**
 * The plain-words line under the code (ADR-016 §5): "Álbum A · Hoja 3 · Fila 3 · Columna 5" for an album pocket whose
 * album (by letter) is in `albums` with its `cols`; "Caja B" / "Marco B" for a box or a frame. Null when the album is
 * not known (yet): the code alone is shown.
 */
export function positionText(location: Location, albums: readonly Album[] | null): string | null {
  if (location.kind !== 'album') {
    return t(location.kind === 'box' ? 'catalog.box' : 'catalog.frame', { album: location.album });
  }
  const cols = albums?.find((a) => a.letter === location.album)?.cols;
  if (cols === undefined) return null;
  const { row, col } = pocketPosition(location.pocket, cols);
  return t('catalog.position', {
    album: location.album,
    sheet: String(location.sheet),
    row: String(row),
    col: String(col),
  });
}

/** Only the "Fila 3 · Columna 5" part, for Already in collection (#4); null when it can't be worked out. */
export function rowColText(location: Location | undefined, albums: readonly Album[] | null): string | null {
  if (location?.kind !== 'album') return null;
  const cols = albums?.find((a) => a.letter === location.album)?.cols;
  if (cols === undefined) return null;
  const { row, col } = pocketPosition(location.pocket, cols);
  return t('catalog.rowCol', { row: String(row), col: String(col) });
}
