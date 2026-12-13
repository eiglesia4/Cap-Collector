// "¿Ya la tienes?" (ADR-014 §3, CAP-133; SCREENS.md #3 and #5 after "Identify with AI"): one tile per similar cap of
// an analyse answer — photo, "Brand · Variant", location code or "no location", `Nº 0042` (short ID only as fallback, CAP-149) and,
// from 2 matching fields on, "N details match". The caps come from `GET /caps/{id}` (at most 3, in parallel); one that
// fails to load is left out. Tapping a tile opens its details in a sheet over the form (the form is untouched); "Es
// esta" (on the tile or in the sheet) hands the cap to the caller, which opens Already in collection; "Es otra" hides
// the banner. Also the location / short-ID line Already in collection (#4) shows next to the stored photo (§4).
import { Cap, formatLocationCode, type Album, type SimilarCap } from '@capcollector/shared';

import { capRef, rowColText } from '../cap/catalog.js';
import type { AppContext } from '../context.js';
import { t } from '../i18n/i18n.js';
import { h } from '../ui/dom.js';
import { capImage, capSubtitle, capTitle } from './cap-tile.js';

export { SHORT_ID_LENGTH, shortId } from '../cap/catalog.js';

/** The cap's location code (`A·3·17`), or "no location". */
export function locationText(cap: Cap): string {
  return cap.location ? formatLocationCode(cap.location) : t('similar.noLocation');
}

/**
 * Location and reference of a cap, as one muted line (tiles, the sheet and Already in collection #4). The reference is
 * the catalogue number, `Nº 0042`, or the short ID for a cap without one (ADR-016 §6, CAP-149). With `albums` (#4) the
 * "Fila 3 · Columna 5" of an album pocket follows the code.
 */
export function whereLine(cap: Cap, albums: readonly Album[] | null = null): HTMLElement {
  const rowCol = rowColText(cap.location, albums);
  return h(
    'p',
    { class: 'similar-where muted' },
    h('span', { attrs: { 'data-location': '' } }, locationText(cap)),
    rowCol !== null && t('collection.separator'),
    rowCol !== null && h('span', { attrs: { 'data-row-col': '' } }, rowCol),
    t('collection.separator'),
    h(
      'span',
      { attrs: cap.catalogNo === undefined ? { 'data-short-id': '' } : { 'data-catalog-no': '' } },
      capRef(cap),
    ),
  );
}

export interface SimilarBannerOptions {
  /** The analyse answer's candidates (`AnalyseResponse.similar`). */
  readonly similar: readonly SimilarCap[];
  /** "Es esta": the owner says the scanned cap is this one. */
  readonly onChoose: (candidate: SimilarCap, cap: Cap) => void;
}

/** Details of one candidate in a bottom sheet, with "Es esta" and Close. */
function detailSheet(host: HTMLElement, cap: Cap, choose: () => void): void {
  const close = () => backdrop.remove();
  const subtitle = capSubtitle(cap);
  const backdrop = h(
    'div',
    { class: 'sheet-backdrop', on: { click: (e) => e.target === backdrop && close() } },
    h(
      'div',
      { class: 'sheet similar-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'data-cap-id': cap.capId } },
      h('div', { class: 'similar-sheet-photo' }, capImage(cap, 'top', 'cap-thumb similar-sheet-thumb')),
      h('p', { class: 'similar-title' }, capTitle(cap)),
      subtitle !== '' && h('p', { class: 'muted' }, subtitle),
      whereLine(cap),
      cap.description !== undefined && h('p', { class: 'similar-description' }, cap.description),
      h(
        'button',
        {
          class: 'button',
          attrs: { type: 'button', 'data-action': 'similar-choose' },
          on: {
            click: () => {
              close();
              choose();
            },
          },
        },
        t('similar.choose'),
      ),
      h(
        'button',
        { class: 'button button--secondary', attrs: { type: 'button', 'data-action': 'close' }, on: { click: close } },
        t('common.close'),
      ),
    ),
  );
  host.append(backdrop);
}

/** The banner, or null when there is nothing similar. It fills in as the candidates' caps arrive. */
export function SimilarBanner(ctx: AppContext, options: SimilarBannerOptions): HTMLElement | null {
  const candidates = options.similar.slice(0, 3);
  if (candidates.length === 0) return null;
  const list = h('ul', { class: 'similar-tiles' });
  const banner = h(
    'section',
    { class: 'similar-banner', attrs: { 'aria-label': t('similar.title'), 'data-similar': '' } },
    h(
      'div',
      { class: 'similar-head' },
      h('h2', { class: 'similar-heading' }, t('similar.title')),
      h(
        'button',
        {
          class: 'button button--secondary button--small',
          attrs: { type: 'button', 'data-action': 'similar-other' },
          on: { click: () => banner.remove() },
        },
        t('similar.other'),
      ),
    ),
    list,
  );
  banner.hidden = true;

  const tile = (candidate: SimilarCap, cap: Cap): HTMLElement => {
    const choose = () => options.onChoose(candidate, cap);
    return h(
      'li',
      { class: 'similar-tile', attrs: { 'data-cap-id': cap.capId, 'data-by': candidate.by } },
      h(
        'button',
        {
          class: 'similar-open',
          attrs: { type: 'button', 'data-action': 'similar-open' },
          on: { click: () => detailSheet(banner.ownerDocument.body, cap, choose) },
        },
        capImage(cap, 'top', 'cap-thumb similar-thumb'),
        h('span', { class: 'similar-title' }, capTitle(cap)),
        whereLine(cap),
        candidate.matchingFields >= 2 &&
          h(
            'span',
            { class: 'similar-matching muted', attrs: { 'data-matching': String(candidate.matchingFields) } },
            t('similar.matching', { count: candidate.matchingFields }),
          ),
      ),
      h(
        'button',
        {
          class: 'button button--small',
          attrs: { type: 'button', 'data-action': 'similar-choose' },
          on: { click: choose },
        },
        t('similar.choose'),
      ),
    );
  };

  void Promise.all(
    candidates.map((candidate) =>
      Promise.resolve()
        .then(() => ctx.api.request(`/caps/${encodeURIComponent(candidate.capId)}`, { schema: Cap }))
        .then(
          (cap) => [candidate, cap] as const,
          () => null,
        ),
    ),
  ).then((loaded) => {
    const found = loaded.filter((pair) => pair !== null);
    list.replaceChildren(...found.map(([candidate, cap]) => tile(candidate, cap)));
    banner.hidden = found.length === 0;
  });
  return banner;
}
