import type { Dependencies, Section } from './types';
import { notUpdatedHtml } from '../shared/last-shown';
import { errorStateHtml } from '../shared/page-chrome';

/** Whether a section shows placeholders: nothing is known yet of what it is to show. */
export const isUnread = ({ P }: Dependencies, section: Section): boolean => P.state[section].length === 0 && P.state.unread?.has(section) === true;

/** Over the rows of a section while they could not be read again: what the section says when it has none, with Try again. */
export const notUpdatedNote = ({ JE, P }: Dependencies, section: Section, messageKey: string): string => (P.state.notUpdated?.has(section)
  ? notUpdatedHtml(JE.t(messageKey), `<button type="button" class="emby-button raised" data-action="retry">${JE.escapeHtml(JE.t('discovery_retry'))}</button>`) : notUpdatedHtml(null));

/** Grey blocks: as many as the list had cards, where that is known. */
export const placeholdersHtml = ({ JE, P }: Dependencies, section: Section): string =>
  JE.core.ui.skeletonGrid(section !== 'downloads' && P.state.placeholders?.[section] || 6).innerHTML;

/**
 * Shown in place of a list's empty state when that list failed to load, with Try again (upstream 87c20b8c): the shared
 * error state, whose button follows the text colour and runs from the delegated data-action handler (upstream
 * c930a60b, which replaced 8859de47's tab-button look). A sign-in that has ended is named: trying again does not help then.
 */
export const loadErrorHtml = ({ JE, P }: Dependencies, message: string): string =>
  errorStateHtml(P.state.signedOut ? JE.t('error_signed_out') : message, JE.t?.('discovery_retry') || 'Try again', 'data-action="retry"');

export const emptyHtml = (text: string): string => `
        <div class="je-empty-state">
          <div>${text}</div>
        </div>
      `;
