// "Already in collection" (SCREENS.md #4, CAP-42; ADR-003 outcome 2): reason line, the new photo next to the stored
// cap's (`GET /caps/{id}` → `imageUrls.top`), and an opt-in diff — nothing ticked by default. Update existing →
// `PATCH` with only the ticked fields (+ "+1 quantity", + "Replace top photo") → the cap's Detail. It's a variant →
// the form pre-filled with the scan's values and `variantOf`. Discard → Collection (SCREENS.md § Navigation); the
// uploaded images stay orphaned in S3 for the lifecycle rule, no delete call. A scan started from an empty pocket
// (`targetLocationCode`, CAP-52) also offers "Put this one in A·3·17" (CAP-53, architect scope addition 2026-11-09):
// the matched cap is moved there with the same confirmation as Detail's "Where is it?" (a move when it already has a
// location, a swap offer when the pocket is taken), then its Detail. A batch item (CAP-84): the batch strip on top, and
// Update / Discard go to the batch's next item instead of Detail / Collection. Styles: styles/scan-duplicate.css.
// CAP-133 (ADR-014 §4): the stored cap's location code (or "no location") and short ID under its photo; reached by "Es
// esta" on a similar cap, the reason line says the owner chose it. CAP-149 (ADR-016): `Nº 0042` instead of the short ID
// (kept as fallback) and the pocket's "Fila · Columna".
import { Cap, formatLocationCode, type CapType, type Closure, type Material } from '@capcollector/shared';

import { HttpError, ProblemError } from '../api/errors.js';
import { pocketLocation } from '../albums/model.js';
import { fetchAlbums } from '../albums/place.js';
import { finishBatchItem } from '../batch/run.js';
import { BatchStrip } from '../components/batch-strip.js';
import { capTitle, capImage } from '../components/cap-tile.js';
import { moveTo } from '../components/place-sheet.js';
import { whereLine } from '../components/similar-banner.js';
import { showToast } from '../components/toast.js';
import {
  diffRows,
  duplicateScan,
  hasTicks,
  updatePatch,
  variantPath,
  type DiffField,
  type DiffRow,
  type DuplicateMatch,
} from '../capture/duplicate.js';
import type { CaptureSession } from '../capture/context.js';
import { invalidateCollection } from '../collection/state.js';
import { markReviewed } from '../exchange/continue.js';
import type { AppContext, Screen } from '../context.js';
import { t, type MessageKey } from '../i18n/i18n.js';
import { CLOSURE_LABEL, MATERIAL_LABEL, TYPE_LABEL } from '../i18n/labels.js';
import { pathFor } from '../router/routes.js';
import { h } from '../ui/dom.js';

const LABEL: Readonly<Record<DiffField, MessageKey>> = {
  brand: 'form.brand',
  variant: 'form.variant',
  producer: 'form.producer',
  country: 'form.country',
  type: 'form.type',
  material: 'form.material',
  closure: 'form.closure',
  year: 'form.year',
  description: 'form.description',
  textOnCap: 'scanDuplicate.textOnCap',
};

/** A field value as shown in the diff; empty → the "—" of the form. */
function display(field: DiffField, value: DiffRow['stored']): string {
  if (value === undefined) return t('form.none');
  if (field === 'type') return t(TYPE_LABEL[value as CapType]);
  if (field === 'material') return t(MATERIAL_LABEL[value as Material]);
  if (field === 'closure') return t(CLOSURE_LABEL[value as Closure]);
  return String(value);
}

function objectUrl(blob: Blob): string | null {
  return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : null;
}

function revoke(url: string | null): void {
  if (url !== null && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
}

export function reasonText(match: DuplicateMatch): string {
  return match.by === 'dhash'
    ? t('scanDuplicate.byImage', { distance: match.hammingDistance })
    : t('scanDuplicate.byBrand');
}

export const ScanDuplicateScreen: Screen = (ctx) => {
  const found = duplicateScan(ctx.capture.current());
  const preview = found?.session.top ? objectUrl(found.session.top.photo.blob) : null;

  const discard = h(
    'a',
    {
      class: 'header-action',
      attrs: { href: pathFor('collection'), 'data-link': true, 'data-action': 'discard' },
      on: {
        click: (e) => {
          revoke(preview);
          if (found?.session.batch) {
            e.preventDefault();
            void finishBatchItem(ctx, found.session, 'discarded', false);
            return;
          }
          ctx.capture.clear();
        },
      },
    },
    t('scan.discard'),
  );
  const header = h(
    'header',
    { class: 'screen-header' },
    h('h1', { class: 'screen-title' }, t('scanDuplicate.title')),
    discard,
  );

  if (found === null) {
    // Reloaded or reached without a capture: the scan context lives in memory only (CAP-41).
    return h(
      'section',
      { class: 'screen scan-duplicate' },
      header,
      h('p', { class: 'muted', attrs: { role: 'status' } }, t('scanDuplicate.noScan')),
      h('a', { class: 'button', attrs: { href: pathFor('scan'), 'data-link': true } }, t('scanDuplicate.scanAgain')),
    );
  }
  const { session, match } = found;

  const storedPhoto = h('div', { class: 'duplicate-photo' });
  const storedWhere = h('div', { class: 'duplicate-where' });
  const body = h('div', { class: 'duplicate-body' });
  const el = h(
    'section',
    { class: 'screen scan-duplicate' },
    header,
    session.batch && BatchStrip(ctx, session.batch.index),
    h(
      'p',
      { class: 'duplicate-reason', attrs: { 'data-by': match.by } },
      session.similarFrom ? t('scanDuplicate.chosen') : reasonText(match),
    ),
    h(
      'div',
      { class: 'duplicate-photos' },
      h(
        'figure',
        { class: 'duplicate-figure', attrs: { 'data-photo': 'new' } },
        h(
          'div',
          { class: 'duplicate-photo' },
          preview === null ? '' : h('img', { class: 'cap-thumb', attrs: { src: preview, alt: '' } }),
        ),
        h('figcaption', {}, t('scanDuplicate.newPhoto')),
      ),
      h(
        'figure',
        { class: 'duplicate-figure', attrs: { 'data-photo': 'stored' } },
        storedPhoto,
        h('figcaption', {}, t('scanDuplicate.storedPhoto')),
        storedWhere,
      ),
    ),
    body,
  );

  const load = () => {
    body.replaceChildren(h('p', { class: 'muted', attrs: { role: 'status' } }, t('capDetail.loading')));
    Promise.resolve()
      .then(() => ctx.api.request(`/caps/${encodeURIComponent(match.capId)}`, { schema: Cap }))
      .then(
        (cap) => {
          storedPhoto.replaceChildren(capImage(cap));
          storedWhere.replaceChildren(whereLine(cap));
          // CAP-149 (SCREENS.md § Catalogue number): "Fila · Columna" once the album's `cols` are known.
          if (cap.location?.kind === 'album') {
            Promise.resolve()
              .then(() => fetchAlbums(ctx.api))
              .then((albums) => storedWhere.replaceChildren(whereLine(cap, albums)))
              .catch(() => undefined);
          }
          body.replaceChildren(...review(ctx, el, session, match, cap, () => revoke(preview)));
        },
        (error: unknown) => {
          const notFound = (error instanceof HttpError || error instanceof ProblemError) && error.status === 404;
          body.replaceChildren(
            h(
              'p',
              { class: 'status status--error', attrs: { role: 'alert' } },
              t(notFound ? 'capDetail.notFound' : 'capDetail.loadFailed'),
            ),
            notFound
              ? ''
              : h(
                  'button',
                  {
                    class: 'button button--secondary',
                    attrs: { type: 'button', 'data-action': 'retry' },
                    on: { click: load },
                  },
                  t('common.retry'),
                ),
          );
        },
      );
  };
  load();
  return el;
};

/** The diff, the shortcuts and the three actions, once the stored cap is loaded. */
function review(
  ctx: AppContext,
  host: HTMLElement,
  session: CaptureSession,
  match: DuplicateMatch,
  cap: Cap,
  release: () => void,
): Node[] {
  const rows = diffRows(cap, session.response?.fields);
  const ticked = new Set<DiffField>();
  let quantity = false;
  let photo = false;
  let saving = false;

  const error = h('p', { class: 'status status--error', attrs: { role: 'alert' } });
  error.hidden = true;
  const update = h(
    'button',
    { class: 'button', attrs: { type: 'button', 'data-action': 'update' }, on: { click: () => void save() } },
    t('scanDuplicate.update'),
  );
  const ticks = () => ({ fields: ticked, quantity, photo });
  const refresh = () => {
    update.disabled = saving || !hasTicks(ticks());
  };

  const checkbox = (attrs: Record<string, string>, onChange: (checked: boolean) => void) =>
    h('input', {
      attrs: { type: 'checkbox', ...attrs },
      on: {
        change: (e) => {
          onChange((e.target as HTMLInputElement).checked);
          refresh();
        },
      },
    });

  const diff =
    rows.length === 0
      ? h('p', { class: 'muted', attrs: { 'data-diff': 'none' } }, t('scanDuplicate.noDiff'))
      : h(
          'ul',
          { class: 'duplicate-diff', attrs: { 'aria-label': t('scanDuplicate.diffLabel') } },
          ...rows.map((row) =>
            h(
              'li',
              { attrs: { 'data-field': row.field } },
              h(
                'label',
                { class: 'duplicate-row' },
                checkbox({ name: row.field }, (on) => (on ? ticked.add(row.field) : ticked.delete(row.field))),
                h('span', { class: 'duplicate-field' }, t(LABEL[row.field])),
                h(
                  'span',
                  { class: 'duplicate-values' },
                  h('span', { class: 'duplicate-stored' }, display(row.field, row.stored)),
                  t('scanDuplicate.arrow'),
                  h('span', { class: 'duplicate-next' }, display(row.field, row.next)),
                ),
              ),
            ),
          ),
        );

  const plusOne = h(
    'button',
    {
      class: 'chip',
      attrs: { type: 'button', 'data-action': 'quantity', 'aria-pressed': 'false' },
      on: {
        click: () => {
          quantity = !quantity;
          plusOne.setAttribute('aria-pressed', String(quantity));
          refresh();
        },
      },
    },
    t('scanDuplicate.plusOne', { from: cap.quantity, to: cap.quantity + 1 }),
  );

  const replacePhoto = h(
    'label',
    { class: 'duplicate-row duplicate-row--photo' },
    checkbox({ name: 'replaceTop', 'data-action': 'photo' }, (on) => (photo = on)),
    h('span', { class: 'duplicate-field' }, t('scanDuplicate.replacePhoto')),
  );

  async function save(): Promise<void> {
    const patch = updatePatch(cap, rows, ticks(), session);
    if (patch === null || saving) return;
    saving = true;
    error.hidden = true;
    refresh();
    try {
      const updated = await ctx.api.request(`/caps/${encodeURIComponent(cap.capId)}`, {
        method: 'PATCH',
        body: patch,
        schema: Cap,
      });
      // An external AI's answer (CAP-45): its pending request is now reviewed.
      await markReviewed(ctx.api, session);
      release();
      invalidateCollection(ctx);
      if (!(await finishBatchItem(ctx, session, 'updated', updated.location === undefined))) {
        ctx.capture.clear();
        ctx.navigate(pathFor('capDetail', { id: cap.capId }));
      }
      showToast(t('scanDuplicate.updated'));
    } catch {
      error.textContent = t('scanDuplicate.updateFailed');
      error.hidden = false;
    } finally {
      saving = false;
      refresh();
    }
  }

  // CAP-53: the pocket this scan was started from, for the matched cap.
  const target = pocketLocation(session.targetLocationCode);
  const placeHere =
    target &&
    h(
      'button',
      {
        class: 'button button--secondary',
        attrs: { type: 'button', 'data-action': 'place', 'data-pocket': formatLocationCode(target) },
        on: {
          click: () => {
            if (saving) return;
            saving = true;
            refresh();
            void moveTo(ctx, host, { capId: cap.capId, name: capTitle(cap), location: cap.location }, target)
              .then((outcome) => {
                if (!outcome) return;
                ctx.capture.clear();
                release();
                invalidateCollection(ctx);
                ctx.navigate(pathFor('capDetail', { id: cap.capId }));
              })
              .finally(() => {
                saving = false;
                refresh();
              });
          },
        },
      },
      t('place.putHere', { code: formatLocationCode(target) }),
    );

  refresh();
  return [
    h('p', { class: 'duplicate-title' }, capTitle(cap)),
    diff,
    h('div', { class: 'chips' }, plusOne),
    replacePhoto,
    error,
    h(
      'div',
      { class: 'duplicate-actions' },
      update,
      placeHere,
      h(
        'a',
        {
          class: 'button button--secondary',
          attrs: { href: variantPath(session.scanId, match.capId), 'data-link': true, 'data-action': 'variant' },
          on: { click: release },
        },
        t('scanDuplicate.variant'),
      ),
    ),
  ];
}
