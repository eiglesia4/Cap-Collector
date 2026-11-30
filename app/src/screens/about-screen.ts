// About (SCREENS.md #10, § About and credits; CAP-141), from Collection ⋯ and from Settings' version row: the app mark
// and name, the version line (version, short commit, build day) and on iOS / Android the native app's version and
// build — a tap on either copies it, for bug reports — then "Powered by" and the stacked NaevaTec logo, a link to
// www.naeva.com opened in the system browser through the platform adapter, the trademark line and the licence line.
// No API call: the screen works offline. Back returns to where the user came from (Collection without history).
// Styles: styles/settings.css.
import { BrandMark } from '../components/brand-mark.js';
import { showToast } from '../components/toast.js';
import type { Screen } from '../context.js';
import { t } from '../i18n/i18n.js';
import { pathFor } from '../router/routes.js';
import { NAEVATEC_LOGO, NAEVATEC_URL, nativeLine, versionLine } from '../settings/about.js';
import { h } from '../ui/dom.js';

/** Which line a copy button holds (`data-copy`). */
type CopyKind = 'version' | 'native';
const VERSION: CopyKind = 'version';
const NATIVE: CopyKind = 'native';

/** A line that copies itself on tap and says so in a toast ("Copiado"). */
function CopyLine(text: string, kind: CopyKind): HTMLElement {
  return h(
    'button',
    {
      class: 'about__line',
      attrs: { type: 'button', 'data-copy': kind, title: t('about.copyHint') },
      on: {
        click: () => {
          const clipboard = window.navigator.clipboard as Clipboard | undefined;
          void clipboard?.writeText(text).then(
            () => showToast(t('about.copied')),
            () => undefined,
          );
        },
      },
    },
    text,
  );
}

export const AboutScreen: Screen = (ctx) => {
  const back = h(
    'a',
    {
      class: 'header-action back-link',
      attrs: { href: pathFor('collection'), 'data-link': true, 'data-action': 'back' },
      on: {
        click: (event) => {
          // From Settings or Collection ⋯: go back there; a deep-linked About has no history and takes the link.
          if (window.history.length > 1) {
            event.preventDefault();
            window.history.back();
          }
        },
      },
    },
    t('about.back'),
  );
  const versions = h('div', { class: 'about__versions' }, CopyLine(versionLine(ctx.config), VERSION));
  void ctx.platform.appInfo().then((info) => {
    const line = nativeLine(ctx.platform.os, info);
    if (line !== null) versions.append(CopyLine(line, NATIVE));
  });

  const logo = h(
    'a',
    {
      class: 'about__naevatec',
      attrs: { href: NAEVATEC_URL, 'aria-label': t('about.logoLink'), 'data-action': 'naevatec' },
      on: {
        click: (event) => {
          event.preventDefault();
          ctx.platform.openExternal(NAEVATEC_URL);
        },
      },
    },
    h('img', {
      class: 'about__logo',
      attrs: { src: NAEVATEC_LOGO.stacked, alt: t('about.logoAlt'), width: '200', height: '80' },
    }),
  );

  return h(
    'section',
    { class: 'screen about' },
    h('header', { class: 'screen-header' }, back, h('h1', { class: 'screen-title' }, t('about.title'))),
    h(
      'div',
      { class: 'about__app' },
      BrandMark({ class: 'about__mark' }),
      h('p', { class: 'about__name' }, t('app.name')),
      versions,
    ),
    h('div', { class: 'about__credit' }, h('p', { class: 'muted' }, t('about.poweredBy')), logo),
    h('p', { class: 'muted about__legal', attrs: { 'data-legal': 'trademark' } }, t('about.trademark')),
    h('p', { class: 'muted about__legal', attrs: { 'data-legal': 'licence' } }, t('about.licence')),
  );
};
