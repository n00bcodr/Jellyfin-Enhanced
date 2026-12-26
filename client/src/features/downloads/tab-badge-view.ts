import type { DownloadsHost } from './host';
import { isHomeAddress } from '../shared/tab-container';
import badgeCss from './tab-badge.css';

const BADGE_CLASS = 'je-requests-tab-badge';
const LINK_BADGE_CLASS = 'je-requests-tab-badge-link';
const ACCENT_CLASS = 'je-requests-tab-accent';
const STYLE_ID = 'je-requests-tab-badge-css';
const ACCENT_PROPERTY = '--je-requests-badge-accent';
/** The header link that stands in for the native tab where its button is hidden (chrome/native-tabs.ts). */
const LINK_ID = 'je-native-tab-link-requests';
const TAB_BUTTONS = '.emby-tabs-slider .emby-tab-button';

export type BadgeKind = 'pending' | 'updates';
export interface ShownBadge { kind: BadgeKind; count: number }

/**
 * The Requests tab's buttons. The native tab and the Custom Tabs one both hold a `.jellyfinenhanced.requests`
 * placeholder in their panel, and the button has the panel's data-index. Only on Home: Jellyfin keeps that page
 * while another one is open, whose tabs have the same numbers.
 */
function tabButtons(): HTMLElement[] {
  if (!window.document || !isHomeAddress(window.location.hash)) return [];
  const indexes = new Set([...document.querySelectorAll('.jellyfinenhanced.requests')]
    .map(placeholder => placeholder.closest('.tabContent')?.getAttribute('data-index')));
  return [...document.querySelectorAll<HTMLElement>(TAB_BUTTONS)].filter(button => {
    const index = button.getAttribute('data-index');
    return index !== null && indexes.has(index);
  });
}

/** What shows the count now: the Requests tab on Home, and the header link, which stays on every page. */
function badgeTargets(): HTMLElement[] {
  if (!window.document) return [];
  const link = document.getElementById(LINK_ID);
  return link ? [...tabButtons(), link] : tabButtons();
}

/** Whether anything on screen shows the count. */
export const badgeHasPlace = (): boolean => badgeTargets().length > 0;

/** Draws the count on the Requests tab. Drawing the same again changes nothing: it runs on every change of the page. */
export function createBadgeView(JE: DownloadsHost) {
  function applyStyles(): void {
    const accent = JE.themer?.getThemeVariables?.().primaryAccent || '#00a4dc';
    const root = document.documentElement.style;
    if (root.getPropertyValue(ACCENT_PROPERTY) !== accent) root.setProperty(ACCENT_PROPERTY, accent);
    if (!document.getElementById(STYLE_ID)) JE.core.ui.injectCss(STYLE_ID, badgeCss);
  }

  function labelFor(kind: BadgeKind, count: number): string {
    const text = kind === 'updates'
      ? (count === 1
        ? JE.t('requests_updates_badge_label_one') || '{count} request update'
        : JE.t('requests_updates_badge_label') || '{count} request updates')
      : (count === 1
        ? JE.t('requests_pending_badge_label_one') || '{count} pending request'
        : JE.t('requests_pending_badge_label') || '{count} pending requests');
    return text.replace('{count}', () => String(count));
  }

  function accentEnabled(kind: BadgeKind): boolean {
    return kind === 'updates'
      ? JE.pluginConfig?.DownloadsStatusBadgeAccent === true
      : JE.pluginConfig?.DownloadsTabBadgeAccent === true;
  }

  function drawOn(target: HTMLElement, shown: ShownBadge): void {
    let badge = target.querySelector<HTMLElement>(`.${BADGE_CLASS}`);
    if (!badge) {
      badge = document.createElement('span');
      const isLink = target.id === LINK_ID;
      badge.className = isLink ? `${BADGE_CLASS} ${LINK_BADGE_CLASS}` : BADGE_CLASS;
      (isLink ? target : target.querySelector('.emby-button-foreground') ?? target).appendChild(badge);
    }
    const label = labelFor(shown.kind, shown.count);
    const text = shown.count > 99 ? '99+' : String(shown.count);
    if (badge.title === label && badge.textContent === text) return;
    badge.textContent = text;
    badge.title = label;
    badge.setAttribute('aria-label', label);
  }

  /** What shows the count now, also when Jellyfin has taken it off the page meanwhile. */
  const drawnOn = new Set<HTMLElement>();
  let isSwept = false;

  function takeOff(target: HTMLElement): void {
    target.querySelector(`.${BADGE_CLASS}`)?.remove();
    target.classList.remove(ACCENT_CLASS);
    drawnOn.delete(target);
  }

  return {
    /** @param badge - Null: not known, zero, or not for this user. Nothing is shown then. */
    draw(badge: ShownBadge | null): void {
      if (!window.document) return;
      const shown = badge !== null && badge.count > 0 ? badge : null;
      const targets = shown === null ? [] : badgeTargets();
      drawnOn.forEach(target => { if (!targets.includes(target)) takeOff(target); });
      // Nothing to show: the page is searched for what an earlier view left there once, not at every change of every page.
      if (!targets.length && isSwept) return;
      isSwept = true;
      const accented = shown !== null && accentEnabled(shown.kind) ? targets : [];
      // Only in our own two places: the header's More menu keeps its own copy of the link.
      document.querySelectorAll(`.emby-tabs-slider .${BADGE_CLASS}, #${LINK_ID} .${BADGE_CLASS}`).forEach(el => {
        if (!targets.some(target => target.contains(el))) el.remove();
      });
      document.querySelectorAll<HTMLElement>(`.${ACCENT_CLASS}`).forEach(element => {
        if (!accented.includes(element)) element.classList.remove(ACCENT_CLASS);
      });
      if (shown === null || !targets.length) return;
      applyStyles();
      targets.forEach(target => { drawOn(target, shown); drawnOn.add(target); });
      // (Adding a class that is there still counts as a change of the page.)
      accented.forEach(target => { if (!target.classList.contains(ACCENT_CLASS)) target.classList.add(ACCENT_CLASS); });
    }
  };
}
