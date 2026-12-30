// /js/jellyseerr/issue-reporter.js
(function (JE) {
    'use strict';

    const logPrefix = '🪼 Jellyfin Enhanced: Issue Reporter:';
    const issueReporter = {};
    const escapeHtml = JE.escapeHtml;

    // Cache for user permission to report
    let cachedUserCanReport = null;

    // Reporting permission belongs to the signed-in Seerr-linked user;
    // re-resolve it after a user switch.
    JE.session?.onUserChange('issue-reporter', () => {
        cachedUserCanReport = null;
    });

    /**
     * Issue type definitions matching Jellyseerr's 4 core issue types
     * Jellyseerr uses: VIDEO (1), AUDIO (2), SUBTITLES (3), OTHER (4)
     */
    const getIssueTypes = () => [
        { value: '1', label: JE.t('jellyseerr_report_issue_type_video'), icon: JE.icon(JE.IconName.VIDEO) },
        { value: '2', label: JE.t('jellyseerr_report_issue_type_audio'), icon: JE.icon(JE.IconName.AUDIO) },
        { value: '3', label: JE.t('jellyseerr_report_issue_type_subtitles'), icon: JE.icon(JE.IconName.SUBTITLES) },
        { value: '4', label: JE.t('jellyseerr_report_issue_type_other'), icon: JE.icon(JE.IconName.QUESTION) }
    ];

    /**
     * Returns the item whose TMDB ID Seerr knows the media by. Seerr tracks TV
     * media only by the series' TMDB ID, while a Season or Episode carries its
     * own TMDB season/episode ID, so those resolve to their parent series.
     * @param {Object} item - Jellyfin item shown on the detail page.
     * @returns {Promise<Object|null>} The series for a Season/Episode (null if it can't be loaded), otherwise the item itself.
     */
    async function getTmdbSourceItem(item) {
        if (item?.Type !== 'Season' && item?.Type !== 'Episode') return item || null;
        // An Episode's ParentId is its season, so only a Season may fall back to it
        const seriesId = item.SeriesId || (item.Series && item.Series.Id) || (item.Type === 'Season' ? item.ParentId : null);
        const userId = ApiClient.getCurrentUserId();
        if (!seriesId || !userId) return null;
        try {
            return JE.helpers?.getItemCached
                ? await JE.helpers.getItemCached(seriesId, { userId })
                : await ApiClient.getItem(userId, seriesId);
        } catch (e) {
            console.debug(`${logPrefix} Could not load series ${seriesId} for ${item.Name}:`, e);
            return null;
        }
    }

    /**
     * Checks if issue reporting is available.
     * Season/Episode items are checked against their parent series' TMDB ID.
     * Returns: 'available', 'no-tmdb', 'no-jellyseerr', or 'no-both'
     * @returns {Promise<string>}
     */
    issueReporter.checkReportingAvailability = async function (item) {
        try {
            // Check Jellyseerr status first
            const statusUrl = ApiClient.getUrl('/JellyfinEnhanced/jellyseerr/status');
            const statusRes = await ApiClient.ajax({ type: 'GET', url: statusUrl, dataType: 'json' });
            const jellyseerrActive = statusRes && statusRes.active === true;

            const tmdbItem = await getTmdbSourceItem(item);
            const tmdbId = tmdbItem?.ProviderIds?.Tmdb || null;

            // Determine availability
            const hasTmdb = !!tmdbId;
            if (!hasTmdb && !jellyseerrActive) {
                return 'no-both';
            } else if (!hasTmdb) {
                return 'no-tmdb';
            } else if (!jellyseerrActive) {
                return 'no-jellyseerr';
            }

            // Both available
            return 'available';
        } catch (error) {
            console.debug(`${logPrefix} Error checking reporting availability:`, error);
            // On error, assume available and let the actual request fail if needed
            cachedUserCanReport = 'available';
            return 'available';
        }
    };

    /**
     * Shows the issue report modal for the given media item
     * @param {string} tmdbId - TMDB ID of the media
     * @param {string} itemName - Name of the media item
     * @param {string} mediaType - 'movie' or 'tv'
     * @param {string} backdropUrl - Optional backdrop image URL (full URL from Jellyfin or TMDB)
     */
    issueReporter.showReportModal = function (tmdbId, itemName, mediaType, backdropUrl = null, item = null) {
        // Create the form HTML
        const ISSUE_TYPES = getIssueTypes();
        const formHtml = `
            <style>
                .jellyseerr-issues-container { margin-top: 12px; }
                .jellyseerr-issues-header { font-weight: 700; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.5px; font-size: 12px; color: #888; }
                .jellyseerr-issue-section { margin-bottom: 14px; }
                .jellyseerr-issue-section-title { display: inline-block; padding: 4px 12px; border-radius: 999px; background: rgba(100, 100, 255, 0.2); color: #b0b0ff; font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.4px; margin: 0 0 10px; }
                .jellyseerr-issue-card { border: 1px solid rgba(255,255,255,0.08); background: rgba(255,255,255,0.03); border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; }
                .jellyseerr-issue-summary { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-weight: 600; color: #e6e6e6; }
                .jellyseerr-issue-reporter { color: #9aa; font-weight: 500; }
                .jellyseerr-issue-date { color: #9aa; font-size: 12px; }
                .jellyseerr-pill { display: inline-block; padding: 2px 8px; border-radius: 999px; background: rgba(0, 150, 255, 0.15); color: #8fd1ff; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px; }
                .pill-number-open { background: rgba(0, 150, 255, 0.15); color: #8fd1ff; }
                .pill-status-open { background: rgba(255, 200, 0, 0.18); color: #ffd666; }
                .pill-number-resolved, .pill-status-resolved { background: rgba(0, 180, 60, 0.18); color: #8dffb0; }
                .jellyseerr-issue-message { margin-top: 6px; color: #ddd; white-space: pre-wrap; }
                .jellyseerr-issue-comments { margin-top: 8px; border-top: 1px solid rgba(255,255,255,0.05); padding-top: 10px; display: grid; gap: 10px; }
                .jellyseerr-issue-comment { display: flex; align-items: flex-start; gap: 12px; }
                .jellyseerr-issue-avatar { position: relative; flex: none; width: 36px; height: 36px; border-radius: 50%; overflow: hidden; display: inline-flex; align-items: center; justify-content: center; background: rgba(148,163,184,0.3); color: #e2e8f0; font-weight: 700; }
                .jellyseerr-issue-avatar img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
                .jellyseerr-issue-summary .jellyseerr-issue-avatar { width: 22px; height: 22px; font-size: 11px; }
                .jellyseerr-issue-comment-main { flex: 1; min-width: 0; }
                .jellyseerr-issue-comment-body { position: relative; padding: 10px 14px; border-radius: 6px; background: rgba(30,41,59,0.9); border: 1px solid rgba(148,163,184,0.4); color: #eaeaea; font-size: 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
                .jellyseerr-issue-comment-body::before { content: ''; position: absolute; left: -6px; top: 12px; width: 10px; height: 10px; transform: rotate(45deg); background: rgb(30,41,59); border-left: 1px solid rgba(148,163,184,0.4); border-bottom: 1px solid rgba(148,163,184,0.4); }
                .jellyseerr-issue-comment-meta { font-size: 12px; color: #9aa; margin-top: 4px; text-align: right; }
                .jellyseerr-issue-reply { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 12px; }
                .jellyseerr-issue-reply .jellyseerr-modal-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 9px 16px; }
                .jellyseerr-issue-reply .jellyseerr-modal-button .material-icons { font-size: 18px; }
                .jellyseerr-modal-button-danger { background: #b91c1c; color: #fff; border: 1px solid #ef4444; }
                .jellyseerr-issues-empty { color: #9aa; padding: 8px 0; }
            </style>
            <div class="jellyseerr-issue-form">
                <div class="jellyseerr-form-group">
                    <label>${JE.t('jellyseerr_report_issue_type_label')}</label>
                    <div class="jellyseerr-issue-radio-group">
                        ${ISSUE_TYPES.map(type => `
                            <label class="jellyseerr-radio-label">
                                <input type="radio" name="issue-type" value="${type.value}" class="jellyseerr-radio-input" required>
                                <span class="jellyseerr-radio-option">${type.icon} ${type.label}</span>
                            </label>
                        `).join('')}
                    </div>
                </div>
                <div class="jellyseerr-form-group">
                    <label for="issue-message">${JE.t('jellyseerr_report_issue_message')}</label>
                    <textarea
                        id="issue-message"
                        class="jellyseerr-issue-textarea"
                        placeholder="${JE.t('jellyseerr_report_issue_message_placeholder')}"
                        rows="4"
                    ></textarea>
                </div>
                <div id="jellyseerr-tv-controls-placeholder"></div>
                <div class="jellyseerr-issues-container" id="jellyseerr-issues-container">
                    <div class="jellyseerr-issues-header">${JE.t('jellyseerr_existing_issues')}</div>
                    <div class="jellyseerr-issues-body" id="jellyseerr-issues-body">
                        <div class="jellyseerr-issues-loading" id="jellyseerr-issues-loading">${JE.t('jellyseerr_loading_issues')}</div>
                    </div>
                </div>
            </div>
        `;

        // Create modal using the existing modal system
        const { modalElement, show } = JE.jellyseerrModal.create({
            title: JE.t('jellyseerr_report_issue_title'),
            subtitle: itemName,
            bodyHtml: formHtml,
            backdropUrl: backdropUrl,
            buttonText: JE.t('jellyseerr_report_issue_submit'),
            onSave: async (modalEl, button, closeModal) => {
                const issueType = modalEl.querySelector('input[name="issue-type"]:checked')?.value;
                const message = modalEl.querySelector('#issue-message').value;

                // Read TV season/episode selections if present
                let problemSeason = 0;
                let problemEpisode = 0;
                const seasonEl = modalEl.querySelector('#issue-season');
                const episodeEl = modalEl.querySelector('#issue-episode');
                if (seasonEl) {
                    problemSeason = parseInt(seasonEl.value) || 0;
                }
                // Always read the episode value if the element exists (even when disabled/preset on episode pages)
                if (episodeEl) {
                    problemEpisode = parseInt(episodeEl.value) || 0;
                }

                if (!issueType) {
                    JE.toast('Issue Type is required', 3000);
                    return;
                }

                try {
                    button.disabled = true;
                    button.textContent = JE.t('jellyseerr_report_issue_submitting');

                    // Pass only the contents of the description box to the API
                    const result = await JE.jellyseerrAPI.reportIssue(tmdbId, mediaType, issueType, message, problemSeason, problemEpisode);

                    if (result) {
                        JE.toast(JE.t('jellyseerr_report_issue_success'), 3000);
                        console.log(`${logPrefix} Issue successfully reported for ${itemName}`);
                        closeModal();
                    } else {
                        throw new Error('No response from API');
                    }
                } catch (error) {
                    console.error(`${logPrefix} Error reporting issue:`, error);
                    const errorMsg = error?.message || error?.toString() || '';
                    if (error?.status === 403) {
                        JE.toast(JE.t('jellyseerr_err_no_issue_permission'), 4000);
                    } else if (errorMsg.toLowerCase().includes('jellyseerr') || errorMsg.toLowerCase().includes('unavailable') || error?.status === 503 || error?.status === 0) {
                        JE.toast('Jellyseerr is not available', 4000);
                    } else {
                        JE.toast(JE.t('jellyseerr_report_issue_error'), 4000);
                    }
                    button.disabled = false;
                    button.textContent = JE.t('jellyseerr_report_issue_submit');
                }
            }
        });

        show();

        // Load existing issues/comments for this item
        (async () => {
            const bodyEl = modalElement.querySelector('#jellyseerr-issues-body');
            const loadingEl = modalElement.querySelector('#jellyseerr-issues-loading');

            const renderEmpty = (msg = JE.t('jellyseerr_no_issues_yet')) => {
                if (bodyEl) bodyEl.innerHTML = `<div class="jellyseerr-issues-empty">${msg}</div>`;
            };

            const issueTypeLabels = {
                1: JE.t('jellyseerr_report_issue_type_video') || 'Video',
                2: JE.t('jellyseerr_report_issue_type_audio') || 'Audio',
                3: JE.t('jellyseerr_report_issue_type_subtitles') || 'Subtitles',
                4: JE.t('jellyseerr_report_issue_type_other') || 'Other'
            };

            const statusLabels = {
                1: JE.t('jellyseerr_issue_open') || 'Open',
                2: JE.t('jellyseerr_issue_resolved') || 'Resolved'
            };

            const fmtDate = (iso) => {
                if (!iso) return '';
                const d = new Date(iso);
                const day = String(d.getDate()).padStart(2, '0');
                const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
                const mon = monthNames[d.getMonth()];
                const year = d.getFullYear();
                const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
                return `${day}-${mon}-${year} ${time}`;
            };

            const userName = (user) => user?.jellyfinUsername || user?.displayName || user?.username || user?.email || 'Someone';

            // Seerr's own pictures come through the plugin; the initial stays when there is none or it fails to load.
            const avatarHtml = (user) => {
                const avatar = user?.avatar || '';
                const src = avatar.startsWith('/') ? `/JellyfinEnhanced/proxy/avatar?path=${encodeURIComponent(avatar)}` : avatar;
                const image = src ? `<img class="je-request-avatar" data-avatar-src="${escapeHtml(src)}" alt="" style="display:none" onerror="this.style.display='none'">` : '';
                return `<span class="jellyseerr-issue-avatar" aria-hidden="true">${escapeHtml(userName(user).charAt(0).toUpperCase())}${image}</span>`;
            };

            const timeAgo = (iso) => {
                const seconds = (new Date(iso).getTime() - Date.now()) / 1000;
                if (!Number.isFinite(seconds)) return '';
                const units = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]];
                // Chrome 71+: older TV engines show the date instead.
                if (!Intl.RelativeTimeFormat) return new Date(iso).toLocaleDateString();
                const [unit, size] = units.find(([, length]) => Math.abs(seconds) >= length) || ['second', 1];
                return new Intl.RelativeTimeFormat(undefined, { numeric: 'always' }).format(Math.round(seconds / size), unit);
            };

            const commentHtmlFor = (comment) => {
                const posted = escapeHtml(JE.t('jellyseerr_issue_posted', { time: timeAgo(comment.createdAt), name: '%NAME%' }))
                    .replace('%NAME%', () => `<strong>${escapeHtml(userName(comment.user))}</strong>`);
                return `
                    <div class="jellyseerr-issue-comment">
                        ${avatarHtml(comment.user)}
                        <div class="jellyseerr-issue-comment-main">
                            <div class="jellyseerr-issue-comment-body">${escapeHtml(comment.message || '')}</div>
                            <div class="jellyseerr-issue-comment-meta" title="${escapeHtml(fmtDate(comment.createdAt))}">${posted}</div>
                        </div>
                    </div>`;
            };

            // Only administrators get the close and reopen button. As in Seerr, its label says when the typed comment goes with it.
            const canSetStatus = !!JE.helpers?.isAdmin?.();
            const statusButtonLabel = (status, withComment) => JE.t(status === 'resolved'
                ? (withComment ? 'jellyseerr_issue_close_comment' : 'jellyseerr_issue_close')
                : (withComment ? 'jellyseerr_issue_reopen_comment' : 'jellyseerr_issue_reopen'));
            const buttonHtml = (style, icon, label, attributes) =>
                `<button type="button" class="jellyseerr-modal-button jellyseerr-modal-button-${style}" ${attributes}><span class="material-icons" aria-hidden="true">${icon}</span><span class="jellyseerr-issue-button-label">${escapeHtml(label)}</span></button>`;

            const renderCard = (issue) => {
                const createdAt = fmtDate(issue.createdAt);
                const comments = Array.isArray(issue.comments) ? issue.comments : [];

                // Use first comment as description when no issue.message
                const [firstComment, ...restComments] = comments;
                const commentsHtml = restComments.map(commentHtmlFor).join('');

                const mainMessage = escapeHtml(issue.message || (firstComment?.message || '(No description)'));
                const statusText = statusLabels[issue.status] || '';
                const isResolved = String(issue.status) === '2' || String(issue.status).toLowerCase() === 'resolved';
                const numberClass = isResolved ? 'pill-number-resolved' : 'pill-number-open';
                const statusClass = isResolved ? 'pill-status-resolved' : 'pill-status-open';
                const summary = `<span class="jellyseerr-pill ${numberClass}">#${escapeHtml(String(issue.id))}</span><span class="jellyseerr-pill ${statusClass}">${escapeHtml(statusText || (isResolved ? 'Resolved' : 'Open'))}</span>${createdAt ? ` <span class="jellyseerr-issue-date">${createdAt}</span>` : ''}`;
                const nextStatus = isResolved ? 'open' : 'resolved';
                const statusButton = canSetStatus
                    ? buttonHtml(isResolved ? 'secondary' : 'danger', isResolved ? 'refresh' : 'check_circle_outline', statusButtonLabel(nextStatus, false), `data-status="${nextStatus}"`)
                    : '';
                const placeholder = escapeHtml(JE.t('jellyseerr_issue_add_comment'));
                // Only where Seerr would accept it: the reporter, or someone who manages issues.
                const replyHtml = issue.canComment ? `
                        <div class="jellyseerr-issue-reply">
                            <textarea class="jellyseerr-issue-textarea" rows="3" placeholder="${placeholder}" aria-label="${placeholder} #${escapeHtml(String(issue.id))}"></textarea>
                            ${statusButton}
                            ${buttonHtml('primary', 'chat_bubble_outline', JE.t('jellyseerr_issue_comment'), 'data-comment disabled')}
                        </div>` : '';
                return `
                    <div class="jellyseerr-issue-card" data-issue-id="${escapeHtml(String(issue.id))}">
                        <div class="jellyseerr-issue-summary">${summary}${avatarHtml(issue.createdBy)}<span class="jellyseerr-issue-reporter">${escapeHtml(userName(issue.createdBy))}</span></div>
                        <div class="jellyseerr-issue-message">${mainMessage}</div>
                        ${commentsHtml ? `<div class="jellyseerr-issue-comments">${commentsHtml}</div>` : ''}
                        ${replyHtml}
                    </div>
                `;
            };

            // Comment needs text; the status button's label follows it.
            const syncReply = (card) => {
                const hasText = !!card.querySelector('textarea').value.trim();
                card.querySelector('[data-comment]').disabled = !hasText;
                const statusButton = card.querySelector('[data-status]');
                if (statusButton) statusButton.querySelector('.jellyseerr-issue-button-label').textContent = statusButtonLabel(statusButton.dataset.status, hasText);
            };

            bodyEl?.addEventListener('input', (e) => {
                if (e.target.closest('.jellyseerr-issue-reply')) syncReply(e.target.closest('.jellyseerr-issue-card'));
            });

            // Comment on, close or reopen an existing issue. Typed text goes first, so a failure never closes without it.
            bodyEl?.addEventListener('click', async (e) => {
                const button = e.target.closest('.jellyseerr-issue-reply button');
                if (!button) return;
                const card = button.closest('.jellyseerr-issue-card');
                const input = card.querySelector('textarea');
                const status = button.dataset.status;
                const message = input.value.trim();
                if (!status && !message) return;
                const issueId = Number(card.dataset.issueId);
                card.querySelectorAll('.jellyseerr-issue-reply button').forEach(b => { b.disabled = true; });
                input.readOnly = true;
                let changed = false;
                try {
                    if (message) {
                        await JE.jellyseerrAPI.replyToIssue(issueId, message);
                        changed = true;
                        input.value = '';
                    }
                    if (status) {
                        await JE.jellyseerrAPI.setIssueStatus(issueId, status);
                        changed = true;
                    }
                } catch (error) {
                    console.error(`${logPrefix} Failed to update issue ${issueId}:`, error);
                    JE.toast(JE.t('jellyseerr_issue_update_error'), 4000);
                }
                const issue = changed ? await JE.jellyseerrAPI.fetchIssueById(issueId) : null;
                if (!issue) {
                    input.readOnly = false;
                    card.querySelectorAll('[data-status]').forEach(b => { b.disabled = false; });
                    syncReply(card);
                    return;
                }
                const template = document.createElement('template');
                template.innerHTML = renderCard(issue).trim();
                const redrawn = template.content.firstElementChild;
                card.replaceWith(redrawn);
                const redrawnInput = redrawn.querySelector('textarea');
                if (redrawnInput) {
                    redrawnInput.value = input.value;
                    syncReply(redrawn);
                }
                JE.helpers?.hydrateAvatarImages?.(redrawn);
            });

            try {
                if (loadingEl) loadingEl.textContent = JE.t('jellyseerr_loading_issues');
                const res = await JE.jellyseerrAPI.fetchIssuesForMedia(tmdbId, mediaType, { take: 50, filter: 'all' });
                let issues = res?.results || [];

                if (!issues.length) {
                    renderEmpty();
                    return;
                }

                const enriched = await Promise.all(issues.map(async (issue) => {
                    try {
                        const full = await JE.jellyseerrAPI.fetchIssueById(issue.id);
                        return full || issue;
                    } catch (_) { return issue; }
                }));

                issues = enriched;

                // Group by type to separate the four issue categories
                const grouped = issues.reduce((acc, issue) => {
                    const key = issue.issueType || issue.problemType || 'unknown';
                    acc[key] = acc[key] || [];
                    acc[key].push(issue);
                    return acc;
                }, {});

                const typeOrder = [1, 2, 3, 4, 'unknown'];

                const sections = typeOrder
                    .filter(key => grouped[key] && grouped[key].length)
                    .map(key => {
                        const label = issueTypeLabels[key] || 'Other';
                        const cards = grouped[key]
                            .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
                            .map(renderCard).join('');

                        return `
                            <div class="jellyseerr-issue-section">
                                <div class="jellyseerr-issue-section-title">${label}</div>
                                ${cards}
                            </div>
                        `;
                    }).join('');

                if (bodyEl) {
                    bodyEl.innerHTML = sections;
                    JE.helpers?.hydrateAvatarImages?.(bodyEl);
                }

            } catch (err) {
                console.error(`${logPrefix} Failed to load existing issues:`, err);
                renderEmpty(JE.t('jellyseerr_load_issues_error'));
            }
        })();

        // If this is a TV item, augment the modal with season/episode selectors
        if (mediaType === 'tv') {
            (async () => {
                try {
                    const placeholder = modalElement.querySelector('#jellyseerr-tv-controls-placeholder');
                    if (!placeholder) return;

                    // Build the container for season/episode controls
                    const controlsHtml = `
                        <div class="jellyseerr-form-group">
                            <label for="issue-season">${JE.t('jellyseerr_report_issue_season')}</label>
                            <select id="issue-season" class="jellyseerr-select"></select>
                        </div>
                        <div class="jellyseerr-form-group">
                            <label for="issue-episode">${JE.t('jellyseerr_report_issue_episode')}</label>
                            <select id="issue-episode" class="jellyseerr-select"></select>
                        </div>
                    `;

                    placeholder.innerHTML = controlsHtml;

                    const seasonSelect = modalElement.querySelector('#issue-season');
                    const episodeSelect = modalElement.querySelector('#issue-episode');

                    // Helper to clear and set options
                    const setOptions = (selectEl, options) => {
                        selectEl.innerHTML = '';
                        for (const opt of options) {
                            const o = document.createElement('option');
                            o.value = String(opt.value);
                            o.textContent = opt.label;
                            selectEl.appendChild(o);
                        }
                    };

                    // Default state: disable controls until we populate
                    seasonSelect.disabled = true;
                    episodeSelect.disabled = true;

                    // Prefer to query the local Jellyfin server for available seasons/episodes
                    let normalized = [];
                    try {
                        // Determine the seriesId to query for seasons
                        let seriesId = null;
                        if (item?.Type === 'Series') seriesId = item.Id;
                        else if (item?.Type === 'Season' || item?.Type === 'Episode') seriesId = item.SeriesId || item.ParentId || (item.Series && item.Series.Id) || null;

                        if (seriesId) {
                            // Fetch seasons present on the Jellyfin server
                            const userId = ApiClient.getCurrentUserId();
                            const seasonsRes = await ApiClient.ajax({
                                type: 'GET',
                                url: ApiClient.getUrl('/Items', {
                                    ParentId: seriesId,
                                    IncludeItemTypes: 'Season',
                                    SortBy: 'IndexNumber',
                                    SortOrder: 'Ascending',
                                    Fields: 'IndexNumber,SeasonNumber',
                                    userId: userId
                                }),
                                dataType: 'json'
                            });

                            const seasonsList = seasonsRes?.Items || [];
                            normalized = seasonsList.map(s => ({
                                seasonNumber: parseInt(s.IndexNumber || s.SeasonNumber || s.ParentIndexNumber || 0) || 0,
                                id: s.Id,
                                episodes: []
                            })).filter(s => s.seasonNumber > 0);

                            // For each season, fetch episodes (only titles and numbers)
                            for (const s of normalized) {
                                try {
                                    const epsRes = await ApiClient.ajax({
                                        type: 'GET',
                                        url: ApiClient.getUrl('/Items', {
                                            ParentId: s.id,
                                            IncludeItemTypes: 'Episode',
                                            SortBy: 'IndexNumber',
                                            SortOrder: 'Ascending',
                                            Fields: 'IndexNumber,Name',
                                            userId: ApiClient.getCurrentUserId()
                                        }),
                                        dataType: 'json'
                                    });
                                    const eps = epsRes?.Items || [];
                                    s.episodes = eps.map(ep => ({ episodeNumber: parseInt(ep.IndexNumber || ep.ParentIndexNumber || ep.Index || 0) || 0, title: ep.Name || ep.Title || '' }));
                                } catch (e) {
                                    console.debug(`${logPrefix} Failed to fetch episodes for season ${s.seasonNumber}:`, e);
                                    s.episodes = [];
                                }
                            }
                        }
                    } catch (e) {
                        console.debug(`${logPrefix} Error fetching seasons/episodes from Jellyfin:`, e);
                        normalized = [];
                    }

                    // If no seasons found on server, fallback to minimal inference
                    if (!normalized || normalized.length === 0) {
                        const seasonCount = item?.SeasonCount || (item && item.Seasons && item.Seasons.length) || 0;
                        if (seasonCount && seasonCount > 0) {
                            for (let i = 1; i <= seasonCount; i++) normalized.push({ seasonNumber: i, episodes: [] });
                        }
                    }

                    // If still no seasons discovered, show a single 'All seasons' option and disable episode selector
                    if (!normalized || normalized.length === 0) {
                        setOptions(seasonSelect, [{ value: 0, label: JE.t('jellyseerr_select_all_seasons') || 'All seasons' }]);
                        seasonSelect.disabled = true;
                        setOptions(episodeSelect, [{ value: 0, label: JE.t('jellyseerr_select_all_episodes') || 'All episodes' }]);
                        episodeSelect.disabled = true;
                        return;
                    }

                    // Build season options
                    const seasonOptions = [];
                    // If more than one season, add 'All seasons'
                    if (normalized.length > 1) {
                        seasonOptions.push({ value: 0, label: JE.t('jellyseerr_select_all_seasons') || 'All seasons' });
                    }
                    for (const s of normalized) {
                        seasonOptions.push({ value: s.seasonNumber, label: `${JE.t('jellyseerr_report_issue_season') || 'Season'} ${s.seasonNumber}` });
                    }

                    setOptions(seasonSelect, seasonOptions);
                    seasonSelect.disabled = false;

                    // Helper to populate episodes for a season
                    const populateEpisodesForSeason = (seasonNum) => {
                        const s = normalized.find(x => x.seasonNumber === parseInt(seasonNum));
                        if (!s) {
                            setOptions(episodeSelect, [{ value: 0, label: JE.t('jellyseerr_select_all_episodes') || 'All episodes' }]);
                            episodeSelect.disabled = true;
                            return;
                        }
                        const eps = s.episodes && s.episodes.length > 0 ? s.episodes : [];
                        const epOptions = [{ value: 0, label: JE.t('jellyseerr_select_all_episodes') || 'All episodes' }];
                        if (eps.length > 0) {
                            for (const ep of eps) epOptions.push({ value: ep.episodeNumber, label: `${JE.t('jellyseerr_report_issue_episode') || 'Episode'} ${ep.episodeNumber}${ep.title ? ' — ' + ep.title : ''}` });
                        }
                        setOptions(episodeSelect, epOptions);
                        episodeSelect.disabled = false;
                    };

                    // If we are on a Season or Episode detail, try to preselect
                    const curType = item?.Type;
                    let curSeasonNum = null;
                    let curEpisodeNum = null;
                    if (curType === 'Season') {
                        curSeasonNum = item?.IndexNumber || item?.SeasonNumber || null;
                    } else if (curType === 'Episode') {
                        // Many Episode items have ParentIndexNumber for season and IndexNumber for episode
                        curSeasonNum = item?.ParentIndexNumber || item?.SeasonIndex || item?.ParentIndex || item?.SeasonNumber || null;
                        curEpisodeNum = item?.IndexNumber || item?.EpisodeNumber || null;
                    }

                    // Preselect logic
                    if (curSeasonNum) {
                        // If season options include the season, set select
                        const valToSet = String(curSeasonNum);
                        const opt = Array.from(seasonSelect.options).find(o => o.value === valToSet);
                        if (opt) seasonSelect.value = valToSet;
                        // If this is a Season detail, and only one season or user likely doesn't need to change, disable changing seasons
                        if (curType === 'Season') {
                            seasonSelect.disabled = true;
                        }
                        // populate episodes for that season
                        populateEpisodesForSeason(curSeasonNum);
                        if (curEpisodeNum) {
                            // try to set episode value and disable modification for episode detail
                            const epOpt = Array.from(episodeSelect.options).find(o => o.value === String(curEpisodeNum));
                            if (epOpt) episodeSelect.value = String(curEpisodeNum);
                            if (curType === 'Episode') {
                                episodeSelect.disabled = true;
                                seasonSelect.disabled = true;
                            }
                        }
                    } else {
                        // Default: set to 'All seasons' if present, and disable episode select
                        if (normalized.length > 1) {
                            seasonSelect.value = '0';
                            // Ensure the episode select shows the 'All episodes' option when defaulting
                            setOptions(episodeSelect, [{ value: 0, label: JE.t('jellyseerr_select_all_episodes') || 'All episodes' }]);
                            episodeSelect.disabled = true;
                        } else {
                            // Single season - select it
                            seasonSelect.value = String(normalized[0].seasonNumber);
                            populateEpisodesForSeason(normalized[0].seasonNumber);
                        }
                    }

                    // When season changes, update episodes
                    seasonSelect.addEventListener('change', () => {
                        const val = seasonSelect.value;
                        if (!val || val === '0') {
                            // All seasons => show a single "All episodes" option to avoid blank UI and disable selection
                            setOptions(episodeSelect, [{ value: 0, label: JE.t('jellyseerr_select_all_episodes') || 'All episodes' }]);
                            episodeSelect.disabled = true;
                        } else {
                            populateEpisodesForSeason(parseInt(val));
                        }
                    });

                } catch (err) {
                    console.debug(`${logPrefix} Error building tv controls:`, err);
                }
            })();
        }
    };

    /**
     * Adds a report issue button to the item detail page
     * @param {HTMLElement} container - Container to append the button to
     * @param {string} tmdbId - TMDB ID of the media
     * @param {string} itemName - Name of the media item
     * @param {string} mediaType - 'movie' or 'tv'
     * @param {string} backdropUrl - Optional backdrop image URL
     */
    issueReporter.createReportButton = function (container, tmdbId, itemName, mediaType, backdropUrl = null, item = null) {
        if (!container) {
            console.warn(`${logPrefix} Container not found for report button`);
            return null;
        }

        const button = document.createElement('button', 'emby-button');
        button.className = 'button-flat detailButton emby-button jellyseerr-report-issue-icon';
        button.type = 'button';
        button.setAttribute('aria-label', JE.t('jellyseerr_report_issue_button'));
        button.title = JE.t('jellyseerr_report_issue_button');
        button.innerHTML = `
            <div class="detailButton-content">
                <span class="material-icons detailButton-icon warning" aria-hidden="true"></span>
            </div>
        `;

        button.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            issueReporter.showReportModal(tmdbId, itemName, mediaType, backdropUrl, item);
        });

        return button;
    };

    /**
     * Create a disabled "unavailable" button to show when reporting isn't possible
     * @param {HTMLElement} container
     * @param {string} itemName
     * @param {string} mediaType
     */
    issueReporter.createUnavailableButton = function (container, itemName, mediaType, reason = 'unavailable') {
        if (!container) return null;

        const button = document.createElement('button', 'emby-button');
        button.className = 'button-flat detailButton emby-button jellyseerr-report-unavailable-icon';
        button.type = 'button';

        let ariaLabel = JE.t('jellyseerr_report_unavailable_button');
        let title = JE.t('jellyseerr_report_unavailable_button');

        if (reason === 'no-tmdb') {
            ariaLabel = 'TMDB ID not found';
            title = 'TMDB ID not found for this item';
        } else if (reason === 'no-jellyseerr') {
            ariaLabel = 'Jellyseerr unavailable';
            title = 'Jellyseerr is not available';
        } else if (reason === 'no-both') {
            ariaLabel = 'Reporting services unavailable';
            title = 'TMDB ID not found and Jellyseerr is not available';
        } else if (reason === 'no-permissions') {
            ariaLabel = 'Not enough permissions';
            title = 'Not enough permissions to report';
        }

        button.setAttribute('aria-label', ariaLabel);
        button.title = title;
        button.disabled = true;
        button.innerHTML = `
            <div class="detailButton-content">
                <span class="material-icons detailButton-icon" aria-hidden="true">warning_off</span>
            </div>
        `;

        // Still allow click to show a helpful toast explaining why
        button.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (reason === 'no-tmdb') {
                JE.toast('TMDB ID not found for this item', 4000);
            } else if (reason === 'no-jellyseerr') {
                JE.toast('Jellyseerr is not available', 4000);
            } else if (reason === 'no-both') {
                JE.toast('TMDB ID not found and Jellyseerr is not available', 4000);
            } else if (reason === 'no-permissions') {
                JE.toast('You do not have permissions to report issues', 4000);
            } else {
                JE.toast(JE.t('jellyseerr_report_unavailable_toast'), 4000);
            }
        });

        return button;
    };

    /**
     * Attempts to fetch TMDB ID from external sources as a fallback
     * Uses OMDB API or other methods to find TMDB ID
     */
    issueReporter.getTmdbIdFallback = async function (itemName, mediaType, item) {
        try {
            console.debug(`${logPrefix} Attempting fallback TMDB lookup for ${itemName}`);

            // Check other provider IDs that might help
            if (item.ProviderIds?.Imdb) {
                console.debug(`${logPrefix} Found IMDB ID: ${item.ProviderIds.Imdb}, could use for lookup`);
            }

            // Try to use External URLs which might contain TMDB link
            if (item.ExternalUrls) {
                // Normalize to array of values (ExternalUrls may be an array or an object/map)
                const rawUrls = Array.isArray(item.ExternalUrls) ? item.ExternalUrls : Object.values(item.ExternalUrls || {});

                for (const entry of rawUrls) {
                    try {
                        let urlStr = null;

                        if (typeof entry === 'string') {
                            urlStr = entry;
                        } else if (entry && typeof entry === 'object') {
                            // Common properties that might contain the URL
                            urlStr = entry.Url || entry.url || entry.Value || entry.value || entry.Href || entry.href || entry.Link || entry.link || entry.Path || entry.path || null;

                            // Fallback: scan object's string values for a tmdb link
                            if (!urlStr) {
                                for (const v of Object.values(entry)) {
                                    if (typeof v === 'string' && v.includes('tmdb')) {
                                        urlStr = v;
                                        break;
                                    }
                                }
                            }
                        }

                        if (typeof urlStr === 'string' && urlStr.includes('tmdb')) {
                            const match = urlStr.match(/\/(\d+)/);
                            if (match) {
                                return match[1];
                            }
                        }
                    } catch (e) {
                        // Continue to next entry if any unexpected structure is encountered
                        console.debug(`${logPrefix} Skipping ExternalUrls entry due to error:`, e);
                        continue;
                    }
                }
            }

            // Second-level fallback: query Jellyseerr search by IMDB ID or by title+year
            try {
                if (JE && JE.jellyseerrAPI && typeof JE.jellyseerrAPI.search === 'function') {
                    // Prefer IMDB lookup when available
                    const imdbId = item.ProviderIds?.Imdb;
                    if (imdbId) {
                        console.debug(`${logPrefix} Trying Jellyseerr search by IMDB ID: ${imdbId}`);
                        const res = await JE.jellyseerrAPI.search(imdbId);
                        if (res && Array.isArray(res.results) && res.results.length > 0) {
                            // Prefer a result with matching mediaType
                            const match = res.results.find(r => (r.mediaType === mediaType || (mediaType === 'tv' && r.mediaType === 'tv') || (mediaType === 'movie' && r.mediaType === 'movie')) && r.id);
                            if (match && match.id) {
                                console.log(`${logPrefix} Found TMDB ID via Jellyseerr search (IMDB): ${match.id}`);
                                return String(match.id);
                            }
                            // Otherwise pick first with an id
                            if (res.results[0].id) {
                                console.log(`${logPrefix} Found TMDB ID via Jellyseerr search (IMDB fallback): ${res.results[0].id}`);
                                return String(res.results[0].id);
                            }
                        }
                    }

                    // Try name + year search
                    const year = item.ProductionYear || (item.PremiereDate ? item.PremiereDate.substring(0, 4) : null) || '';
                    const titleQuery = `${item.Name}${year ? ' ' + year : ''}`;
                    console.debug(`${logPrefix} Trying Jellyseerr search by title: "${titleQuery}"`);
                    const res2 = await JE.jellyseerrAPI.search(titleQuery);
                    if (res2 && Array.isArray(res2.results) && res2.results.length > 0) {
                        // Try to find best match: exact title and same year
                        const exact = res2.results.find(r => {
                            const rTitle = (r.title || r.name || '').toString().toLowerCase();
                            const itemTitle = (item.Name || '').toString().toLowerCase();
                            const rYear = (r.releaseDate || r.firstAirDate || '').toString().substring(0, 4) || '';
                            return rTitle === itemTitle && (year === '' || rYear === '' || rYear === String(year));
                        });
                        if (exact && exact.id) {
                            console.log(`${logPrefix} Found TMDB ID via Jellyseerr search (exact title): ${exact.id}`);
                            return String(exact.id);
                        }

                        // Fallback to first result with matching mediaType
                        const byType = res2.results.find(r => (r.mediaType === mediaType || (!r.mediaType && r.id)) && r.id);
                        if (byType && byType.id) {
                            console.log(`${logPrefix} Found TMDB ID via Jellyseerr search (title fallback): ${byType.id}`);
                            return String(byType.id);
                        }
                    }
                }
            } catch (error) {
                console.debug(`${logPrefix} Jellyseerr search fallback failed:`, error);
            }

            return null;
        } catch (error) {
            console.debug(`${logPrefix} Fallback lookup failed:`, error);
            return null;
        }
    };

    /**
     * Fetches open issues for the item and applies an orange indicator + count badge
     * to the report button. No-op if JellyseerrShowIssueIndicator is off.
     */
    issueReporter.applyIssueIndicator = async function (button, tmdbId, mediaType) {
        if (!JE.pluginConfig?.JellyseerrShowIssueIndicator) return;
        try {
            const result = await JE.jellyseerrAPI.fetchIssuesForMedia(tmdbId, mediaType, { take: 50, filter: 'open' });
            const openIssues = result?.results || [];
            if (openIssues.length === 0) return;

            // Inject CSS once per page load
            if (!document.getElementById('je-issue-indicator-style')) {
                const style = document.createElement('style');
                style.id = 'je-issue-indicator-style';
                style.textContent = `
                    .jellyseerr-report-issue-icon.has-open-issues .detailButton-icon { color: #f97316 !important; }
                    .jellyseerr-report-issue-icon { position: relative; }
                    .jellyseerr-issue-count-badge {
                        position: absolute; top: 2px; right: 2px;
                        background: #f97316; color: #fff;
                        font-size: 10px; font-weight: 700;
                        border-radius: 999px; min-width: 16px; height: 16px;
                        display: flex; align-items: center; justify-content: center;
                        padding: 0 3px; pointer-events: none; line-height: 1;
                        box-shadow: 0 1px 3px rgba(0,0,0,0.5); z-index: 10;
                    }
                `;
                document.head.appendChild(style);
            }

            button.classList.add('has-open-issues');

            const badge = document.createElement('span');
            badge.className = 'jellyseerr-issue-count-badge';
            badge.textContent = openIssues.length > 9 ? '9+' : String(openIssues.length);
            button.appendChild(badge);

            const issuesLabel = JE.t('jellyseerr_existing_issues') || 'Issues';
            const openLabel = JE.t('jellyseerr_issue_open') || 'Open';
            const reportLabel = JE.t('jellyseerr_report_issue_button') || 'Report issue';
            const tooltipText = `${openIssues.length} ${openLabel} ${issuesLabel} - ${reportLabel}`;
            button.title = tooltipText;
            button.setAttribute('aria-label', tooltipText);
        } catch (e) {
            console.debug(`${logPrefix} applyIssueIndicator failed:`, e);
        }
    };

    /**
     * Attempts to add the report issue button to the current detail page
     */
    issueReporter.tryAddButton = async function () {
        const itemDetailPage = document.querySelector('#itemDetailPage:not(.hide)');
        if (!itemDetailPage) {
            return false;
        }
        // Don't add if plugin or report-button feature is disabled
        if (!JE.pluginConfig?.JellyseerrEnabled || !JE.pluginConfig?.JellyseerrShowReportButton) {
            console.debug(`${logPrefix} Jellyseerr integration or report button disabled, skipping`);
            return false;
        }

        // Check if we already added the button (either active or unavailable)
        if (itemDetailPage.querySelector('.jellyseerr-report-issue-icon, .jellyseerr-report-unavailable-icon')) {
            console.debug(`${logPrefix} Report button already exists`);
            return true;
        }

        try {
            // Get item ID from URL hash (same way as reviews.js)
            const itemId = new URLSearchParams(window.location.hash.split('?')[1]).get('id');
            if (!itemId) {
                console.debug(`${logPrefix} No item ID in URL`);
                return false;
            }

            // Fetch item data from Jellyfin API (same way as reviews.js)
            const userId = ApiClient.getCurrentUserId();
            if (!userId) {
                console.debug(`${logPrefix} No user ID found`);
                return false;
            }

            const item = JE.helpers?.getItemCached
                ? await JE.helpers.getItemCached(itemId, { userId })
                : await ApiClient.getItem(userId, itemId);
            if (!item) {
                console.debug(`${logPrefix} Could not fetch item data`);
                return false;
            }

            // Gate on item type FIRST, before any availability/TMDB lookup — items
            // like MusicVideo, Audio, Book, Photo, BoxSet, etc. can never be reported
            // regardless of TMDB/Jellyseerr state, so there's no point doing a status
            // round-trip (or showing a disabled button) for something that's
            // permanently out of scope rather than transiently unavailable.
            const isTvLike = ['Series', 'Season', 'Episode'].includes(item.Type);
            const isMovie = item.Type === 'Movie';
            if (!isTvLike && !isMovie) {
                console.debug(`${logPrefix} Skipping ${item.Name}: unsupported item type (${item.Type}) — not a Movie/Series/Season/Episode`);
                return false;
            }

            // Special seasons/episodes (season 0) aren't reportable either.
            try {
                if (item.Type === 'Season') {
                    const seasonNumber = parseInt(item.IndexNumber || item.SeasonNumber || item.Index || 0) || 0;
                    if (seasonNumber === 0) {
                        console.debug(`${logPrefix} Skipping ${item.Name}: special season (season 0)`);
                        return false;
                    }
                }

                if (item.Type === 'Episode') {
                    // Episode items often contain the season number in ParentIndexNumber or SeasonNumber
                    const parentSeason = parseInt(item.ParentIndexNumber || item.SeasonIndex || item.ParentIndex || item.SeasonNumber || 0) || 0;
                    if (parentSeason === 0) {
                        console.debug(`${logPrefix} Skipping ${item.Name}: special episode (season 0)`);
                        return false;
                    }
                }
            } catch (e) {
                // If any unexpected shape, don't block the flow; just continue
                console.debug(`${logPrefix} Could not determine season index for special detection:`, e);
            }

            const mediaType = isTvLike ? 'tv' : 'movie';

            // Check if reporting is available (item has TMDB ID and Jellyseerr configured)
            const availability = await issueReporter.checkReportingAvailability(item);

            // If services not available, show unavailable button — except when the
            // item itself simply has no TMDB ID (e.g. MusicVideo, or any other type
            // TMDB doesn't catalog). That's not a transient/fixable state like
            // Jellyseerr being down, so there's nothing useful to report on this
            // item; skip silently rather than cluttering the page with a disabled
            // button that always explains the same permanent limitation.
            if (availability === 'no-tmdb' || availability === 'no-both') {
                console.debug(`${logPrefix} Skipping ${item.Name}: no TMDB ID available, nothing to report against`);
                return false;
            }
            if (availability !== 'available') {
                console.debug(`${logPrefix} Reporting not available: ${availability}`);

                // Try to add an unavailable button
                let buttonContainerUnavail = null;
                const selectorsUnavail = [
                    '.detailButtons',
                    '.itemActionsBottom',
                    '[class*="ActionButtons"]',
                    '.mainDetailButtons',
                    '.detailButtonsContainer',
                    '[class*="primaryActions"]',
                    '.topBarSecondaryMenus + *'
                ];

                for (const sel of selectorsUnavail) {
                    const found = itemDetailPage.querySelector(sel);
                    if (found) {
                        buttonContainerUnavail = found;
                        break;
                    }
                }

                if (!buttonContainerUnavail) {
                    const allButtons = itemDetailPage.querySelectorAll('button');
                    if (allButtons.length > 0) {
                        buttonContainerUnavail = allButtons[allButtons.length - 1].parentElement;
                    }
                }

                if (buttonContainerUnavail) {
                    const unavailButton = issueReporter.createUnavailableButton(buttonContainerUnavail, '', '', availability);
                    if (unavailButton) {
                        const moreButton = buttonContainerUnavail.querySelector('.btnMoreCommands');
                        if (moreButton) {
                            buttonContainerUnavail.insertBefore(unavailButton, moreButton);
                        } else {
                            buttonContainerUnavail.appendChild(unavailButton);
                        }
                        console.log(`${logPrefix} Added unavailable report button (${availability})`);
                        return true;
                    }
                }
                return false;
            }

            // Season/Episode report against their series: Seerr has no media record
            // for a TMDB season/episode ID, and the issue carries the season and
            // episode numbers instead (problemSeason/problemEpisode).
            const tmdbItem = await getTmdbSourceItem(item);
            let tmdbId = tmdbItem?.ProviderIds?.Tmdb;

            console.debug(`${logPrefix} Checking item: ${item.Name} (type=${item.Type}, mediaType=${mediaType}, TMDB: ${tmdbId})`);

            // If still no TMDB ID, try the general fallback lookup (may inspect names/urls)
            if (!tmdbId) {
                console.debug(`${logPrefix} No direct TMDB ID found for ${item.Name}, trying fallback...`);
                tmdbId = tmdbItem ? await issueReporter.getTmdbIdFallback(tmdbItem.Name, mediaType, tmdbItem) : null;

                if (!tmdbId) {
                    // No TMDB ID for this item, and the fallback search couldn't find one
                    // either. As above: this isn't a transient state, so skip silently
                    // instead of inserting a disabled "unavailable" button.
                    console.debug(`${logPrefix} No TMDB ID could be resolved for ${item.Name} (fallback also failed), skipping button`);
                    return false;
                } else {
                    console.log(`${logPrefix} Found TMDB ID via fallback: ${tmdbId}`);
                }
            }

            // Find the appropriate container for the button - check multiple locations
            let buttonContainer = null;

            // Try specific button container selectors
            const selectors = [
                '.detailButtons',
                '.itemActionsBottom',
                '[class*="ActionButtons"]',
                '.mainDetailButtons',
                '.detailButtonsContainer',
                '[class*="primaryActions"]',
                '.topBarSecondaryMenus + *'  // Element after topBarSecondaryMenus
            ];

            for (const selector of selectors) {
                const found = itemDetailPage.querySelector(selector);
                if (found) {
                    buttonContainer = found;
                    console.debug(`${logPrefix} Found button container with selector: ${selector}`);
                    break;
                }
            }

            // If still not found, look for any container with buttons
            if (!buttonContainer) {
                const allButtons = itemDetailPage.querySelectorAll('button');
                if (allButtons.length > 0) {
                    buttonContainer = allButtons[allButtons.length - 1].parentElement;
                    console.debug(`${logPrefix} Using parent of last button as container`);
                }
            }

            if (!buttonContainer) {
                console.debug(`${logPrefix} Could not find button container for ${item.Name}`);
                return false;
            }

            // Extract backdrop URL from Jellyfin item
            let backdropUrl = null;
            if (item.BackdropImageTags && item.BackdropImageTags.length > 0) {
                const tag = item.BackdropImageTags[0];
                backdropUrl = ApiClient.getUrl(`Items/${item.Id}/Images/Backdrop`, { tag: tag, quality: 40 });
            } else if (item.ParentBackdropImageTags && item.ParentBackdropImageTags.length > 0) {
                const tag = item.ParentBackdropImageTags[0];
                const parentId = item.ParentBackdropItemId || item.ParentId || item.SeriesId;
                if (parentId) {
                    backdropUrl = ApiClient.getUrl(`Items/${parentId}/Images/Backdrop`, { tag: tag, quality: 40 });
                }
            }
            const button = issueReporter.createReportButton(
                buttonContainer,
                tmdbId,
                item.Name,
                mediaType,
                backdropUrl,
                item
            );

            if (button) {
                // Try to insert before btnMoreCommands, otherwise append
                const moreButton = buttonContainer.querySelector('.btnMoreCommands');
                if (moreButton) {
                    buttonContainer.insertBefore(button, moreButton);
                } else {
                    buttonContainer.appendChild(button);
                }
                console.log(`${logPrefix} ✓ Report issue button added to ${item.Name} (${mediaType}, TMDB: ${tmdbId})`);
                // Fire-and-forget: colour button orange + count badge when open issues exist
                issueReporter.applyIssueIndicator(button, tmdbId, mediaType);
                return true;
            }
        } catch (error) {
            console.warn(`${logPrefix} Error adding button:`, error);
        }

        return false;
    };

    /**
     * Initializes issue reporter on item detail pages
     */
    issueReporter.initialize = async function () {
        if (!JE.pluginConfig?.JellyseerrEnabled || !JE.pluginConfig?.JellyseerrShowReportButton) {
            console.debug(`${logPrefix} Jellyseerr integration or report-button feature disabled, skipping initialization`);
            return;
        }

        JE.jellyseerrUI?.addMainStyles?.();

        console.log(`${logPrefix} Initializing... (verifying Jellyseerr status)`);

        // Verify Jellyseerr is reachable and active via the server-side status endpoint
        try {
            // The page-load bootstrap carries the cached probe result when there
            // is one (same body as the endpoint); handed out once.
            const statusUrl = ApiClient.getUrl('/JellyfinEnhanced/jellyseerr/status');
            const statusRes = JE.takePrefetched?.('SeerrStatus')
                || await ApiClient.ajax({ type: 'GET', url: statusUrl, dataType: 'json' });
            if (!statusRes || !statusRes.active) {
                console.debug(`${logPrefix} Jellyseerr status check returned inactive, skipping reporter init`);
                return;
            }
        } catch (e) {
            console.warn(`${logPrefix} Failed to verify Jellyseerr status, skipping reporter init:`, e);
            return;
        }

        const handleViewShow = async () => {
            try {
                // Small delay to ensure DOM is ready
                setTimeout(async () => {
                    await issueReporter.tryAddButton();
                }, 100);
            } catch (error) {
                console.warn(`${logPrefix} Error in viewShow handler:`, error);
            }
        };

        // Listen for Jellyfin's page navigation events
        document.addEventListener('viewshow', handleViewShow);

        // Also try on initial load
        setTimeout(handleViewShow, 500);

        console.log(`${logPrefix} ✓ Initialized issue reporter with viewshow listener`);
    };

    // Expose the module on the global JE object
    JE.jellyseerrIssueReporter = issueReporter;

})(window.JellyfinEnhanced);
