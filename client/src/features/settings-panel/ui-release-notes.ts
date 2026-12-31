/**
 * @file Latest-release notes notification panel fetched from GitHub.
 * Strict TypeScript replacement of the module split from ui.js (same markup, ids and behaviour).
 */
import { panelHost, registry, type PanelBridge } from './host';
import { decodeRelease, markdownToHtml, releaseNotesText, type ReleaseView } from './release-markdown';

function installUiReleaseNotes(JE: Pick<PanelBridge, 'internals' | 'escapeHtml' | 't' | 'icon' | 'IconName' | 'themer' | 'core' | 'session'>): void {

    const internal = registry(JE);

    const GITHUB_REPO = 'n00bcodr/Jellyfin-Enhanced';

    const escapeHtml = JE.escapeHtml;

    const notificationId = 'jellyfin-release-notes-notification';
    /** Takes the open ones off the page at once. */
    let remove = () => {};
    // Whoever asked for them has left.
    JE.session?.onUserChange?.('release-notes', () => remove());

    /** The latest release as GitHub told it, for an hour: opened again, its notes are there at once. */
    let known: { release: ReleaseView; at: number } | null = null;
    const KEPT_MS = 3_600_000;

    /**
     * Displays the latest GitHub release notes in a notification panel. It comes with the press; the notes follow when
     * GitHub has answered, and the way to the release's own page is there from the start, also when it does not.
     */
    async function showReleaseNotesNotification() {
        remove();

        const notification = document.createElement('div');
        notification.id = notificationId;

        // --- Release notes autoclose ---
        let autoCloseTimer: ReturnType<typeof setTimeout> | null = null;
        let isMouseInside = false;
        /** Whether the notes are there, or the sentence that they could not be loaded. */
        let readable = false;
        const AUTOCLOSE_DELAY = 20000; // 20 seconds

        let leaveStep: (() => void) | undefined;
        /** These here, and nothing of others that were opened since. */
        const left = () => { if (autoCloseTimer) clearTimeout(autoCloseTimer); leaveStep?.(); };
        const closePanel = () => {
            notification.style.transform = 'translateY(-50%) translateX(100%)';
            setTimeout(() => notification.remove(), 300);
            left();
        };
        remove = () => { notification.remove(); left(); };
        // Each of its buttons takes it off the page.
        notification.addEventListener('click', event => { if (event.target instanceof Element && event.target.closest('button')) left(); });

        // The time is for reading: it counts from the text, not from the press, however long GitHub takes.
        const resetAutoCloseTimer = () => {
            if (autoCloseTimer) clearTimeout(autoCloseTimer);
            if (!readable) return;
            autoCloseTimer = setTimeout(() => {
                if (!isMouseInside) {
                    closePanel();
                }
            }, AUTOCLOSE_DELAY);
        };

        notification.addEventListener('mouseenter', () => {
            isMouseInside = true;
            if (autoCloseTimer) clearTimeout(autoCloseTimer);
        });
        notification.addEventListener('mouseleave', () => {
            isMouseInside = false;
            resetAutoCloseTimer();
        });

        // Get styles from themer
        const themeVars = JE.themer?.getThemeVariables() || {};
        const panelBg = themeVars.panelBg;
        const panelBorder = `1px solid ${themeVars.primaryAccent}`;
        const textColor = themeVars.textColor;

        Object.assign(notification.style, {
            position: 'fixed',
            top: '50%',
            right: '20px',
            transform: 'translateY(-50%) translateX(100%)',
            background: panelBg,
            color: textColor,
            padding: '0',
            borderRadius: '12px',
            zIndex: 999999,
            fontSize: '14px',
            fontWeight: '500',
            boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
            backdropFilter: `blur(50px)`,
            border: panelBorder,
            width: '600px',
            maxWidth: '90vw',
            maxHeight: '85vh',
            transition: 'transform 0.3s ease-out',
            fontFamily: 'inherit',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden'
        });

        const markdown = (text: string) => markdownToHtml(text, escapeHtml, {
            WARNING: JE.icon(JE.IconName.WARNING), NOTE: JE.icon(JE.IconName.NOTE),
            TIP: JE.icon(JE.IconName.INFO), IMPORTANT: JE.icon(JE.IconName.ERROR)
        });

        notification.innerHTML = `
            <div style="padding: 20px; border-bottom: 1px solid rgba(255,255,255,0.1); flex-shrink: 0;">
                <div style="display: flex; align-items: center; gap: 12px; margin-bottom: 8px;">
                    <div style="width: 40px; height: 40px; background: rgba(62, 116, 242, .741); border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 18px;">${JE.icon(JE.IconName.CLIPBOARD)}</div>
                    <div style="flex: 1;">
                        <div style="font-weight: 600; font-size: 16px; color: rgba(119, 154, 234, .863);">${escapeHtml(JE.t('release_notes_latest'))}</div>
                        <div data-release style="font-size: 12px; min-height: 1.5em; color: rgba(255,255,255,0.7);"></div>
                    </div>
                    <button aria-label="${escapeHtml(JE.t('release_notes_close'))}" onclick="this.closest('#jellyfin-release-notes-notification').remove()" style="background: rgba(255,255,255,0.1); border: none; color: #fff; font-size: 20px; cursor: pointer; width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center; transition: background 0.2s; flex-shrink: 0;" onmouseover="this.style.background='rgba(255,255,255,0.2)'" onmouseout="this.style.background='rgba(255,255,255,0.1)'">×</button>
                </div>
            </div>
            <div data-notes aria-live="polite" style="flex: 1 1 auto; overflow-y: auto; padding: 20px; font-size: 13px; color: rgba(255,255,255,0.85); line-height: 1.6;">${escapeHtml(JE.t('leavingsoon_loading'))}</div>
            <div style="padding: 16px 20px; border-top: 1px solid rgba(255,255,255,0.1); display: flex; gap: 10px; flex-shrink: 0; background: rgba(0,0,0,0.2);">
                <a href="https://github.com/${GITHUB_REPO}/releases/latest" target="_blank" rel="noopener noreferrer" style="flex: 1; background: rgba(62, 116, 242, .741); border: 1px solid rgba(119, 154, 234, .863); color: white; text-decoration: none; padding: 10px 16px; border-radius: 6px; font-size: 13px; font-weight: 500; text-align: center; transition: background 0.2s;" onmouseover="this.style.background='#5284f3'" onmouseout="this.style.background='rgba(62, 116, 242, .741)'">${escapeHtml(JE.t('release_notes_view_full'))}</a>
                <button onclick="this.closest('#jellyfin-release-notes-notification').remove()" style="background: rgba(242, 81, 81, .71); border: 1px solid rgba(242, 81, 81, .2); color: white; padding: 10px 16px; border-radius: 6px; font-size: 13px; font-family: inherit; font-weight: 500; cursor: pointer; transition: background 0.2s;" onmouseover="this.style.background='#f36161'" onmouseout="this.style.background='rgba(242, 81, 81, .71)'">${escapeHtml(JE.t('release_notes_close'))}</button>
            </div>
        `;

        const notes = notification.querySelector('[data-notes]');
        const fill = (release: ReleaseView) => {
            const about = notification.querySelector('[data-release]');
            if (about) about.textContent = `${String(release.tagName)} - ${release.published.toLocaleDateString(JE.core?.mediaLanguage?.uiLocale?.() || undefined)}`;
            if (notes) notes.innerHTML = markdown(releaseNotesText(release.body, JE.t('release_notes_none')));
            notification.lastElementChild?.querySelector('a')?.setAttribute('href', release.htmlUrl); // The notes have links of their own.
        };
        const kept = known && Date.now() - known.at < KEPT_MS ? known.release : null;
        if (kept) fill(kept);

        document.body.appendChild(notification);
        leaveStep = JE.core?.ui?.windowStep?.(notification, closePanel);
        setTimeout(() => { notification.style.transform = 'translateY(-50%) translateX(0)'; }, 10);

        readable = !!kept;
        resetAutoCloseTimer();
        if (kept) return;
        try {
            const response = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`);
            if (!response.ok) throw new Error('Failed to fetch release data');
            known = { release: decodeRelease(await response.json(), GITHUB_REPO), at: Date.now() };
            fill(known.release);
        } catch (error) {
            console.error('🪼 Jellyfin Enhanced: Failed to fetch release notes:', error);
            if (notes) notes.textContent = JE.t('release_notes_load_failed');
        }
        readable = true;
        if (notification.isConnected) resetAutoCloseTimer();
    }

    // Shared with the panel modules (footer contribute link + release-notes button).
    internal.GITHUB_REPO = GITHUB_REPO;
    internal.showReleaseNotesNotification = showReleaseNotesNotification;

}

installUiReleaseNotes(panelHost());
