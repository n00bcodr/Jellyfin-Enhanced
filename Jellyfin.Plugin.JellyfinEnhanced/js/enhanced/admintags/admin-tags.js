/**
 * @file The Media Tags tab of the administrator configuration page
 * (Configuration/configPage.html, `#media-tags`): a hub-like view of every
 * server-wide Media Tags setting, built from section modules
 * (js/enhanced/admintags/sections/*.js). The configuration page mounts it
 * the first time the tab opens (mountTab); it lives outside the page's
 * whole-form <form>, so that form's Save never reads or writes its fields.
 *
 * A section module calls `JE.adminTags.registerSection(def)`:
 *   { id, tab, order, title, hint?, fields?, group?, render?(ctx, body), refresh?(ctx, body) }
 * `tab` is one of TABS (the tab's own tabs, `&tab=` in the address
 * `&jeSection=media-tags&tab=…`); on the Groups tab a section with `group` becomes a
 * group row whose panel opens below it. `fields` is a declarative list, one
 * object per line, `{ id, key, type, label, … }`: `id` is the control's DOM id
 * (the id the setting had on the main configuration page, kept so search,
 * What's New and the generators keep tracking it), `key` the
 * PluginConfiguration field it reads and writes. Types: switch, select,
 * number, text, textarea, pills, ordered (a checkbox in a reorderable list
 * whose position writes `orderKey`), enable (a group row's switch) and custom
 * (rendered by the section's own `render`; declared for tracking only).
 * Optional: desc, options, min/max/fallback/unit, read(raw, config) and
 * write(value, config) to convert, onChange(value, config) returning more
 * fields to write, when(config) (disabled unless true), visible(config)
 * (hidden unless true), place: 'section' (the section draws it with
 * A.fieldHtml; the page still binds it), break (start a new box), wide
 * (a text field for a long value, such as a URL, keeps its full width) and mask
 * (a text field for a key: shown as dots until hovered or focused, like the
 * main page's API keys, without type="password" so browsers do not offer to save it).
 * A section whose own editors write fields that are not declared above
 * names them in `writes: ['Field', …]` (one line).
 *
 * These declarations are the only fields the page writes: pageFields()
 * collects them, and the server's patch (Helpers/MediaTagsPageFields.cs)
 * accepts the same list, read from the same declarations, and nothing else.
 *
 * Every change writes the field into the page's working copy and saves it
 * on its own after a short pause, through POST JellyfinEnhanced/admin/configuration:
 * the server writes only the changed fields on top of the configuration it
 * holds at that moment, so other administrators' changes to other fields
 * are kept. Each field carries the value the page read before it was
 * edited; when another administrator changed that same field meanwhile the
 * server refuses it and the page asks: Keep mine or Take theirs. The preview
 * column is the settings panel hub's preview (ui-panel-tag-preview.js) fed a
 * new user's document seeded from these defaults, as the server seeds one.
 *
 * The configuration page's own Save runs inside holdSaves(): pending field
 * saves go first, and new ones wait until that whole-document write is done,
 * so it never puts an older Media Tags value back.
 *
 * Not part of the user bundle: the configuration page loads this file and
 * the section modules itself. It relies on the JE client bundle the dashboard already
 * runs (JE.t, core/tag-layout.js and the hub's preview).
 */
(function(JE) {
    'use strict';

    const PLUGIN_ID = 'f69e946a-4b3c-4e9a-8f0a-8d7c1b2c4d9b';
    /** The configuration page's name and the Media Tags tab's id on it (`&tab=`). */
    const MAIN_PAGE_NAME = 'Jellyfin Enhanced';
    const TAB_ID = 'media-tags';
    /** The page the settings had before they became a tab: its address now redirects here. */
    const LEGACY_PAGE_NAME = 'JellyfinEnhancedMediaTags';
    const SAVE_DELAY_MS = 400;
    const UNDO_MS = 10000;
    const TAB_STORE_KEY = 'JE_mediaTagsAdminTab';
    const PREVIEW_STYLE_ID = 'je-tag-admin-preview-styles';

    /** The section modules the page loads, in order (paths under js/enhanced/admintags/). */
    const SECTION_FILES = [
        'tag-styles-editor.js',
        'custom-rules-editor.js',
        'sections/overview.js',
        'sections/layout.js',
        'sections/quality.js',
        'sections/genre.js',
        'sections/language.js',
        'sections/rating.js',
        'sections/agerating.js',
        'sections/status.js',
        'sections/people.js',
        'sections/awards.js',
        'sections/logos.js',
        'sections/custom.js',
        'sections/rules.js',
        'sections/colours.js',
        'sections/quality-images.js',
        'sections/badges.js',
        'sections/server.js',
        'sections/portable.js',
    ];

    /** The tabs, in order. */
    /**
     * Who each card's settings reach: 'new' = the defaults a brand-new user
     * starts with, 'all' = every user now (shared, server-wide).
     */
    const SECTION_SCOPES = {
        'layout-look': 'new', 'layout-groups': 'new', 'layout-shapes': 'new', rules: 'new', 'badges-families': 'new',
        colours: 'all', 'quality-images': 'all', 'badges-windows': 'all', 'badges-tmdb': 'all', 'badges-leaving': 'all',
        'item-looks': 'all', 'server-cache': 'all', 'server-native': 'all', 'server-presets': 'all',
    };

    /** The icon in each card's header (the configuration page's cards carry one). */
    const SECTION_ICONS = {
        'layout-look': 'view_quilt', 'layout-groups': 'reorder', 'layout-shapes': 'crop_portrait', 'layout-display': 'tune',
        'rules': 'rule', 'rules-locks': 'lock', 'item-looks': 'movie', 'colours': 'palette', 'quality-images': 'image',
        'badges-families': 'new_releases', 'badges-windows': 'schedule', 'badges-tmdb': 'img:selfhst/svg/tmdb.svg', 'badges-leaving': 'event_busy',
        'server-cache': 'storage', 'server-native': 'devices', 'server-portable': 'import_export', 'server-presets': 'bookmarks',
    };

    const TABS = [
        { id: 'overview', icon: 'dashboard', nameKey: 'Overview', descKey: 'What new users get today and the state of the tag cache. Users can still change their own look in their Media Tags settings.', lead: 'card' },
        { id: 'layout', icon: 'view_quilt', nameKey: 'Layout defaults', shortKey: 'Layout', descKey: 'The layout, label density, group order, positions and limits new users start with.', lead: 'card' },
        { id: 'groups', icon: 'label', nameKey: 'Groups', descKey: 'Turn each tag group on or off for new users, and open a group for its server settings.', lead: 'card' },
        { id: 'rules', icon: 'rule', nameKey: 'Rules', descKey: 'Give some cards a different look by library, type, genre or age rating.', lead: 'card' },
        { id: 'colours', icon: 'palette', nameKey: 'Colours and text', descKey: 'The colours and words of the tags, on the web and in native posters, and which tags to hide.', lead: 'card' },
        { id: 'badges', icon: 'new_releases', nameKey: 'Status badges', shortKey: 'Badges', descKey: 'Which status badges new users start with, and how long a title counts as new.', lead: 'card' },
        { id: 'server', icon: 'dns', nameKey: 'Server', descKey: 'The tag data the server keeps, and tags drawn into poster images for other apps.', lead: 'card' },
    ];

    /** The user guide section behind each tab (docs/enhanced/tags.md headings). */
    const DOCS_URL = 'https://n00bcodr.github.io/Jellyfin-Enhanced/latest/enhanced/tags/';
    const DOCS_ANCHORS = { overview: 'set-up-your-tags', layout: 'layouts', groups: 'tag-groups-order-position-limits', rules: 'rules-and-locked-items', colours: 'tag-styles-and-css', badges: 'badges-and-priority', server: 'server-side-tag-cache' };

    /**
     * The tag settings a new user's document copies from the configuration
     * (Controllers/JellyfinEnhancedController.cs LoadUserSettingsDocument and
     * the ApplyDefaults helpers it calls), PascalCase on the server.
     */
    const SEEDED_KEYS = [
        'QualityTagsEnabled', 'ShowResolutionTag', 'ShowSourceTag', 'ShowEditionTag', 'EditionTagOrder', 'ShowRuntimeTag', 'RuntimeTagOrder', 'ShowAspectRatioTag', 'AspectRatioTagOrder', 'ShowFrameRateTag', 'FrameRateTagOrder', 'ShowVersionsTag', 'VersionsTagOrder', 'ShowBitrateTag', 'BitrateTagOrder', 'ShowLowQualitySourceTag',
        'ShowDynamicRangeTag', 'ShowSpecialFormatTag', 'ShowVideoCodecTag', 'ShowAudioInfoTag', 'ResolutionTagOrder', 'SourceTagOrder',
        'DynamicRangeTagOrder', 'SpecialFormatTagOrder', 'VideoCodecTagOrder', 'AudioInfoTagOrder', 'GenreTagsEnabled', 'LanguageTagsEnabled',
        'RatingTagsEnabled', 'AgeRatingTagsEnabled', 'StatusTagsEnabled', 'PeopleTagsEnabled', 'TagsHideOnHover', 'QualityTagsPosition',
        'QualityAudioDisplayMode', 'QualityVideoCodecDisplayMode', 'QualityHdrDisplayMode', 'QualityMinimumResolution', 'QualityHideSdr',
        'SeriesQualityAggregation', 'GenreTagsPosition', 'LanguageTagsPosition', 'RatingTagsPosition',
        'RatingTagsShowCommunity',
        'RatingTagsShowCritic', 'RatingTagsSources', 'RatingTagsMinScore', 'RatingTagsColorByScore', 'AgeRatingTagsPosition', 'StatusTagsPosition',
        'StatusTagsJustAdded', 'StatusTagsNewRelease', 'StatusTagsTrending', 'StatusTagsSchedule', 'StatusTagsMilestones', 'StatusTagsSeriesStatus', 'StatusTagsScenes',
        'StatusTagsLeaving', 'StatusTagsDirectPlay',
        'AwardsTagsEnabled', 'AwardsTagsPosition', 'LogoTagsEnabled', 'LogoTagsPosition', 'CustomTagsEnabled', 'CustomTagsPosition',
        'TagLayout', 'TagLabelDensity', 'TagScale', 'TagGap', 'TagEdgeSpacing', 'TagLayouts', 'TagGroupOrder', 'TagGroupCaps',
        'LanguageTagsShowAudio', 'LanguageTagsShowSubtitles', 'LanguageTagsStyle', 'LanguageTagsCountBadge',
    ];

    /** @type {Array<Object>} registered sections, sorted by tab order then `order` */
    const sections = [];

    const esc = (value) => JE.escapeHtml(String(value ?? ''));
    /** @param {string} key @param {Object} [params] @returns {string} Translated and escaped. */
    /**
     * The page's text: English as written, with {name} filled in from params and {n|one|many} picking a word by a
     * count (the configuration page is not translated).
     * @param {string} text
     * @param {Object} [params]
     * @returns {string}
     */
    const fmt = (text, params) => {
        let out = String(text);
        if (params) {
            out = out.replace(/\{(\w+)\|([^|{}]*)\|([^|{}]*)\}/g, (m, name, one, many) => (Number(params[name]) === 1 ? one : many));
            for (const [name, value] of Object.entries(params)) out = out.split('{' + name + '}').join(String(value));
        }
        return out;
    };
    /** The names the page shows for layouts, groups, positions, presets and the like, in English. */
    const WORDS = {
        // Why a group has no control, by the key the shared settings matrix (core/tag-renderer-base.js) names it with.
        reason: {
            tag_scope_people_na: 'People Tags appear on cast cards on detail pages, not on media cards, so they have no position, limit or Where to show.',
            tag_limit_single: 'Always one tag: this group shows a single badge.',
            tag_item_editor_scope_note: 'Where each group shows (movies, series, seasons, episodes and the home rows) is chosen for all titles in Media Tags settings.',
        },
        type: {
            movie: 'Movie',
            series: 'Series',
            season: 'Season',
            episode: 'Episode',
            boxset: 'Collection',
            video: 'Video'
        },
        layout: {
            corners: 'Corners',
            bands: 'Bands',
            caption: 'Caption',
            summary: 'Summary',
            minimal: 'Minimal'
        },
        preset: {
            default: 'Default',
            glass: 'Glass',
            outline: 'Outline',
            dark: 'Dark',
            light: 'Light',
            mono: 'Mono',
            poster: 'Poster'
        },
        group: {
            status: 'Status',
            quality: 'Quality',
            rating: 'Rating',
            age_rating: 'Age Rating',
            logos: 'Logos',
            language: 'Language',
            genre: 'Genre',
            custom: 'Custom',
            awards: 'Awards'
        },
        slot: {
            off: 'Hidden',
            corners_tl: 'Top left',
            corners_tc: 'Top centre',
            corners_bc: 'Bottom centre',
            corners_ml: 'Left centre',
            corners_mr: 'Right centre',
            corners_c: 'Centre',
            corners_tr: 'Top right',
            corners_bl: 'Bottom left',
            corners_br: 'Bottom right',
            bands_top: 'Top band',
            bands_bottom: 'Bottom row',
            caption_poster: 'On poster',
            caption_caption: 'Caption',
            summary_pill: 'In pill',
            summary_hover: 'On hover',
            minimal_top: 'Top',
            minimal_dots: 'Dots',
            minimal_corner: 'Corner',
            minimal_hover: 'On hover'
        },
        field: {
            library: 'Library',
            type: 'Type',
            genre: 'Genre',
            agerating: 'Age rating'
        },
        density: {
            full: 'Full',
            compact: 'Compact'
        },
        layoutName: {
            corners: 'Corners: place each group anywhere on the poster',
            bands: 'Bands: a strip along the top and bottom, the middle stays clear',
            caption: 'Caption: tags in a line below the poster',
            summary: 'Summary: one short fact pill, every tag on hover',
            minimal: 'Minimal: status, quality dots and score, the rest on hover'
        },
        shape: {
            landscape: 'Episode thumbnails',
            list: 'List rows'
        },
        shapeRecommended: {
            landscape: 'Recommended: bands, compact (status and age on top, quality and rating below)',
            list: 'Recommended: corners, compact (quality, status and rating, up to 2 each)'
        },
        styleTarget: {
            web: 'Web',
            native: 'Native posters',
            both: 'Both'
        },
        colourTarget: {
            web: 'Web only',
            native: 'Native posters only',
            both: 'Web + native posters'
        }
    };
    const tx = (text, params) => esc(fmt(text, params));

    /** The configuration page's marker for a setting each user holds a personal copy of (its icon, its tooltip). */
    const perUserMark = () => `<i class="material-icons je-ta-peruser" role="img" aria-label="${tx('Per-user setting')}" title="${tx('Each user has a personal copy. Existing users keep theirs until you overwrite it.')}">group</i>`;

    /**
     * Put the usage report's icon on every setting the report sends: beside the switch, as on the page's other
     * tabs, else after the label. A setting its section draws itself
     * (no label of its own, such as the positions) is marked on its card's title.
     * @param {Set<string>} props - The reported PluginConfiguration properties (GET usage/fields).
     * @param {string} badge - The icon's markup (jeAdmin.js).
     */
    function markAnalytics(props, badge) {
        const root = document.querySelector('.je-tag-admin');
        if (!root) return;
        const mark = (label) => { if (label && !label.querySelector('.jea-analytics')) label.insertAdjacentHTML('beforeend', badge); };
        // Just before the control on screen; a switch row lays its checkbox, first in the markup, out on the right.
        const beside = (row, control, where) => { if (row && control && !row.querySelector(':scope > .jea-analytics')) control.insertAdjacentHTML(where, badge); };
        for (const s of sections) {
            const card = root.querySelector(`[data-section="${s.id}"]`);
            if (!card) continue;
            const own = (s.fields || []).filter((f) => f.key && props.has(f.key));
            for (const f of own) {
                const control = card.querySelector(`[data-je-setting-id="${f.id}"]`);
                if (f.type === 'enable') beside(card.querySelector('.je-ta-grow-head'), card.querySelector('.je-ta-grow-check'), 'beforebegin');
                else if (control && f.type === 'switch') beside(control.closest('.je-ta-switch'), control, 'afterend');
                else if (control && f.type !== 'custom') mark((control.closest('[data-field-row], li') || card).querySelector('[data-je-label]'));
            }
            // "Where to show" switches that write a field of their own.
            card.querySelectorAll('.je-ta-scopes [data-je-field]').forEach((el) => {
                if (props.has(el.getAttribute('data-je-field') || '')) beside(el.closest('.je-ta-switch'), el, 'afterend');
            });
            // A group's row already has one beside its switch.
            if (card.querySelector('.je-ta-grow-head > .jea-analytics')) continue;
            if (own.some((f) => f.type === 'custom') || (s.writes || []).some((key) => props.has(key))) mark(card.querySelector('.je-ta-card-title, .je-ta-grow-name'));
        }
    }

    /**
     * Register (or replace) a section.
     * @param {Object} def - See the file header.
     */
    function registerSection(def) {
        if (!def || !def.id || !TABS.some((t) => t.id === def.tab)) throw new Error(`JE admin tags: bad section ${def && def.id}`);
        const at = sections.findIndex((s) => s.id === def.id);
        if (at >= 0) sections.splice(at, 1);
        sections.push(def);
        const tabIndex = (s) => TABS.findIndex((t) => t.id === s.tab);
        sections.sort((a, b) => (tabIndex(a) - tabIndex(b)) || ((a.order || 0) - (b.order || 0)));
    }

    /**
     * The PluginConfiguration fields the page writes: every declared field's
     * key (and an ordered field's orderKey) and each section's `writes`.
     * @returns {Set<string>}
     */
    function pageFields() {
        const out = new Set();
        for (const s of sections) {
            for (const f of s.fields || []) {
                out.add(f.key);
                if (f.orderKey) out.add(f.orderKey);
            }
            for (const key of s.writes || []) out.add(key);
        }
        return out;
    }

    /**
     * A new user's settings document as the server would seed it from this
     * configuration (camelCase, as JE.currentSettings holds it).
     * @param {Object} config - The plugin configuration (PascalCase).
     * @returns {Object}
     */
    function seedUser(config) {
        const out = {};
        for (const key of SEEDED_KEYS) {
            if (config[key] !== undefined) out[key.charAt(0).toLowerCase() + key.slice(1)] = config[key];
        }
        // The server seeds a new user's sources with RatingSourceSettings.Defaults: the administrator's list,
        // else Community then Critic as switched on (never the web's legacy Critic-first order).
        if (!Array.isArray(out.ratingTagsSources)) {
            out.ratingTagsSources = ['community', 'critic'].filter((id) => (id === 'community' ? config.RatingTagsShowCommunity : config.RatingTagsShowCritic) !== false);
        }
        out.tagLayoutSettingsVersion = 1;
        out.tagStylePreset = null;
        out.useNativePosterTags = null;
        return out;
    }

    /**
     * The Media Tags tab's link, optionally at one of its sections and a group.
     * @param {string} [tab] - One of TABS (`&tab=`).
     * @param {string} [group]
     * @returns {string}
     */
    function pageUrl(tab, group) {
        const base = `${window.location.origin}${window.location.pathname}`;
        return `${base}#/configurationpage?name=${encodeURIComponent(MAIN_PAGE_NAME)}&jeSection=${TAB_ID}${tab ? `&tab=${encodeURIComponent(tab)}` : ''}${group ? `&group=${encodeURIComponent(group)}` : ''}`;
    }

    /**
     * The main configuration page link, optionally opened at a section
     * (configPage.html reads `jeSection`).
     * @param {string} [section]
     * @param {string} [tab] - a main page tab to open (`services`).
     * @returns {string}
     */
    function mainPageUrl(section, tab) {
        const base = `${window.location.origin}${window.location.pathname}`;
        return `${base}#/configurationpage?name=${encodeURIComponent(MAIN_PAGE_NAME)}${section ? `&jeSection=${encodeURIComponent(section)}` : ''}${tab ? `&tab=${encodeURIComponent(tab)}` : ''}`;
    }

    /** The address whose section was last opened: returning to the tab later keeps the section the administrator chose since. */
    let honouredAddress = null;

    /**
     * The section the URL asks for, once per address (requestedTarget).
     * @returns {{tab: string|null, group: string|null}}
     */
    function freshTarget() {
        const target = requestedTarget();
        if (!target.tab || window.location.hash === honouredAddress) return { tab: null, group: null };
        honouredAddress = window.location.hash;
        return target;
    }

    /**
     * The tab and group the URL asks for: `&jeSection=media-tags&tab=…&group=…`
     * on the configuration page (or `&tab=…&group=…` on the old page's address).
     * @returns {{tab: string|null, group: string|null}} tab: one of TABS.
     */
    function requestedTarget() {
        try {
            const params = new URLSearchParams(window.location.hash.split('?')[1] || '');
            if (params.get('name') === LEGACY_PAGE_NAME) return { tab: params.get('tab'), group: params.get('group') };
            if (params.get('jeSection') === TAB_ID) return { tab: params.get('tab'), group: params.get('group') };
        } catch { /* no target */ }
        return { tab: null, group: null };
    }

    // ── Field markup ───────────────────────────────────────────────────

    /**
     * The value a field shows for a configuration.
     * @param {Object} f - Field declaration.
     * @param {Object} config
     * @returns {*}
     */
    function fieldValue(f, config) {
        if (f.secret) return '';
        const raw = config[f.key];
        if (f.read) return f.read(raw, config);
        if (f.type === 'switch' || f.type === 'enable' || f.type === 'ordered') return raw === true;
        if (f.type === 'number') {
            const n = Number(raw);
            return Number.isFinite(n) && raw !== null && raw !== '' ? n : f.fallback;
        }
        if (raw === null || raw === undefined) return f.fallback ?? '';
        return f.type === 'pills' || f.type === 'select' ? String(raw) : raw;
    }

    /**
     * The value a field's control holds, as the configuration stores it.
     * @param {Object} f
     * @param {HTMLElement} el - The control (or, for pills, its group).
     * @param {Object} config - The configuration (for fields whose value depends on another).
     * @returns {*}
     */
    function controlValue(f, el, config) {
        let value;
        if (f.type === 'switch' || f.type === 'enable' || f.type === 'ordered') value = /** @type {HTMLInputElement} */ (el).checked;
        else if (f.type === 'pills') value = /** @type {HTMLInputElement|null} */ (el.querySelector('input:checked'))?.value ?? f.fallback;
        else if (f.type === 'number') {
            const n = Math.round(Number(/** @type {HTMLInputElement} */ (el).value));
            value = Number.isFinite(n) ? n : f.fallback;
            if (Number.isFinite(f.min)) value = Math.max(f.min, value);
            if (Number.isFinite(f.max)) value = Math.min(f.max, value);
        } else value = /** @type {HTMLInputElement} */ (el).value;
        if (f.type === 'text' || f.type === 'textarea') value = String(value).trim();
        return f.write ? f.write(value, config) : value;
    }

    /**
     * One field's markup.
     * @param {Object} f
     * @param {Object} config
     * @returns {string}
     */
    function fieldHtml(f, config) {
        const value = fieldValue(f, config);
        const descId = f.desc ? `${f.id}Desc` : '';
        const described = descId ? ` aria-describedby="${descId}"` : '';
        const data = `data-je-field="${esc(f.key)}" data-je-setting-id="${esc(f.id)}"`;
        // A per-user setting in a card that is not marked as a whole carries the marker itself: beside its switch, else after its label.
        const mark = f.scope === 'new' ? perUserMark() : '';
        const label = tx(f.label) + (mark && f.type !== 'switch' ? ` ${mark}` : '');
        const text = `<span class="je-ta-switch-text"><span class="je-ta-switch-name" data-je-label>${label}</span>${f.desc ? `<span class="je-ta-switch-desc" id="${descId}">${tx(f.desc, f.descParams)}</span>` : ''}</span>`;
        switch (f.type) {
            case 'switch':
                return `<label class="je-ta-switch${f.master ? ' je-ta-switch--master' : ''}" data-field-row="${esc(f.id)}"><input type="checkbox" id="${esc(f.id)}" ${data} ${value ? 'checked' : ''}${described}>${mark}${text}</label>`;
            case 'select':
                return `<div class="je-ta-field" data-field-row="${esc(f.id)}"><span class="je-ta-switch-text"><label class="je-ta-switch-name" for="${esc(f.id)}" data-je-label>${label}</label>${f.desc ? `<span class="je-ta-switch-desc" id="${descId}">${tx(f.desc, f.descParams)}</span>` : ''}</span>`
                    + `<span class="je-ta-field-control"><select id="${esc(f.id)}" ${data}${described}>${(f.options || []).map(([v, k]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${k.startsWith('=') ? esc(k.slice(1)) : tx(k)}</option>`).join('')}</select></span></div>`;
            case 'number':
            case 'text':
                return `<div class="je-ta-field" data-field-row="${esc(f.id)}"><span class="je-ta-switch-text"><label class="je-ta-switch-name" for="${esc(f.id)}" data-je-label>${label}</label>${f.desc ? `<span class="je-ta-switch-desc" id="${descId}">${tx(f.desc, f.descParams)}</span>` : ''}</span>`
                    + `<span class="je-ta-field-control${f.wide ? ' je-ta-field-control--wide' : ''}"><input type="${f.secret ? 'password' : f.type}" id="${esc(f.id)}" ${data} value="${esc(value)}"${f.secret ? ' autocomplete="new-password" spellcheck="false"' : ''}${f.mask ? ' class="je-ta-masked" autocomplete="off" spellcheck="false"' : ''}${f.type === 'number' ? ` min="${f.min}" max="${f.max}" inputmode="numeric"` : ''}${f.pattern ? ` pattern="${esc(f.pattern)}"` : ''}${f.placeholder ? ` placeholder="${tx(f.placeholder)}"` : ''}${described}>${f.unit ? `<span class="je-ta-unit">${tx(f.unit)}</span>` : ''}</span></div>`;
            case 'textarea':
                return `<div class="je-ta-field je-ta-field--block" data-field-row="${esc(f.id)}"><span class="je-ta-switch-text"><label class="je-ta-switch-name" for="${esc(f.id)}" data-je-label>${label}</label>${f.desc ? `<span class="je-ta-switch-desc" id="${descId}">${tx(f.desc, f.descParams)}</span>` : ''}</span>`
                    + `<span class="je-ta-field-control"><textarea id="${esc(f.id)}" ${data} rows="${f.rows || 4}" spellcheck="false"${f.pattern ? ` pattern="${esc(f.pattern)}"` : ''}${f.placeholder ? ` placeholder="${tx(f.placeholder)}"` : ''}${described}>${esc(value)}</textarea></span></div>`;
            case 'pills':
                return `<div class="je-ta-field" data-field-row="${esc(f.id)}"><span class="je-ta-switch-text"><span class="je-ta-switch-name" id="${esc(f.id)}Label" data-je-label>${label}</span>${f.desc ? `<span class="je-ta-switch-desc" id="${descId}">${tx(f.desc, f.descParams)}</span>` : ''}</span>`
                    + `<span class="je-ta-field-control"><span class="je-ta-pills" role="radiogroup" id="${esc(f.id)}" ${data} aria-labelledby="${esc(f.id)}Label"${described}>${(f.options || []).map(([v, k]) => `<label class="je-ta-pill"><input type="radio" name="${esc(f.id)}" value="${esc(v)}" ${String(v) === String(value) ? 'checked' : ''}><span>${k.startsWith('=') ? esc(k.slice(1)) : tx(k)}</span></label>`).join('')}</span></span></div>`;
            default:
                return '';
        }
    }

    /**
     * The ordered fields of a section as one reorderable list, sorted by
     * their order keys (ties: declaration order).
     * @param {Object[]} fields - Consecutive `ordered` fields.
     * @param {Object} config
     * @returns {string}
     */
    function orderedHtml(fields, config) {
        const ranked = fields.map((f, i) => ({ f, i, n: Number.isFinite(Number(config[f.orderKey])) ? Number(config[f.orderKey]) : f.defaultOrder }))
            .sort((a, b) => (a.n - b.n) || (a.f.defaultOrder - b.f.defaultOrder) || (a.i - b.i));
        // Phone: the order buttons show only in reorder mode (the button above the list).
        return `<button type="button" class="je-ta-button je-ta-reorder" data-order-reorder aria-pressed="false"><span class="material-icons" aria-hidden="true">swap_vert</span><span>${tx('Reorder categories')}</span></button>`
            + `<ol class="je-ta-order" data-ordered-list>${ranked.map(({ f }, i) => {
            const name = fmt(f.label);
            return `<li data-ordered="${esc(f.id)}"><span class="je-ta-rank" aria-hidden="true">${i + 1}</span>`
                + `<label><input type="checkbox" id="${esc(f.id)}" data-je-field="${esc(f.key)}" data-je-setting-id="${esc(f.id)}" ${config[f.key] === true ? 'checked' : ''}><span class="je-ta-order-name" data-je-label>${esc(name)}</span></label>`
                + `<button type="button" class="je-ta-icon-btn" data-move="-1" aria-label="${tx('Move {name} up', { name })}" ${i === 0 ? 'disabled' : ''}><span class="material-icons" aria-hidden="true">arrow_upward</span></button>`
                + `<button type="button" class="je-ta-icon-btn" data-move="1" aria-label="${tx('Move {name} down', { name })}" ${i === ranked.length - 1 ? 'disabled' : ''}><span class="material-icons" aria-hidden="true">arrow_downward</span></button></li>`;
        }).join('')}</ol>`;
    }

    /**
     * A section's declared fields: switches, other fields and ordered lists
     * in runs, in declaration order. Enable and custom fields are skipped.
     * @param {Object[]} fields
     * @param {Object} config
     * @returns {string}
     */
    function fieldsHtml(fields, config) {
        const out = [];
        let run = [];
        let kind = '';
        const flush = () => {
            if (!run.length) return;
            if (kind === 'ordered') out.push(orderedHtml(run, config));
            else out.push(`<div class="${kind === 'switch' ? 'je-ta-switches' : 'je-ta-fields'}">${run.map((f) => fieldHtml(f, config)).join('')}</div>`);
            run = [];
        };
        // Fields sharing a `more` key sit under one closed disclosure (its key names it), as the page's advanced groups do.
        let more = '';
        const close = () => { if (more) out.push('</div></details>'); more = ''; };
        for (const f of fields || []) {
            if (f.type === 'enable' || f.type === 'custom' || f.place === 'section') continue;
            const k = f.type === 'switch' ? 'switch' : f.type === 'ordered' ? 'ordered' : 'field';
            if ((f.more || '') !== more) {
                flush(); close(); kind = '';
                if (f.more) { more = f.more; out.push(`<details class="je-ta-more" data-more="${esc(more)}"><summary class="je-ta-more-toggle"><span class="material-icons" aria-hidden="true">expand_more</span>${tx(more)}</summary><div class="je-ta-more-body">`); }
            }
            if (k !== kind || f.break) flush();
            kind = k;
            run.push(f);
        }
        flush();
        close();
        return out.join('');
    }

    /**
     * Replace a list's markup, keeping keyboard focus on the same control of
     * the new markup: a redraw that is not the administrator's own action (a
     * poll, another view's save, a late answer) must not drop focus to the page.
     * @param {Element} list
     * @param {string} html
     * @param {(el: HTMLElement) => string|null} selectorOf - The focused control's
     *   selector within the list, or null when it is not kept.
     */
    function redrawList(list, html, selectorOf) {
        const active = /** @type {HTMLElement|null} */ (document.activeElement);
        const selector = active && active !== list && list.contains(active) ? selectorOf(active) : null;
        list.innerHTML = html;
        const again = /** @type {HTMLButtonElement|null} */ (selector ? list.querySelector(selector) : null);
        if (again && !again.disabled) again.focus({ preventScroll: true });
    }

    // ── Unsaved edits ──────────────────────────────────────────────────

    /**
     * The edits that are not on the server yet. They belong to the document,
     * not to one view: Jellyfin replaces the page element when the URL
     * changes, and an edit whose save failed must outlive that view until it
     * is retried. Every live view draws its save indicator from here.
     * They also belong to one administrator on one server: signing out,
     * signing in as someone else or switching servers drops them
     * (resetSession), and work started before that is ignored when it ends.
     */
    const store = {
        /** @type {Map<string, *>} field → the value to save */
        values: new Map(),
        /** @type {Map<string, *>} field → the value read before it was edited (what the server should still hold) */
        base: new Map(),
        /** @type {Map<string, *>} field → another administrator's value that refused this edit */
        conflicts: new Map(),
        /** @type {'saved'|'saving'|'error'|'conflict'} */
        state: 'saved',
        /** @type {string[]} the fields the last failed save carried */
        failed: [],
        /** @type {ReturnType<typeof setTimeout>|null} */
        timer: null,
        /** @type {Promise<boolean>|null} the save on its way */
        saving: null,
        /** @type {{get: () => Promise<Object>, patch: (changes: Object, expected: Object) => Promise<{values?: Object}>}|null} the newest view's host */
        host: null,
        /** @type {Set<(event: {type: string, values?: Object}) => void>} live views */
        views: new Set(),
        /** @type {string|null} the server and administrator the edits belong to */
        owner: null,
        /** Per-id intent, captured at the edit boundary and retained across responses. */
        itemEdits: new Map(),
        itemMode: null,
        itemFlight: null,
        /** bumped by resetSession: requests from before it are ignored when they answer */
        generation: 0,
        /** @type {Promise<void>|null} the configuration page's own Save on its way (holdSaves): field saves wait for it */
        hold: null,
    };

    /**
     * Who is signed in where: the server id and user id of the dashboard's
     * ApiClient, read as JE.session reads them.
     * @returns {string}
     */
    function identity() {
        try {
            if (typeof ApiClient === 'undefined' || !ApiClient) return '|';
            const server = (typeof ApiClient.serverId === 'function' ? ApiClient.serverId() : ApiClient.serverId) || ApiClient._serverInfo?.Id;
            const user = typeof ApiClient.getCurrentUserId === 'function' ? ApiClient.getCurrentUserId() : null;
            return `${server || ''}|${user || ''}`;
        } catch {
            return '|';
        }
    }

    /**
     * Another administrator, no one, or another server: drop the previous
     * session's edits, timer and live view. Saves still on their way are
     * ignored when they answer; nothing is sent with the new credentials.
     */
    function resetSession() {
        store.generation++;
        clearTimeout(store.timer);
        store.timer = null;
        store.saving = null;
        store.values.clear();
        store.base.clear();
        store.itemEdits.clear();
        store.itemMode = null;
        store.itemFlight = null;
        store.conflicts.clear();
        store.failed = [];
        store.host = null;
        store.owner = null;
        store.state = 'saved';
        store.hold = null;
        if (active) {
            const previous = active;
            active = null;
            previous.ctx.dispose();
            previous.root.replaceChildren();
            delete previous.root.dataset.tab;
        }
        notify({ type: 'state' });
    }

    /** The edits belong to whoever is signed in now; anything else is dropped first. */
    function checkSession() {
        const now = identity();
        if (store.owner !== null && store.owner !== now) resetSession();
        store.owner = now;
    }

    /**
     * The session a request starts in, to compare with when it answers.
     * @returns {{generation: number, owner: string|null}}
     */
    function sessionMark() {
        checkSession();
        return { generation: store.generation, owner: store.owner };
    }

    /**
     * Whether work started under `mark` still belongs to the signed-in
     * session. The ApiClient identity is reconciled first, so a server switch
     * or sign-in JE.session has not reported yet resets the session here and
     * the old answer is dropped.
     * @param {{generation: number, owner: string|null}} mark - From sessionMark.
     * @returns {boolean}
     */
    function sameSession(mark) {
        checkSession();
        return mark.generation === store.generation && mark.owner === store.owner;
    }

    /** @returns {boolean} Whether an administrator is signed in now (a user id on the ApiClient). */
    function signedIn() {
        return !identity().endsWith('|');
    }

    /**
     * Tell every live view about a change of state or a completed save.
     * @param {{type: 'state'|'saved', values?: Object, theirs?: boolean}} event - theirs: another
     *   administrator's values were taken (they may have changed more than these fields).
     */
    function notify(event) {
        for (const view of Array.from(store.views)) view(event);
        // The configuration page follows along (its quick actions, the sidebar's unsaved mark, the list of changes).
        try {
            document.dispatchEvent(new CustomEvent('je-media-tags-store', { detail: { type: event.type, values: event.values || null, previous: event.previous || null, state: store.state } }));
        } catch { /* no DOM events (tests without a document) */ }
    }

    /** @param {'saved'|'saving'|'error'|'conflict'} state */
    function setStoreState(state) {
        store.state = state;
        notify({ type: 'state' });
    }

    /** @returns {boolean} Whether some edit is not on the server yet (queued, on its way or failed). */
    function hasPending() {
        return store.values.size > 0 || !!store.saving || !!store.timer;
    }

    /** @returns {Set<string>} The fields a reload must not replace: queued, on their way, failed or refused. */
    function protectedFields() {
        return new Set(store.values.keys());
    }

    /** @param {*} value @returns {*} A deep copy (JSON values only). */
    const copy = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));
    /** @param {*} a @param {*} b @returns {boolean} Whether two JSON values are equal (null and missing alike). */
    const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

    /** Apply only the user's pending item operations to a fresh server list. @param {*} raw @returns {*} */
    function rebaseItemEdits(raw) {
        const looks = JE.core.tagLook.normalizeItemOverrides(raw);
        for (const [id, edit] of store.itemEdits) {
            if (edit.value) looks.set(id, JE.core.tagLook.normalizeItemOverrides([edit.value]).get(id));
            else looks.delete(id);
        }
        return JE.core.tagLook.itemOverridesToWire(looks);
    }

    /** Serialize the captured per-entry intent, without diffing a later server snapshot. @param {Map} edits @returns {Object} */
    function itemEditsMutation(edits) {
        return {
            Set: Array.from(edits.values()).filter(e => e.value).map(e => e.value),
            Remove: Array.from(edits).filter(([, e]) => !e.value).map(([id]) => id),
            Expected: Object.fromEntries(Array.from(edits, ([id, e]) => [id, e.expected])),
        };
    }

    /**
     * Read a definitive client rejection, including conflicts, if its body is available.
     * @param {*} err - The rejected request (a fetch Response from ApiClient.ajax).
     * @returns {Promise<Object<string, *>|null>}
     */
    async function rejectionOf(err) {
        if (!err || err.status < 400 || err.status >= 500) return null;
        try {
            const body = typeof err.json === 'function' ? await err.json() : err;
            return body && typeof body === 'object' ? body : null;
        } catch {
            return null;
        }
    }

    /**
     * Save every pending edit now: the server writes only these fields, on
     * top of the configuration it holds, and refuses (409) any whose value
     * another administrator changed since this page read it. A failed save
     * keeps its edits here (state 'error') for a retry from any view; a
     * refused one waits for Keep mine / Take theirs (state 'conflict') while
     * the other fields still save.
     * @returns {Promise<boolean>} Whether everything pending so far is saved.
     */
    function flushStore() {
        clearTimeout(store.timer);
        store.timer = null;
        checkSession();
        // The configuration page's whole-document Save is on its way: save after it, on top of what it wrote.
        if (store.hold) {
            const hold = store.hold;
            const generation = store.generation;
            return hold.then(() => (generation === store.generation ? flushStore() : false));
        }
        if (store.saving) return store.saving.then((ok) => (ok && store.values.size ? flushStore() : ok));
        // A canceled entry edit succeeds locally; other fields still share one atomic patch.
        if (store.itemMode === 'entries' && !store.conflicts.has('TagLookItemOverrides')) {
            for (const [id, edit] of store.itemEdits) {
                const delta = JE.core.tagLook.itemOverrideMutation(edit.expected ? [edit.expected] : null, edit.value ? [edit.value] : null);
                if (!edit.acknowledge && !delta.Set.length && !delta.Remove.length) store.itemEdits.delete(id);
            }
            if (!store.itemEdits.size) {
                const value = store.base.get('TagLookItemOverrides') ?? null;
                store.values.delete('TagLookItemOverrides');
                store.base.delete('TagLookItemOverrides');
                store.itemMode = null;
                notify({ type: 'saved', values: { TagLookItemOverrides: value } });
            }
        }
        const sent = new Map(Array.from(store.values).filter(([key]) => !store.conflicts.has(key)));
        if (!sent.size) {
            setStoreState(store.conflicts.size ? 'conflict' : 'saved');
            return Promise.resolve(!store.conflicts.size);
        }
        const host = store.host;
        const mark = { generation: store.generation, owner: store.owner };
        // The values are snapshotted here and stay in the store until the
        // server took them: a reload meanwhile keeps them, and an edit made
        // meanwhile is the next save's.
        const changes = Object.fromEntries(sent);
        const expected = {};
        const itemKey = 'TagLookItemOverrides';
        const itemEdits = sent.has(itemKey) && store.itemMode === 'entries' ? new Map(store.itemEdits) : null;
        for (const key of sent.keys()) if (store.base.has(key) && !sections.some(s => s.fields?.some(f => f.key === key && f.secret))) expected[key] = store.base.get(key);
        if (sent.has(itemKey)) {
            if (itemEdits) {
                changes[itemKey] = itemEditsMutation(itemEdits);
                delete expected[itemKey];
            }
            store.itemFlight = { value: sent.get(itemKey), edits: itemEdits };
        }
        // What each field held before this save, for the configuration page's undo.
        const previous = Object.fromEntries(Array.from(sent.keys()).filter((key) => store.base.has(key)).map((key) => [key, copy(store.base.get(key))]));
        setStoreState('saving');
        let refused = false;
        const saving = (async () => {
            try {
                const result = await host.patch(changes, expected);
                // Signed out (or someone else signed in, or another server) meanwhile: not this session's any more.
                if (!sameSession(mark)) return false;
                const stored = result && result.values && typeof result.values === 'object' ? result.values : changes;
                for (const [key, value] of sent) {
                    const saved = key in stored ? stored[key] : changes[key];
                    if (store.values.has(key) && store.values.get(key) !== value) {
                        // Edited again meanwhile: the next save expects what this one stored.
                        store.base.set(key, copy(saved));
                        if (key === itemKey && store.itemMode === 'entries') {
                            const savedEntries = new Map((saved || []).map(e => [e.ItemId, e]));
                            for (const [id, edit] of itemEdits || []) {
                                const pending = store.itemEdits.get(id);
                                if (pending === edit) store.itemEdits.delete(id);
                                // Advance only our own acknowledged operation; remote entries
                                // keep the Expected stamp captured when the user acted.
                                else if (pending) store.itemEdits.set(id, { ...pending, expected: copy(savedEntries.get(id)) });
                            }
                            store.values.set(key, rebaseItemEdits(saved));
                        }
                    } else {
                        store.values.delete(key);
                        store.base.delete(key);
                        if (key === itemKey) { store.itemEdits.clear(); store.itemMode = null; }
                    }
                }
                store.failed = [];
                notify({ type: 'saved', previous, values: Object.fromEntries(Array.from(sent.keys()).map((key) => [key, key in stored ? stored[key] : changes[key]])) });
                return true;
            } catch (err) {
                const rejection = await rejectionOf(err);
                const conflicts = err?.status === 409 ? rejection?.conflicts : null;
                const unwritten = (conflicts && Object.keys(conflicts).length > 0)
                    || (typeof rejection?.error === 'string' && rejection.error.includes(itemKey));
                if (!sameSession(mark)) return false;
                // Only a definitive rejection establishes that this request did not write.
                // Unknown outcomes retain the next intent and require acknowledgement,
                // even when a subsequent edit cancels its apparent delta.
                for (const [id, edit] of itemEdits || []) {
                    const pending = store.itemEdits.get(id);
                    if (!pending) continue;
                    if (!unwritten) store.itemEdits.set(id, { ...pending, acknowledge: true });
                    else if (pending !== edit) store.itemEdits.set(id, { ...pending, expected: edit.expected });
                }
                if (conflicts && Object.keys(conflicts).length) {
                    for (const [key, theirs] of Object.entries(conflicts)) store.conflicts.set(key, theirs);
                    refused = true;
                } else {
                    console.error('🪼 Jellyfin Enhanced: could not save the Media Tags settings', err);
                    store.failed = Array.from(sent.keys());
                }
                return false;
            } finally {
                if (mark.generation === store.generation) { store.saving = null; store.itemFlight = null; }
            }
        })();
        store.saving = saving;
        return saving.then((ok) => {
            if (!sameSession(mark)) return false;
            // Refused fields wait for a choice; the others in that request still save.
            if (refused) return flushStore();
            if (!ok) setStoreState('error');
            else if (store.values.size) return flushStore();
            else setStoreState(store.conflicts.size ? 'conflict' : 'saved');
            return ok && !store.conflicts.size;
        });
    }

    /**
     * Settle the fields another administrator changed: keep this page's
     * values (saved again over theirs) or take theirs.
     * @param {boolean} mine
     * @returns {Promise<boolean>} Whether everything pending is saved afterwards.
     */
    function resolveConflicts(mine) {
        const theirs = Object.fromEntries(store.conflicts);
        store.conflicts.clear();
        for (const [key, value] of Object.entries(theirs)) {
            if (mine) {
                store.base.set(key, copy(value));
                if (key === 'TagLookItemOverrides' && store.itemMode === 'entries') {
                    const entries = new Map((value || []).map(e => [e.ItemId, e]));
                    for (const [id, edit] of store.itemEdits) store.itemEdits.set(id, { ...edit, expected: copy(entries.get(id)) });
                    store.values.set(key, rebaseItemEdits(value));
                }
            }
            else {
                store.values.delete(key);
                store.base.delete(key);
                if (key === 'TagLookItemOverrides') { store.itemEdits.clear(); store.itemMode = null; }
            }
        }
        if (!mine) notify({ type: 'saved', values: theirs, theirs: true });
        return flushStore();
    }

    /**
     * Run the configuration page's own Save (a whole-document write built from
     * a fresh read) so it cannot put an older Media Tags value back: edits not
     * saved yet are saved first (the fresh read then has them), and field saves
     * started meanwhile wait until it is done (their Expected values still hold,
     * because it wrote back what the server had).
     * @template T
     * @param {() => Promise<T>} fn - The Save.
     * @returns {Promise<T>}
     */
    async function holdSaves(fn) {
        checkSession();
        if (store.hold) return fn();
        if (hasPending()) {
            // A refused or failed edit is not on the server, so the Save cannot overwrite it either.
            try { await flushStore(); } catch { /* the edit stays pending */ }
        }
        let release = () => {};
        const hold = new Promise((resolve) => { release = resolve; });
        store.hold = hold;
        try {
            return await fn();
        } finally {
            if (store.hold === hold) store.hold = null;
            release();
        }
    }

    /** Queue a save after a short pause (a burst of changes saves once). */
    function scheduleStore() {
        clearTimeout(store.timer);
        setStoreState('saving');
        store.timer = setTimeout(() => {
            store.timer = null;
            flushStore();
        }, SAVE_DELAY_MS);
    }

    /**
     * A field's name for the save indicator: its control's label, else the
     * field name spelled out.
     * @param {string} key - PluginConfiguration field.
     * @returns {string}
     */
    function fieldName(key) {
        for (const s of sections) {
            for (const f of s.fields || []) {
                if (f.key === key || f.orderKey === key) return fmt(f.label);
            }
        }
        return key.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    }

    /**
     * A field's value as its control shows it: the option's text, On/Off for
     * a switch, else the value itself.
     * @param {string} key - PluginConfiguration field.
     * @param {*} value
     * @returns {string}
     */
    function valueLabel(key, value) {
        const control = /** @type {HTMLElement|null} */ (Array.from(document.querySelectorAll('.je-tag-admin [data-je-field]')).find((el) => el.getAttribute('data-je-field') === key) || null);
        if (typeof value === 'boolean' || (control instanceof HTMLInputElement && control.type === 'checkbox')) return fmt(value ? 'On' : 'Off');
        if (control instanceof HTMLSelectElement) {
            const option = Array.from(control.options).find((o) => o.value === String(value ?? ''));
            if (option) return option.textContent || String(value);
        }
        // Pills: the chosen option's own label.
        const radio = control ? Array.from(control.querySelectorAll('input[type="radio"]')).find((r) => /** @type {HTMLInputElement} */ (r).value === String(value ?? '')) : null;
        if (radio) return radio.closest('label')?.textContent?.trim() || String(value);
        return value === null || value === undefined || value === '' ? fmt('Server default') : String(typeof value === 'object' ? JSON.stringify(value) : value);
    }

    // ── The page ───────────────────────────────────────────────────────

    /**
     * Build the page into its root and wire it.
     * @param {HTMLElement} root - The .je-tag-admin element.
     * @param {Object} config - The plugin configuration (the page's working copy).
     * @param {{api?: Object, confirm?: Function, now?: () => number, target?: {tab: string|null, group: string|null}}} [options] - target: the
     *   section to open (default: the one the URL asks for, else the last one shown). Host
     *   hooks (tests): api = { get(): Promise<config>, patch(changes, expected): Promise<{values}> }
     *   (patch rejects with {status: 409, json()} → {conflicts} when refused),
     *   confirm(text, title): Promise<boolean>.
     * @returns {Object} The page context.
     */
    function createPage(root, config, options = {}) {
        const host = options.api || {
            get: () => ApiClient.getPluginConfiguration(PLUGIN_ID),
            patch: (changes, expected) => ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl('/JellyfinEnhanced/admin/configuration'),
                data: JSON.stringify({ Changes: changes, Expected: expected }),
                contentType: 'application/json',
                dataType: 'json',
            }),
        };
        config = { ...config };
        for (const section of sections) for (const field of section.fields || []) if (field.secret) delete config[field.key];
        checkSession();
        store.host = host;
        const contextMark = sessionMark();
        // Edits a failed save left behind (another view's) show here too.
        for (const [key, value] of store.values) config[key] = value;
        let disposed = false;
        // Jellyfin keeps the root when it keeps the view: every listener on it
        // goes with this page's lifetime, so a rebuilt page never doubles them.
        const lifetime = new AbortController();
        const { signal } = lifetime;
        let preview = null;
        let snackTimer = null;
        /** @type {Object<string, boolean>} open state of each group row */
        const openGroups = new Map();

        root.classList.add('je-tag-admin');
        const groupSections = sections.filter((s) => s.tab === 'groups' && s.group);
        // A narrow page shows every tab as an icon over a short label (the accessible name stays the full one).
        const tabButtons = TABS.map((tab, i) => `<button type="button" role="tab" class="je-ta-tab" id="jeTaTab-${tab.id}" data-tab="${tab.id}" aria-controls="jeTaPanel-${tab.id}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}"${tab.shortKey ? ` aria-label="${tx(tab.nameKey)}"` : ''}><span class="material-icons" aria-hidden="true">${tab.icon}</span><span class="je-ta-tab-long">${tx(tab.nameKey)}</span>${tab.shortKey ? `<span class="je-ta-tab-short" aria-hidden="true">${tx(tab.shortKey)}</span>` : ''}</button>`).join('');
        const panels = TABS.map((tab, i) => {
            const own = sections.filter((s) => s.tab === tab.id && !s.group);
            // Groups: one card holding the group rows (the page's sub-panels inside a card).
            const rows = tab.id === 'groups' ? `<section class="je-ta-card je-ta-grows-card" aria-labelledby="jeTaSec-groups-all"><h3 class="je-ta-card-title" id="jeTaSec-groups-all"><span class="material-icons je-ta-card-icon" aria-hidden="true">label</span>${tx('Tag groups')}</h3><p class="je-ta-hint">${tx(tab.descKey)} <a class="je-ta-docs" href="${DOCS_URL}#${DOCS_ANCHORS[tab.id]}" target="_blank" rel="noopener" aria-label="${tx('Learn more about {name} in the documentation (opens in a new tab)', { name: fmt(tab.nameKey) })}">${tx('Learn more')}</a></p><div class="je-ta-grows">${groupSections.map((s) => groupRowHtml(s)).join('')}</div></section>` : '';
            // A section that opens with its cards starts at the first card, as the page's sections do; its heading stays for screen readers.
            return `<div class="je-ta-panel" role="tabpanel" id="jeTaPanel-${tab.id}" data-tab="${tab.id}"${tab.lead ? ` data-lead="${tab.lead}"` : ''} aria-labelledby="jeTaPanelTitle-${tab.id}" ${i === 0 ? '' : 'hidden'}>`
                + `<div class="je-ta-panel-head"><h2 tabindex="-1" id="jeTaPanelTitle-${tab.id}">${tx(tab.nameKey)}</h2></div><p class="je-ta-hint">${tx(tab.descKey)} <a class="je-ta-docs" href="${DOCS_URL}#${DOCS_ANCHORS[tab.id]}" target="_blank" rel="noopener" aria-label="${tx('Learn more about {name} in the documentation (opens in a new tab)', { name: fmt(tab.nameKey) })}">${tx('Learn more')}</a></p>`
                + own.map((s) => sectionHtml(s)).join('') + rows + '</div>';
        }).join('');
        root.innerHTML = `
            <div class="je-ta-intro je-tab-intro"><span class="material-icons" aria-hidden="true">info</span><p>${tx('Changes save automatically. These are the defaults new users start with and the settings everyone shares; existing users keep theirs, and anyone can change their own look in their Media Tags settings.')}</p></div>
            <div class="je-ta-sections"><div class="je-ta-tabs" role="tablist" aria-label="${tx('Media Tags')}">${tabButtons}</div></div>
            <span class="je-ta-saved" id="jeTaSaved" data-state="saved" role="status" aria-live="polite" tabindex="-1"><span class="je-ta-saved-long">${tx('All changes saved')}</span><span class="je-ta-saved-short" aria-hidden="true">${tx('Saved')}</span></span>
            <div class="je-ta-unsaved" data-je-unsaved hidden><span class="material-icons" aria-hidden="true">sync_problem</span><span data-je-unsaved-text></span><button type="button" class="je-ta-button" data-je-review>${tx('Review')}</button></div>
            <div class="je-ta-body">
                <aside class="je-ta-preview" id="jeTaPreview" aria-label="${tx('Preview: a new user\'s cards')}">
                    <button type="button" class="je-ta-preview-toggle" aria-expanded="false" aria-controls="jeTaPreviewBody" data-je-info>${tx('Preview: a new user\'s cards')}<span class="material-icons" aria-hidden="true">expand_more</span></button>
                    <div class="je-ta-preview-body" id="jeTaPreviewBody"><div class="je-ta-preview-mount"></div><details class="je-ta-preview-why" data-je-info><summary>${tx('How looks are chosen')}</summary><p class="je-ta-preview-note">${tx('Locked looks come first, then server-wide item looks, then the first matching rule, then episode and list-row looks, then the default.')}</p></details><p class="je-ta-native" id="jeTaNative"></p></div>
                </aside>
                <div class="je-ta-panels">${panels}</div>
            </div>
            <div class="je-ta-live" role="status" aria-live="polite"></div>`;

        /** @param {Object} s @returns {string} A section card. */
        function sectionHtml(s) {
            // Who a card's settings reach: users hold a personal copy of 'new' cards; shared settings have no marker.
            const scope = SECTION_SCOPES[s.id];
            // A card whose settings reach different people (no scope of its own): each per-user setting is marked.
            if (!scope && s.tab !== 'groups') for (const f of s.fields || []) if (f.key && f.type !== 'custom' && !f.scope) f.scope = SEEDED_KEYS.includes(f.key) ? 'new' : 'all';
            const chip = scope === 'new' ? ` ${perUserMark()}` : '';
            // A note (an explanation with nothing to set): a closed disclosure after the cards, not a card of its own,
            // marked as help text (data-je-info) for the settings guards.
            if (s.note) {
                return `<details class="je-ta-more je-ta-note" data-section="${esc(s.id)}" data-je-info><summary class="je-ta-more-toggle" id="jeTaSec-${esc(s.id)}"><span class="material-icons" aria-hidden="true">expand_more</span>${tx(s.noteLabel || s.title)}</summary>`
                    + `<div class="je-ta-more-body">${s.hint ? `<p class="je-ta-hint">${tx(s.hint)}</p>` : ''}${fieldsHtml(s.fields, config)}<div class="je-ta-section-body"></div></div></details>`;
            }
            const iconName = SECTION_ICONS[s.id];
            // `img:<cdn path>` draws a service logo from the CDN instead of a Material icon.
            const icon = !iconName ? '' : iconName.startsWith('img:')
                ? `<span class="je-ta-card-icon je-ta-card-icon-img" aria-hidden="true"><img alt="" src="${esc(window.jeCdnUrl(iconName.slice(4)))}"></span>`
                : `<span class="material-icons je-ta-card-icon" aria-hidden="true">${iconName}</span>`;
            return `<section class="je-ta-card${s.note ? ' je-ta-card--note' : ''}" data-section="${esc(s.id)}" aria-labelledby="jeTaSec-${esc(s.id)}">`
                + `<h3 class="je-ta-card-title" id="jeTaSec-${esc(s.id)}">${icon}${tx(s.title)}${chip}</h3>${s.hint ? `<p class="je-ta-hint">${tx(s.hint)}</p>` : ''}`
                + fieldsHtml(s.fields, config) + '<div class="je-ta-section-body"></div></section>';
        }

        /** @param {Object} s @returns {string} A Groups tab row (head + closed panel). */
        function groupRowHtml(s) {
            // Fields the server keeps for everyone (not copied into a new user's settings) are marked so.
            for (const f of s.fields || []) if (f.key && f.type !== 'enable' && f.type !== 'custom' && !SEEDED_KEYS.includes(f.key)) f.scope = 'all';
            const enable = (s.fields || []).find((f) => f.type === 'enable');
            const on = enable ? config[enable.key] === true : true;
            const name = fmt(s.title);
            // Edit only opens something worth opening: a group with settings of its own. Otherwise the
            // row's description and its position-and-limit link sit in the row itself.
            const ownControls = hasOwnControls(s);
            const placement = JE.core?.tagLayout?.GROUPS?.includes(s.group.id)
                ? `<a class="je-ta-link je-ta-crosslink" href="#" data-je-goto="layout:placement-${esc(s.group.id)}"><span class="je-ta-link-text">${tx('{group} position and limit (Layout defaults)', { group: name })}</span><span class="material-icons" aria-hidden="true">arrow_forward</span></a>` : '';
            // Hidden tags live in the colour editor's tag list (#1043): every group with tags there points to it.
            const hide = JE.core?.tagHidden?.GROUPS?.includes(s.group.id)
                ? `<a class="je-ta-link je-ta-crosslink" href="#" data-je-goto="colours" data-je-colours-group="${esc(s.group.id)}"><span class="je-ta-link-text">${tx('Hidden {group} tags (Colours and text)', { group: name })}</span><span class="material-icons" aria-hidden="true">arrow_forward</span></a>` : '';
            if (!ownControls) {
                // As every row: name first, the sample, then the switch on the right.
                return `<div class="je-ta-grow" data-group="${esc(s.group.id)}" data-section="${esc(s.id)}" data-enabled="${on}" data-open="false" data-je-static>`
                    + '<div class="je-ta-grow-head">'
                    + `<div class="je-ta-grow-text"><span class="je-ta-grow-name" id="jeTaSec-${esc(s.id)}">${esc(name)}</span><span class="je-ta-grow-sum"></span>`
                    + `${scopesHtml(s.group.id)}${placement}${hide}</div>`
                    + '<span class="je-ta-grow-sample" aria-hidden="true"></span>'
                    + (enable ? `${perUserMark()}<label class="je-ta-grow-check"><input type="checkbox" id="${esc(enable.id)}" data-je-field="${esc(enable.key)}" data-je-setting-id="${esc(enable.id)}" ${on ? 'checked' : ''} aria-label="${tx(enable.label)}"></label>` : '')
                    + '</div></div>';
            }
            return `<div class="je-ta-grow" data-group="${esc(s.group.id)}" data-section="${esc(s.id)}" data-enabled="${on}" data-open="false">`
                + '<div class="je-ta-grow-head">'
                // Turning a group on or off sets new users' default; say so beside it.
                + `<div class="je-ta-grow-text"><span class="je-ta-grow-name" id="jeTaSec-${esc(s.id)}">${esc(name)}</span><span class="je-ta-grow-sum" id="jeTaSum-${esc(s.id)}"></span></div>`
                + '<span class="je-ta-grow-sample" aria-hidden="true"></span>'
                // Name first, controls on the right (the page's setting rows): the switch, with its own 44px target, only turns the group on or off.
                + (enable ? `${perUserMark()}<label class="je-ta-grow-check"><input type="checkbox" id="${esc(enable.id)}" data-je-field="${esc(enable.key)}" data-je-setting-id="${esc(enable.id)}" ${on ? 'checked' : ''} aria-labelledby="jeTaSec-${esc(s.id)}" aria-describedby="jeTaSum-${esc(s.id)}"></label>` : '')
                + `<button type="button" class="je-ta-expand" aria-expanded="false" aria-controls="jeTaGroup-${esc(s.group.id)}" aria-label="${tx('Edit {name} settings', { name })}"><span class="je-ta-expand-text">${tx('Edit')}</span><span class="material-icons" aria-hidden="true">expand_more</span></button>`
                + '</div>'
                + `<div class="je-ta-grow-body" id="jeTaGroup-${esc(s.group.id)}" role="region" aria-labelledby="jeTaSec-${esc(s.id)}" hidden>${s.hint ? `<p class="je-ta-hint">${tx(s.hint)}</p>` : ''}`
                // Where it goes and how many show live on Layout defaults: say so, and go there.
                + placement
                + hide
                + `${fieldsHtml(s.fields, config)}${scopesHtml(s.group.id)}<div class="je-ta-section-body"></div></div></div>`;
        }

        /**
         * Whether a group row has settings of its own: a declared control beyond its on/off switch, the
         * "Where to show" switches, or a body its section draws.
         * @param {Object} s
         * @returns {boolean}
         */
        function hasOwnControls(s) {
            const S = JE.core.tagScopes;
            return (s.fields || []).some((f) => f.type !== 'enable' && f.type !== 'custom')
                || typeof s.render === 'function'
                || (!!S && JE.core.tagSettingsMatrix?.offers('admin', s.group.id, 'scopes') === true && (s.group.id === 'rating' || S.SCOPED_GROUPS.includes(s.group.id)));
        }

        /**
         * "Where to show" for a group row: the same six switches on every card group (Rating writes its own
         * RatingTagsOn… fields, the others TagGroupScopes); People Tags say why they have none.
         * @param {string} group
         * @returns {string}
         */
        function scopesHtml(group) {
            const S = JE.core.tagScopes;
            if (!S) return '';
            const offered = JE.core.tagSettingsMatrix?.offers('admin', group, 'scopes') ?? true;
            if (offered !== true) return `<p class="je-ta-hint" data-je-scope-na="${esc(group)}">${tx(WORDS.reason[offered] || offered)}</p>`;
            if (group !== 'rating' && !S.SCOPED_GROUPS.includes(group)) return '';
            const labels = { movies: 'Movies', series: 'Series', seasons: 'Seasons',
                episodes: 'Episodes', continueWatching: 'Continue Watching row', nextUp: 'Next Up row' };
            return `<fieldset class="je-ta-scopes" data-je-scope-block="${esc(group)}"><legend class="je-ta-sub">${tx('Where to show')}</legend>`
                + `<p class="je-ta-hint">${tx('New users start with these choices, and users who have not changed theirs follow them.')}</p>`
                + S.SCOPE_IDS.map((scope) => `<label class="je-ta-switch"><input type="checkbox" id="${group === 'rating' ? `ratingTagsOn${scope.charAt(0).toUpperCase()}${scope.slice(1)}` : `jeTaScope-${esc(group)}-${scope}`}"${group === 'rating' ? ` data-je-setting-id="ratingTagsOn${scope.charAt(0).toUpperCase()}${scope.slice(1)}" data-je-field="RatingTagsOn${scope.charAt(0).toUpperCase()}${scope.slice(1)}"` : ''} data-je-scope-admin="${esc(group)}" data-je-scope="${scope}" ${S.scopeDefault(group, scope, config) ? 'checked' : ''}><span class="je-ta-switch-text"><span class="je-ta-switch-name">${tx(labels[scope])}</span></span></label>`).join('')
                + `<p class="je-ta-hint">${tx('Item types apply everywhere, native posters included. The Continue Watching and Next Up rows apply on the web. Collections and other videos always show the group.')}</p></fieldset>`;
        }

        const tabs = /** @type {HTMLElement[]} */ (Array.from(root.querySelectorAll('[role="tab"]')));
        const live = /** @type {HTMLElement} */ (root.querySelector('.je-ta-live'));
        const savedChip = /** @type {HTMLElement} */ (root.querySelector('#jeTaSaved'));

        // ── Saving (the edits live in the document-wide store) ──
        let savedHtml = savedChip.innerHTML;
        /**
         * Draw the save indicator from the store: saved, saving, or not saved with
         * the fields and Retry. Its buttons are replaced when it changes state (the
         * one pressed is gone at once): keyboard focus inside it stays there, on
         * the same button if it is drawn again, else the first one, else the
         * indicator itself.
         */
        // A refused or conflicting save stays in view under the sticky tabs once the banner has scrolled away.
        const unsaved = /** @type {HTMLElement} */ (root.querySelector('[data-je-unsaved]'));
        let chipInView = true;
        const drawUnsaved = () => {
            const open = (store.state === 'conflict' || store.state === 'error') && !chipInView;
            unsaved.hidden = !open;
            // The sticky preview moves down while the row is shown, so neither covers the other.
            root.classList.toggle('je-ta-unsaved-on', open);
            if (open) /** @type {HTMLElement} */ (unsaved.querySelector('[data-je-unsaved-text]')).textContent = fmt('Unsaved changes: {count}', { count: Math.max(1, store.conflicts.size || store.failed.length || store.values.size) });
        };
        if (typeof IntersectionObserver === 'function') {
            const watch = new IntersectionObserver(([entry]) => { chipInView = !!entry?.isIntersecting; drawUnsaved(); });
            watch.observe(savedChip);
            signal.addEventListener('abort', () => watch.disconnect());
        }
        unsaved.querySelector('[data-je-review]')?.addEventListener('click', () => {
            savedChip.scrollIntoView?.({ block: 'center' });
            /** @type {HTMLElement} */ (savedChip.querySelector('button') || savedChip).focus({ preventScroll: true });
        }, { signal });
        const drawSaveState = () => {
            const state = store.state;
            queueMicrotask(drawUnsaved);
            savedChip.dataset.state = state;
            const names = (keys) => Array.from(new Set(keys.map(fieldName))).join(', ');
            let html;
            if (state === 'conflict') {
                const keys = Array.from(store.conflicts.keys());
                // One field: say what each side holds, so Keep mine / Take theirs is an informed choice.
                const one = keys.length === 1 && store.values.has(keys[0]);
                const theirs = one ? valueLabel(keys[0], store.conflicts.get(keys[0])) : '';
                const mine = one ? valueLabel(keys[0], store.values.get(keys[0])) : '';
                // Several: each field with both values, so the bulk choice is still an informed one.
                const pairs = () => keys.map((k) => (store.values.has(k)
                    ? fmt('{field} (yours: {mine}, saved elsewhere: {theirs})', { field: fieldName(k), theirs: valueLabel(k, store.conflicts.get(k)), mine: valueLabel(k, store.values.get(k)) })
                    : fieldName(k))).join('; ');
                html = `<span>${one
                    ? tx('{field} was changed elsewhere to {theirs} (yours: {mine})', { field: fieldName(keys[0]), theirs, mine })
                    : esc(fmt('Changed elsewhere: {fields}', { fields: pairs() }))}</span>`
                    // One field: each button names the value it keeps.
                    + `<button type="button" data-je-keep>${one ? tx('Keep {value}', { value: mine }) : tx('Keep mine')}</button>`
                    + `<button type="button" data-je-theirs>${one ? tx('Use {value}', { value: theirs }) : tx('Take theirs')}</button>`;
            } else if (state === 'error') {
                const fields = names(store.failed.length ? store.failed : Array.from(store.values.keys()));
                html = `<span>${fields ? tx('Not saved: {fields}', { fields }) : tx('Not saved')}</span><button type="button" data-je-retry>${tx('Retry')}</button>`;
            } else html = `<span class="je-ta-saved-long">${tx(state === 'saving' ? 'Saving…' : 'All changes saved')}</span><span class="je-ta-saved-short" aria-hidden="true">${tx(state === 'saving' ? 'Saving…' : 'Saved')}</span>`;
            if (html === savedHtml) return;
            savedHtml = html;
            const active = /** @type {HTMLElement|null} */ (document.activeElement);
            const inside = !!active && savedChip.contains(active);
            const key = inside ? ['data-je-retry', 'data-je-keep', 'data-je-theirs'].find((a) => active.hasAttribute(a)) : null;
            savedChip.innerHTML = html;
            // The bar floats over the bottom of the window: a field being edited there is scrolled clear of it (focus stays).
            if (state === 'conflict' || state === 'error') requestAnimationFrame(() => {
                const focused = /** @type {HTMLElement|null} */ (document.activeElement);
                if (!focused || !root.contains(focused) || savedChip.contains(focused)) return;
                const row = /** @type {HTMLElement} */ (focused.closest('[data-field-row], .je-ta-field, .je-ta-switch') || focused);
                const bar = savedChip.getBoundingClientRect();
                if (!bar.height) return; // not laid out (the bar is hidden, or there is no layout)
                const over = row.getBoundingClientRect().bottom - (bar.top - 16);
                if (over > 0) document.scrollingElement?.scrollBy?.({ top: over, behavior: 'smooth' });
            });
            if (!inside) return;
            const again = /** @type {HTMLElement|null} */ ((key && savedChip.querySelector(`[${key}]`)) || savedChip.querySelector('button'));
            (again || savedChip).focus({ preventScroll: true });
        };
        savedChip.addEventListener('click', (e) => {
            const target = /** @type {HTMLElement} */ (e.target);
            if (target.closest('[data-je-retry]')) flush();
            else if (target.closest('[data-je-keep]')) resolveConflicts(true);
            else if (target.closest('[data-je-theirs]')) resolveConflicts(false);
        }, { signal });
        /** @returns {Promise<boolean>} Whether everything pending is saved. */
        const flush = () => !disposed && sameSession(contextMark) ? flushStore() : Promise.resolve(false);
        const schedule = scheduleStore;
        /**
         * The store changed state, or a save went through: redraw the
         * indicator; after a save, take the stored values into this view.
         * The preview's styles are fetched again after a Tag Styles save, or
         * when another administrator's values were taken.
         * @param {{type: string, values?: Object, theirs?: boolean}} event
         */
        const onStore = (event) => {
            if (disposed) return;
            let moved = false;
            if (event.type === 'saved' && event.values) {
                for (const [key, value] of Object.entries(event.values)) {
                    const shown = store.values.has(key) && key === 'TagLookItemOverrides' ? store.values.get(key) : value;
                    if ((store.values.has(key) && key !== 'TagLookItemOverrides') || sameValue(config[key], shown)) continue;
                    // The server stored something else (it normalised the value, or theirs was taken).
                    config[key] = copy(shown);
                    moved = true;
                }
            }
            if (moved) {
                for (const s of sections) s.load?.(ctx, bodyOf(s));
                refresh();
            }
            if (event.type === 'saved' && (event.theirs || (event.values && Object.keys(event.values).some((key) => key.startsWith('TagStyle'))))) loadPreviewStyles();
            drawSaveState();
        };
        store.views.add(onStore);

        /** The fields this page may write (the server accepts no others). */
        const owned = pageFields();
        /**
         * Write configuration fields, save them and redraw what depends on them.
         * @param {Object<string, *>} values - Field → value.
         * @param {{redraw?: boolean, itemEdit?: boolean, base?: Object<string, *>}} [opts] - itemEdit captures
         *   per-entry intent; otherwise this is a replacement. base: what the server held for these fields
         *   (an import preview's from), compared and sent as Expected instead of this page's copy, so a
         *   listed change is written even when the page's copy is older and already equals it.
         */
        function setMany(values, opts = {}) {
            // A late callback of a page that is gone must not save anything.
            if (disposed) return;
            let edited = false;
            for (const [key, value] of Object.entries(values)) {
                if (!owned.has(key)) {
                    // The server refuses it anyway: a section writing an undeclared field is a bug.
                    console.error(`🪼 Jellyfin Enhanced: the Media Tags tab does not declare ${key}; not saved`);
                    continue;
                }
                // Editors hand back whole documents (the layout writes its order, caps and
                // profiles together): a field that did not change is not an edit, so it
                // neither saves nor can conflict with another administrator's change.
                const known = opts.base && Object.prototype.hasOwnProperty.call(opts.base, key) ? opts.base[key] : config[key];
                if (!store.values.has(key) && sameValue(known, value)) continue;
                // What the server should still hold when this edit is saved.
                if (!store.values.has(key) && !store.base.has(key)) store.base.set(key, copy(known));
                if (key === 'TagLookItemOverrides') {
                    // Until the whole list is acknowledged, entry edits fold into that
                    // replacement, including while its request is pending or failed.
                    const replacing = store.itemMode === 'replace';
                    if (opts.itemEdit && !replacing) {
                        const delta = JE.core.tagLook.itemOverrideMutation(config[key], value);
                        const sets = new Map(delta.Set.map(e => [e.ItemId, e]));
                        for (const id of Object.keys(delta.Expected)) {
                            const previous = store.itemEdits.get(id);
                            const inFlight = previous && store.itemFlight?.edits?.get(id) === previous;
                            store.itemEdits.set(id, { value: copy(sets.get(id)), expected: previous && !inFlight ? previous.expected : copy(delta.Expected[id]), acknowledge: !!previous?.acknowledge });
                        }
                        store.itemMode = 'entries';
                    } else {
                        store.itemEdits.clear();
                        store.itemMode = 'replace';
                    }
                }
                config[key] = value;
                store.values.set(key, value);
                edited = true;
            }
            if (edited) schedule();
            refresh(opts.redraw === false ? { controls: false } : {});
        }

        // ── Field wiring ──
        const allFields = sections.flatMap((s) => (s.fields || []).map((f) => ({ f, s })));
        const fieldById = new Map(allFields.map(({ f, s }) => [f.id, { f, s }]));

        /** Push the configuration into every declared control (fields changed elsewhere). */
        function syncControls() {
            root.querySelectorAll('[data-je-scope-admin]').forEach((el) => {
                if (el !== document.activeElement) /** @type {HTMLInputElement} */ (el).checked = JE.core.tagScopes.scopeDefault(/** @type {HTMLElement} */ (el).dataset.jeScopeAdmin || '', /** @type {HTMLElement} */ (el).dataset.jeScope || '', config);
            });
            for (const { f } of allFields) {
                if (f.type === 'custom') continue;
                const el = /** @type {HTMLElement|null} */ (root.querySelector(`[data-je-setting-id="${f.id}"]`));
                if (!el || el === document.activeElement) continue;
                const value = fieldValue(f, config);
                if (f.type === 'switch' || f.type === 'enable' || f.type === 'ordered') /** @type {HTMLInputElement} */ (el).checked = !!value;
                else if (f.type === 'pills') el.querySelectorAll('input').forEach((r) => { /** @type {HTMLInputElement} */ (r).checked = /** @type {HTMLInputElement} */ (r).value === String(value); });
                else /** @type {HTMLInputElement} */ (el).value = String(value ?? '');
            }
        }

        /** Disable fields whose `when` does not hold; hide those whose `visible` does not. */
        function syncAvailability() {
            for (const { f } of allFields) {
                if (f.visible) {
                    const row = /** @type {HTMLElement|null} */ (root.querySelector(`[data-field-row="${f.id}"]`));
                    if (row) row.hidden = !f.visible(config);
                }
                if (!f.when) continue;
                const el = root.querySelector(`[data-je-setting-id="${f.id}"]`);
                const row = /** @type {HTMLElement|null} */ (root.querySelector(`[data-field-row="${f.id}"]`));
                const on = !!f.when(config);
                if (f.hideWhenOff && row) row.hidden = !on;
                if (el) {
                    if (el.matches('input, select, textarea')) /** @type {HTMLInputElement} */ (el).disabled = !on;
                    else el.querySelectorAll('input').forEach((i) => { /** @type {HTMLInputElement} */ (i).disabled = !on; });
                }
            }
        }

        // "Where to show": Rating's switches are fields of their own; the other groups share TagGroupScopes,
        // which keeps only the switches turned off (on is the default).
        root.addEventListener('change', (e) => {
            const input = /** @type {HTMLInputElement} */ (e.target);
            const group = input?.dataset?.jeScopeAdmin;
            if (!group) return;
            const scope = input.dataset.jeScope || '';
            const pascal = (s) => s.charAt(0).toUpperCase() + s.slice(1);
            if (group === 'rating') { setMany({ [`RatingTagsOn${pascal(scope)}`]: input.checked }, { redraw: false }); return; }
            const scopes = copy(config.TagGroupScopes || {}) || {};
            const set = { ...(scopes[pascal(group)] || {}) };
            if (input.checked) delete set[pascal(scope)]; else set[pascal(scope)] = false;
            if (Object.keys(set).length) scopes[pascal(group)] = set; else delete scopes[pascal(group)];
            setMany({ TagGroupScopes: Object.keys(scopes).length ? scopes : null }, { redraw: false });
        });

        root.addEventListener('change', (e) => {
            const target = /** @type {HTMLElement} */ (e.target);
            const holder = /** @type {HTMLElement|null} */ (target.closest('[data-je-setting-id]'));
            const entry = holder && fieldById.get(holder.dataset.jeSettingId || '');
            if (!entry || entry.f.type === 'custom') return;
            const value = controlValue(entry.f, holder, config);
            const extra = entry.f.onChange ? entry.f.onChange(value, config) || {} : {};
            setMany({ [entry.f.key]: value, ...extra }, { redraw: false });
            if (entry.f.type === 'number' || entry.f.type === 'text') syncControls();
            if (entry.f.type === 'enable') {
                const row = /** @type {HTMLElement|null} */ (holder.closest('.je-ta-grow'));
                if (row) row.dataset.enabled = String(value);
            }
        }, { signal });

        // Ordered lists on a phone: reorder mode shows the ranks and order buttons.
        root.addEventListener('click', (e) => {
            const toggle = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest('[data-order-reorder]'));
            if (!toggle) return;
            const on = toggle.getAttribute('aria-pressed') !== 'true';
            toggle.setAttribute('aria-pressed', String(on));
            /** @type {HTMLElement} */ (toggle.lastElementChild).textContent = fmt(on ? 'Finish reordering' : 'Reorder categories');
            toggle.focus({ preventScroll: true });
        }, { signal });

        // Ordered lists: a move swaps two rows and writes every order key by position.
        root.addEventListener('click', (e) => {
            const button = /** @type {HTMLButtonElement|null} */ (/** @type {HTMLElement} */ (e.target).closest('[data-move]'));
            if (!button || button.disabled) return;
            const li = /** @type {HTMLElement} */ (button.closest('li[data-ordered]'));
            const list = /** @type {HTMLElement} */ (li.parentElement);
            const dir = Number(button.dataset.move);
            const sibling = dir < 0 ? li.previousElementSibling : li.nextElementSibling;
            if (!sibling) return;
            if (dir < 0) list.insertBefore(li, sibling); else list.insertBefore(sibling, li);
            const values = {};
            Array.from(list.children).forEach((row, i) => {
                const f = fieldById.get(/** @type {HTMLElement} */ (row).dataset.ordered || '')?.f;
                if (f) values[f.orderKey] = i + 1;
                const rank = row.querySelector('.je-ta-rank');
                if (rank) rank.textContent = String(i + 1);
                row.querySelector('[data-move="-1"]')?.toggleAttribute('disabled', i === 0);
                row.querySelector('[data-move="1"]')?.toggleAttribute('disabled', i === list.children.length - 1);
            });
            setMany(values, { redraw: false });
            const again = /** @type {HTMLButtonElement|null} */ (li.querySelector(`[data-move="${dir}"]`));
            (again && !again.disabled ? again : li.querySelector('[data-move]:not([disabled])') || li.querySelector('input'))?.focus();
            announce(fmt('{name} moved to position {n}', { name: li.querySelector('.je-ta-order-name')?.textContent || '', n: Array.from(list.children).indexOf(li) + 1 }));
        }, { signal });

        // ── Tabs ──
        const current = () => root.dataset.tab || 'overview';
        /**
         * Show a tab, optionally a group's panel on the Groups tab.
         * @param {string} id
         * @param {{group?: string|null, focus?: boolean, focusTab?: boolean}} [opts]
         * @returns {boolean}
         */
        /**
         * The save status sits beside the open section's heading; where the page lists the sections as chips (a phone),
         * at the end of that row instead, so it takes no line of its own. A refused save floats as a bar either way.
         */
        const phone = typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 900px)') : null;
        /**
         * Where keyboard focus lands in a section: its heading, or (a section that starts at its first card) that card's title.
         * @param {string} id
         * @returns {HTMLElement|null}
         */
        function focusTarget(id) {
            const panel = root.querySelector(`#jeTaPanel-${id}`);
            if (!panel) return null;
            const card = panel.dataset.lead === 'card' ? /** @type {HTMLElement|null} */ (panel.querySelector('.je-ta-card-title')) : null;
            if (card) { card.tabIndex = -1; return card; }
            return /** @type {HTMLElement|null} */ (panel.querySelector(`#jeTaPanelTitle-${id}`));
        }
        function placeSaved() {
            const host = phone?.matches ? root.querySelector('.je-ta-sections') : root.querySelector(`#jeTaPanel-${root.dataset.tab || 'overview'} > .je-ta-panel-head`);
            if (!host || savedChip.parentElement === host) return;
            const hadFocus = savedChip.contains(document.activeElement);
            host.append(savedChip);
            if (hadFocus) /** @type {HTMLElement} */ (savedChip.querySelector('button') || savedChip).focus({ preventScroll: true });
        }
        phone?.addEventListener?.('change', placeSaved, { signal });

        function openTab(id, opts = {}) {
            const tab = tabs.find((t) => t.dataset.tab === id);
            if (!tab) return false;
            for (const t of tabs) {
                const on = t === tab;
                t.setAttribute('aria-selected', String(on));
                t.tabIndex = on ? 0 : -1;
                const panel = /** @type {HTMLElement|null} */ (root.querySelector(`#jeTaPanel-${t.dataset.tab}`));
                if (panel) panel.hidden = !on;
            }
            root.dataset.tab = id;
            try { window.sessionStorage.setItem(TAB_STORE_KEY, id); } catch { /* storage unavailable */ }
            for (const s of sections) if (s.tab === id && s.show) s.show(ctx, bodyOf(s));
            if (opts.group) setGroupOpen(opts.group, true, { focus: opts.focus });
            placeSaved();
            if (!opts.group && opts.focus) focusTarget(id)?.focus();
            if (opts.focusTab) tab.focus();
            tab.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
            syncSpotlight();
            // The configuration page's sidebar marks the section shown.
            root.dispatchEvent(new CustomEvent('je-media-tags-section', { bubbles: true, detail: { section: id } }));
            return true;
        }
        const tablist = /** @type {HTMLElement} */ (root.querySelector('[role="tablist"]'));
        tablist.addEventListener('click', (e) => {
            const tab = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest('[role="tab"]'));
            if (tab) openTab(tab.dataset.tab || 'overview');
        }, { signal });
        // Roving focus with automatic activation (WAI tabs pattern).
        tablist.addEventListener('keydown', (e) => {
            const index = tabs.indexOf(/** @type {HTMLElement} */ (document.activeElement));
            if (index < 0) return;
            let next = -1;
            // In a right-to-left interface the tabs run from the right: ArrowLeft goes to the next one.
            const step = getComputedStyle(tablist).direction === 'rtl' || tablist.closest('[dir]')?.getAttribute('dir') === 'rtl' ? -1 : 1;
            if (e.key === 'ArrowRight') next = (index + step + tabs.length) % tabs.length;
            else if (e.key === 'ArrowLeft') next = (index - step + tabs.length) % tabs.length;
            else if (e.key === 'Home') next = 0;
            else if (e.key === 'End') next = tabs.length - 1;
            if (next < 0) return;
            e.preventDefault();
            openTab(tabs[next].dataset.tab || 'overview', { focusTab: true });
        }, { signal });
        // Any element with data-je-goto="tab[:group]" opens it.
        root.addEventListener('click', (e) => {
            const goto = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest('[data-je-goto]'));
            if (!goto) return;
            e.preventDefault();
            const [tab, group] = String(goto.dataset.jeGoto).split(':');
            openTab(tab, { group: group || null, focus: true });
        }, { signal });

        // ── Group rows ──
        /**
         * Open or close a group's panel.
         * @param {string} group
         * @param {boolean} open
         * @param {{focus?: boolean}} [opts]
         */
        function setGroupOpen(group, open, opts = {}) {
            const row = /** @type {HTMLElement|null} */ (root.querySelector(`.je-ta-grow[data-group="${group}"]`));
            if (!row) {
                // Not a group: a section marked data-je-anchor (e.g. layout:apply, layout:placement-quality).
                let anchor = /** @type {HTMLElement|null} */ (root.querySelector(`[data-je-anchor="${group}"]`));
                if (anchor && opts.focus) {
                    // A collapsed placement row opens first (it is drawn again when it does).
                    const opener = /** @type {HTMLElement|null} */ (anchor.querySelector('[data-act="open"][aria-expanded="false"]'));
                    if (opener) { opener.click(); anchor = /** @type {HTMLElement|null} */ (root.querySelector(`[data-je-anchor="${group}"]`)) || anchor; }
                    anchor.scrollIntoView?.({ block: 'start' });
                    /** @type {HTMLElement|null} */ (anchor.querySelector('[data-act="open"], button, input, select'))?.focus({ preventScroll: true });
                }
                return;
            }
            const body = /** @type {HTMLElement} */ (row.querySelector('.je-ta-grow-body'));
            const button = /** @type {HTMLElement} */ (row.querySelector('.je-ta-expand'));
            openGroups.set(group, open);
            row.dataset.open = String(open);
            body.hidden = !open;
            button.setAttribute('aria-expanded', String(open));
            const text = button.querySelector('.je-ta-expand-text');
            // "Edit" as on every other group row; the chevron and aria-expanded carry open / closed.
            if (text) text.textContent = fmt('Edit');
            const s = sections.find((x) => x.group?.id === group);
            if (open && s?.show) s.show(ctx, bodyOf(s));
            if (open && opts.focus) {
                row.scrollIntoView?.({ block: 'start' });
                (/** @type {HTMLElement|null} */ (body.querySelector('input, select, textarea, button')) || button).focus({ preventScroll: true });
            }
            syncSpotlight();
        }
        root.querySelector('.je-ta-grows')?.addEventListener('click', (e) => {
            const button = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest('.je-ta-expand'));
            const row = /** @type {HTMLElement|null} */ (button?.closest('.je-ta-grow') || null);
            if (row) setGroupOpen(row.dataset.group || '', button?.getAttribute('aria-expanded') !== 'true');
        }, { signal });

        /** @param {Object} s @returns {HTMLElement} The section's custom-content element. */
        function bodyOf(s) {
            return /** @type {HTMLElement} */ (root.querySelector(`[data-section="${s.id}"] .je-ta-section-body`));
        }

        /**
         * One sample chip. `flag` draws a country flag (text is the flag-icons code), `icon` a Material
         * Symbol (text is the icon name); anything else is plain text.
         */
        function sampleChip([kind, text]) {
            if (kind === 'flag') return `<img class="je-ta-chip je-ta-chip-flag" data-kind="lang" alt="" src="${esc(window.jeCdnUrl('flag-icons/flags/4x3/' + text + '.svg'))}">`;
            if (kind === 'icon') return `<span class="je-ta-chip" data-kind="genre"><i class="je-ts-genre-glyph" aria-hidden="true">${esc(text)}</i></span>`;
            return `<span class="je-ta-chip" data-kind="${esc(kind)}">${esc(text)}</span>`;
        }

        /** Rewrite each group row's summary and sample chips. */
        function syncGroupRows() {
            for (const s of groupSections) {
                const row = /** @type {HTMLElement|null} */ (root.querySelector(`.je-ta-grow[data-group="${s.group.id}"]`));
                if (!row) continue;
                const enable = (s.fields || []).find((f) => f.type === 'enable');
                row.dataset.enabled = String(enable ? config[enable.key] === true : true);
                const sum = row.querySelector('.je-ta-grow-sum');
                // A row says when its group hides tags for everyone (Hidden tags, set on the Colours tab).
                const hiddenList = config.TagHiddenValues?.[s.group.id.charAt(0).toUpperCase() + s.group.id.slice(1)] ?? config.TagHiddenValues?.[s.group.id];
                const hiddenCount = Array.isArray(hiddenList) ? hiddenList.length : 0;
                // Age tiles stand for every rating sharing their colour: count the ratings, as the editor says.
                const ages = s.group.id === 'ageRating' ? (JE.pluginConfig?.TagHiddenAgeRatings || []).length : 0;
                const hiddenText = !hiddenCount ? '' : ages ? fmt(' · {n} ratings hidden', { n: ages }) : fmt(' · {n} {n|tag|tags} hidden', { n: hiddenCount });
                if (sum) sum.textContent = (s.group.summary ? s.group.summary(ctx) : '') + hiddenText;
                const hideLink = row.querySelector('[data-je-colours-group] .je-ta-link-text');
                if (hideLink) hideLink.textContent = fmt(hiddenCount ? 'Hidden {group} tags (Colours and text)' : 'Hide individual {group} tags (Colours and text)', { group: fmt(s.title) });
                const sample = row.querySelector('.je-ta-grow-sample');
                if (sample) sample.innerHTML = (s.group.sample ? s.group.sample(ctx) : []).map(sampleChip).join('');
            }
        }

        // ── Preview ──
        const previewBox = /** @type {HTMLElement} */ (root.querySelector('#jeTaPreview'));
        const previewToggle = /** @type {HTMLElement} */ (root.querySelector('.je-ta-preview-toggle'));
        previewToggle.addEventListener('click', () => {
            const open = previewToggle.getAttribute('aria-expanded') !== 'true';
            previewToggle.setAttribute('aria-expanded', String(open));
            previewBox.classList.toggle('je-ta-preview-open', open);
        }, { signal });
        const mount = /** @type {HTMLElement} */ (root.querySelector('.je-ta-preview-mount'));
        const createPreview = JE.internals?.enhancedUi?.createTagPreview;
        if (typeof createPreview === 'function') {
            // The preview swaps JE.pluginConfig for this page's configuration while it draws; the quality tag images (#958) and the hidden age ratings
            // only come with the public one, so they ride along. The server gives each custom rule its id in the public one too:
            // here a rule goes by its place in the table, or the preview takes it for none and shows its sample label.
            preview = createPreview(mount, { source: () => ({ settings: seedUser(config), plugin: { ...config,
                CustomTagRules: (config.CustomTagRules || []).map((/** @type {Object} */ rule, /** @type {number} */ i) => ({ ...rule, Id: `preview:${i}` })),
                TagHiddenAgeRatings: JE.pluginConfig?.TagHiddenAgeRatings ?? [], QualityTagImages: JE.pluginConfig?.QualityTagImages ?? null } }) });
            // The preview's explanation and the native poster line join "How looks are chosen", so the samples and that one
            // disclosure fit beside the settings without a second scroll (the preview updates both in place).
            const why = /** @type {HTMLElement|null} */ (root.querySelector('.je-ta-preview-why'));
            const foot = mount.querySelector('.je-mtp-foot');
            if (why && foot) why.insertBefore(foot, why.querySelector('.je-ta-preview-note'));
            const nativeLine = root.querySelector('#jeTaNative');
            if (why && nativeLine) why.append(nativeLine);
        }
        // Tag Styles: the preview shows the saved server styles (what a new
        // user gets), scoped to it; the signed-in user's page-wide styles
        // leave it alone (tag-styles.js skips marked elements).
        const previewBody = /** @type {HTMLElement} */ (root.querySelector('#jeTaPreviewBody'));
        previewBody.setAttribute(JE.tagStyles?.SCOPE_ATTR || 'data-je-tag-styles-scope', '');
        let stylesSeq = 0;
        /**
         * Fetch the server's effective web Tag Styles (GET tag-styles without a
         * preset: the administrator's) and style the preview with them.
         * @returns {Promise<void>}
         */
        async function loadPreviewStyles() {
            const seq = ++stylesSeq;
            const mark = sessionMark();
            let styles;
            try {
                styles = await ApiClient.ajax({ type: 'GET', url: ApiClient.getUrl('/JellyfinEnhanced/tag-styles'), dataType: 'json' });
            } catch (err) {
                if (!disposed && sameSession(mark)) console.warn('🪼 Jellyfin Enhanced: could not load the Tag Styles for the preview', err);
                return;
            }
            // Another session's styles (a server switch resets the session and disposes this view first).
            if (!sameSession(mark) || disposed || seq !== stylesSeq) return;
            const css = typeof JE.tagStyles?.buildCss === 'function' ? JE.tagStyles.buildCss(styles || {}, '#jeTaPreviewBody') : '';
            if (css) JE.core.ui.injectCss(PREVIEW_STYLE_ID, css);
            else JE.core.ui.removeCss(PREVIEW_STYLE_ID);
        }
        /** Outline the group being edited in the preview. */
        function syncSpotlight() {
            if (!preview) return;
            const open = current() === 'groups' ? Array.from(openGroups.keys()).find((g) => openGroups.get(g)) : null;
            const spot = current() === 'badges' ? 'status' : (open && open !== 'people' ? open : null);
            preview.setSpotlight(spot);
        }
        /** The native poster line under the preview. */
        function syncNative() {
            const line = root.querySelector('#jeTaNative');
            if (!line) return;
            const on = config.NativePosterTagsEnabled === true;
            const colours = config.TagStylesEnabled === true && ['native', 'both'].includes(String(config.TagStyleTarget || 'both'));
            // The look new users' native posters get: Corners and Bands as set, the title and hover layouts as Corners
            // with full labels (Services/PosterTags/PosterTagSettings.cs).
            const names = WORDS.layout;
            const layout = String(config.TagLayout || 'corners').toLowerCase();
            const name = (l) => fmt(names[l] || names.corners || 'Corners');
            const look = ['corners', 'bands'].includes(layout)
                ? fmt('{layout} · {density}', { layout: name(layout), density: fmt(config.TagLabelDensity === 'compact' ? 'Compact' : 'Full') })
                : fmt('{corners} · {full} ({layout} is drawn as {corners})', { corners: name('corners'), full: fmt('Full'), layout: name(layout) });
            line.innerHTML = `<strong>${tx('Native posters:')}</strong> ${on ? tx(colours ? 'on, with your tag colours. Apps such as Android TV get these tags drawn into the poster, as {look}.' : 'on. Apps such as Android TV get these tags drawn into the poster, as {look}.', { look }) : tx('off. Apps such as Android TV show untagged posters.')}`;
        }

        // ── Feedback ──
        /** @param {string} message - Said by screen readers (polite). */
        function announce(message) {
            live.textContent = '';
            setTimeout(() => { if (!disposed) live.textContent = message; }, 30);
        }

        /**
         * Ask before a destructive action. A "yes" given after the administrator
         * signed out, another one signed in or the view was torn down is a "no":
         * the action would otherwise run with the next session's credentials.
         * @param {string} text
         * @param {string} title
         * @returns {Promise<boolean>}
         */
        async function confirmAction(text, title) {
            const mark = sessionMark();
            const ok = options.confirm ? await options.confirm(text, title) : await askOnPage(text, title);
            return !!ok && !disposed && sameSession(mark);
        }

        /** @type {WeakMap<Element, () => (HTMLElement|null)>} Where focus goes when each snackbar leaves. */
        const snackOrigins = new WeakMap();

        /**
         * Remove a snackbar (activated, replaced or expired). Keyboard focus in it
         * moves to its origin on the page, else to the tab shown now; focus the
         * user moved elsewhere stays where it is.
         * @param {Element|null} bar
         */
        function removeSnack(bar) {
            if (!bar) return;
            const focused = bar.contains(document.activeElement);
            bar.remove();
            if (!focused || disposed) return;
            // The control it came from, else the section's own focus point (the section tabs are hidden on a desktop).
            /** @type {HTMLElement|null} */ (snackOrigins.get(bar)?.() || (phone?.matches ? root.querySelector('[role="tab"][aria-selected="true"]') : focusTarget(root.dataset.tab || 'overview')))?.focus();
        }

        /**
         * A short message at the bottom of the page, with an Undo button when
         * `undo` is given.
         * @param {string} message
         * @param {(() => void)|null} [undo]
         * @param {() => (HTMLElement|null|undefined)} [origin] - The control focus
         *   goes back to when the bar leaves while it holds focus (else the
         *   control focused when it showed).
         */
        function snack(message, undo, origin) {
            removeSnack(root.querySelector('.je-ta-snack'));
            clearTimeout(snackTimer);
            const opener = document.activeElement;
            const bar = document.createElement('div');
            snackOrigins.set(bar, () => [origin?.(), opener].find((el) => el instanceof HTMLElement && el.isConnected
                && root.contains(el) && !el.closest('[hidden]') && !(/** @type {HTMLButtonElement} */ (el).disabled)) || null);
            bar.className = 'je-ta-snack';
            bar.setAttribute('role', 'status');
            const text = document.createElement('span');
            text.textContent = message;
            bar.appendChild(text);
            if (undo) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'je-ta-button';
                button.textContent = fmt('Undo');
                button.addEventListener('click', () => { removeSnack(bar); undo(); announce(fmt('Undone')); });
                bar.appendChild(button);
            }
            root.appendChild(bar);
            snackTimer = setTimeout(() => removeSnack(bar), undo ? UNDO_MS : 4000);
            announce(message);
        }

        // ── Refresh ──
        /**
         * Redraw everything that depends on the configuration.
         * @param {{controls?: boolean}} [opts] - controls: false keeps the controls as they are.
         */
        function refresh(opts = {}) {
            if (disposed) return;
            if (opts.controls !== false) syncControls();
            syncAvailability();
            syncGroupRows();
            for (const s of sections) if (s.refresh) s.refresh(ctx, bodyOf(s));
            syncNative();
            preview?.refresh();
        }

        /** Tear the page down: the preview and its timers. Pending edits stay in the store. */
        function dispose() {
            if (disposed) return;
            disposed = true;
            lifetime.abort();
            store.views.delete(onStore);
            clearTimeout(snackTimer);
            preview?.dispose();
            preview = null;
            JE.core.ui.removeCss(PREVIEW_STYLE_ID);
            for (const s of sections) s.dispose?.(ctx);
        }

        /**
         * Replace the working copy with a fresh configuration (page shown again).
         * Fields with unsaved edits keep the edited values. The preview's
         * styles are fetched again too: Tag Styles may have been saved
         * elsewhere (the main page, another administrator, the API).
         * @param {Object} fresh
         */
        function reload(fresh) {
            if (disposed) return;
            const keep = protectedFields();
            for (const key of Object.keys(fresh)) if (!keep.has(key)) config[key] = fresh[key];
            // The configuration API omits null values: a page field missing from a
            // full configuration is null on the server (another administrator cleared it).
            for (const key of owned) if (!(key in fresh) && !keep.has(key)) config[key] = null;
            for (const { f } of allFields) if (f.secret && !keep.has(f.key)) delete config[f.key];
            for (const s of sections) s.load?.(ctx, bodyOf(s));
            refresh();
            loadPreviewStyles();
        }

        const ctx = {
            perUserMark,
            root, config, t: fmt, tx, esc,
            /** @param {string} key @param {*} value */
            set: (key, value) => setMany({ [key]: value }, { itemEdit: true }),
            isCurrent: () => !disposed && sameSession(contextMark),
            setMany, flush, refresh, reload, openTab, setGroupOpen, confirm: confirmAction, snack, announce, dispose,
            pageUrl, mainPageUrl,
            /** @returns {string} The tab shown now. */
            currentTab: current,
            /** @returns {boolean} Whether some change is not saved yet. */
            pending: hasPending,
            /** @returns {boolean} Whether the page was torn down (late asynchronous answers are dropped). */
            get disposed() { return disposed; },
            /** Aborted when the page is torn down: pass it to listeners on elements that outlive the page. */
            signal,
            get preview() { return preview; },
            layout: JE.core?.tagLayout || null,
            fieldValue,
        };

        for (const s of sections) s.render?.(ctx, bodyOf(s));
        refresh({ controls: false });
        drawSaveState();
        loadPreviewStyles();
        let start = options.target || freshTarget();
        if (!start.tab || !TABS.some((t) => t.id === start.tab)) {
            let saved = null;
            try { saved = window.sessionStorage.getItem(TAB_STORE_KEY); } catch { /* storage unavailable */ }
            start = { tab: TABS.some((t) => t.id === saved) ? saved : 'overview', group: null };
        }
        openTab(start.tab || 'overview', { group: start.group });
        return ctx;
    }

    /**
     * Ask from inside the tab: with the configuration page's own dialog (JEAdmin.confirm), which its other
     * confirmations use too, and the dashboard's only when that page script is missing. Jellyfin's dialog adds a
     * history entry and goes back when it closes, and the router then builds the configuration page a second time:
     * a copy without the page's sidebar whose Media Tags tab never loads.
     * @param {string} text
     * @param {string} title
     * @returns {Promise<boolean>}
     */
    function askOnPage(text, title) {
        const admin = /** @type {{confirm?: (text: string, title: string) => Promise<boolean>}|undefined} */ (/** @type {any} */ (window).JEAdmin);
        if (admin && typeof admin.confirm === 'function') {
            try { return Promise.resolve(admin.confirm(text, title)).then((ok) => !!ok, () => false); } catch { /* fall through */ }
        }
        return askConfirm(text, title);
    }

    /**
     * Ask with the dashboard's dialog (the browser's when it is missing).
     * @param {string} text
     * @param {string} title
     * @returns {Promise<boolean>}
     */
    function askConfirm(text, title) {
        return new Promise((resolve) => {
            try {
                if (typeof Dashboard !== 'undefined' && typeof Dashboard.confirm === 'function') {
                    Dashboard.confirm(esc(text).replace(/\n/g, '<br>'), title, (ok) => resolve(!!ok));
                    return;
                }
            } catch { /* fall through */ }
            resolve(window.confirm(`${title}\n\n${text}`));
        });
    }

    /** @returns {boolean} Whether the URL shows the configuration page (which holds the Media Tags tab). */
    function onMediaTagsPage() {
        try {
            const name = new URLSearchParams(window.location.hash.split('?')[1] || '').get('name');
            return name === MAIN_PAGE_NAME || name === LEGACY_PAGE_NAME;
        } catch {
            return false;
        }
    }

    /**
     * The configuration page was hidden while an edit was not saved. Jellyfin
     * cannot cancel a view change, so save now and, when that fails and the
     * configuration page is not shown again, ask whether to go back to retry. The edits stay pending
     * in the store either way and the next Media Tags view shows them.
     * @returns {Promise<void>}
     */
    async function leaveWithPending() {
        const mark = sessionMark();
        if (!hasPending()) return;
        const ok = await flushStore();
        // Signed out meanwhile: the edits went with that session, nothing to go back to.
        if (ok || !sameSession(mark) || onMediaTagsPage()) return;
        const names = Array.from(new Set((store.failed.length ? store.failed : Array.from(store.values.keys())).map(fieldName))).join(', ');
        const back = await askConfirm(fmt('These Media Tags changes could not be saved: {fields}. Go back to the Media Tags page to retry? They stay waiting there either way.', { fields: names }), fmt('Media Tags changes not saved'));
        // The answer belongs to the session that was asked: after a sign-out or another sign-in it navigates no one.
        if (!back || !sameSession(mark) || onMediaTagsPage()) return;
        // Back to the Media Tags tab, at the section shown last.
        let section = null;
        try { section = window.sessionStorage.getItem(TAB_STORE_KEY); } catch { /* storage unavailable */ }
        window.location.href = pageUrl(TABS.some((t) => t.id === section) ? section : undefined);
    }

    /** The root whose sticky offset follows Jellyfin's toolbar (one listener for the document). */
    let toolbarRoot = null;
    /**
     * Sticky tabs and the collapsed preview sit under Jellyfin's fixed
     * toolbar and the configuration page's sticky header, not behind them:
     * the lower edge of the two becomes --je-ta-toolbar.
     * @param {HTMLElement} root
     */
    function followToolbar(root) {
        const measure = () => {
            if (!toolbarRoot?.isConnected) return;
            let bottom = 0;
            for (const bar of document.querySelectorAll('.skinHeader, .MuiAppBar-root')) {
                const style = getComputedStyle(bar);
                if (style.position !== 'fixed' && style.position !== 'sticky') continue;
                const box = bar.getBoundingClientRect();
                if (box.height > 0 && box.top <= 0) bottom = Math.max(bottom, Math.round(box.bottom));
            }
            // The configuration page's title, search and sidebar toggle stay pinned (desktop): where it sticks, plus its height.
            const header = /** @type {HTMLElement|null} */ (toolbarRoot.closest('[data-role="page"]')?.querySelector('.je-sticky-header') || null);
            if (header) {
                const style = getComputedStyle(header);
                if (style.position === 'sticky') bottom = Math.max(bottom, Math.round((parseFloat(style.top) || 0) + header.getBoundingClientRect().height));
            }
            // On a phone the page's section menu bar sticks under the toolbar: below it too.
            const nav = /** @type {HTMLElement|null} */ (toolbarRoot.closest('[data-role="page"]')?.querySelector('.jea-nav') || null);
            const navToggle = nav?.querySelector('.jea-nav-toggle');
            if (nav && navToggle && getComputedStyle(navToggle).display !== 'none' && getComputedStyle(nav).position === 'sticky') {
                bottom = Math.max(bottom, Math.round((parseFloat(getComputedStyle(nav).top) || 0) + navToggle.getBoundingClientRect().height));
            }
            toolbarRoot.style.setProperty('--je-ta-toolbar', `${bottom}px`);
            // The settings column (the page's content, beside its sidebar): the conflict bar is centred on it, not on the window.
            const main = /** @type {HTMLElement|null} */ (toolbarRoot.closest('.jea-main'));
            if (main) {
                const box = main.getBoundingClientRect();
                toolbarRoot.style.setProperty('--je-ta-main-x', `${Math.round(box.left + box.width / 2)}px`);
                toolbarRoot.style.setProperty('--je-ta-main-w', `${Math.round(box.width)}px`);
            }
        };
        if (!toolbarRoot) window.addEventListener('resize', () => measure(), { passive: true });
        toolbarRoot = root;
        measure();
        setTimeout(measure, 300);
    }

    /**
     * Theme: Jellyfin's themes swap a stylesheet, so tell light from dark by
     * the page background (as configPage.html does).
     * @param {HTMLElement} root
     */
    function detectTheme(root) {
        try {
            const m = getComputedStyle(document.documentElement).backgroundColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
            root.classList.toggle('je-ta-light', !!m && (+m[1] + +m[2] + +m[3]) > 450);
        } catch { /* keep dark */ }
    }

    /**
     * Load a script once (resolves when it ran).
     * @param {string} src
     * @returns {Promise<void>}
     */
    function loadScript(src) {
        return new Promise((resolve, reject) => {
            const el = document.createElement('script');
            el.src = src;
            el.onload = () => resolve();
            el.onerror = () => reject(new Error(`could not load ${src}`));
            document.head.appendChild(el);
        });
    }

    /** @type {Promise<void>|null} the section modules, loaded once per document */
    let modulesLoaded = null;
    /**
     * The one live page. Jellyfin keeps earlier views in the document, so
     * opening the page again creates another page element: only the shown
     * one is built (ids stay unique), the other is emptied and rebuilt if it
     * is shown again.
     * @type {{page: HTMLElement, root: HTMLElement, ctx: Object}|null}
     */
    let active = null;
    // A configuration reload may finish after viewbeforehide. It must not
    // resume a hidden preview (or retain sheets from a late first mount).
    const hiddenPages = new WeakSet();
    /** @type {Promise<Object|null>} activations run one after another */
    let queue = Promise.resolve(null);
    let unloadWired = false;

    /**
     * Make a page element the live one: build it (tearing down any other),
     * or reload its configuration when it already is; then open the tab the
     * URL asks for.
     * @param {HTMLElement} page
     * @returns {Promise<Object|null>} The page context.
     */
    function activate(page) {
        queue = queue.then(() => show(page)).catch((err) => {
            console.error('🪼 Jellyfin Enhanced: the Media Tags tab failed to load', err);
            const root = page.querySelector('.je-tag-admin');
            if (root) showLoadError(page, /** @type {HTMLElement} */ (root));
            return null;
        });
        return queue;
    }

    /**
     * One activation (activate runs them one after another). Every answer is
     * checked against the session it was asked in (sessionMark/sameSession,
     * reconciling the ApiClient identity after each await): another
     * session's settings are never shown. When someone is signed in now
     * (another server, another administrator), the page starts again for
     * them; signed out, it stays empty.
     * @param {HTMLElement} page
     * @returns {Promise<Object|null>} The page context.
     */
    async function show(page) {
        const root = /** @type {HTMLElement} */ (page.querySelector('.je-tag-admin'));
        detectTheme(root);
        followToolbar(root);
        // Another administrator (or server) since the last view: start from nothing.
        const mark = sessionMark();
        const again = () => (signedIn() ? show(page) : null);
        if (active && active.page === page && root.contains(active.ctx.root.firstElementChild)) {
            let fresh = null;
            try { fresh = await ApiClient.getPluginConfiguration(PLUGIN_ID); } catch (err) { if (sameSession(mark)) console.warn('🪼 Jellyfin Enhanced: could not reload the configuration', err); }
            // Signed out or another session while it loaded: the reset emptied the view.
            if (!sameSession(mark)) return again();
            if (!active) return null;
            if (fresh) active.ctx.reload(fresh);
            if (!hiddenPages.has(page)) active.ctx.preview?.resume();
            const target = freshTarget();
            if (target.tab) active.ctx.openTab(target.tab, { group: target.group });
            return active.ctx;
        }
        if (active) {
            const previous = active;
            active = null;
            await previous.ctx.flush();
            previous.ctx.dispose();
            previous.root.replaceChildren();
            delete previous.root.dataset.tab;
            if (!sameSession(mark)) return again();
        }
        Dashboard.showLoadingMsg?.();
        let config;
        let failure = null;
        try {
            config = await ApiClient.getPluginConfiguration(PLUGIN_ID);
        } catch (err) {
            failure = err;
        } finally {
            Dashboard.hideLoadingMsg?.();
        }
        // The previous session's settings (or failure), answered after it ended: not shown to anyone.
        if (!sameSession(mark)) return again();
        if (failure) {
            console.error('🪼 Jellyfin Enhanced: could not load the Media Tags settings', failure);
            showLoadError(page, root);
            return null;
        }
        const ctx = createPage(root, config);
        active = { page, root, ctx };
        if (hiddenPages.has(page)) ctx.preview?.suspend();
        return ctx;
    }

    /**
     * The settings could not be loaded: say so in the page, with Retry
     * (which activates the page again), instead of the loading line.
     * @param {HTMLElement} page
     * @param {HTMLElement} root
     */
    function showLoadError(page, root) {
        root.innerHTML = `<div class="je-ta-wait je-ta-load-error" role="alert"><p>${tx('The Media Tags settings could not be loaded from the server.')}</p>`
            + `<button type="button" class="je-ta-button" data-je-reload><span class="material-icons" aria-hidden="true">refresh</span>${tx('Retry')}</button></div>`;
        const retry = /** @type {HTMLButtonElement} */ (root.querySelector('[data-je-reload]'));
        retry.addEventListener('click', () => {
            retry.disabled = true;
            activate(page);
        }, { once: true });
    }

    /**
     * Mount the Media Tags tab: load the section modules once, build the tab
     * and keep it live across Jellyfin's view lifecycle of the configuration
     * page that holds it (pending saves flushed before the page hides or the
     * browser tab closes). Called again (the tab opened again, the page shown
     * again with the tab open), it reloads the configuration and opens the
     * section the URL asks for.
     * @param {HTMLElement} tab - The tab's element (`#media-tags`, holding `.je-tag-admin`).
     * @param {string} [version] - Cache-busting version for the module URLs.
     * @returns {Promise<Object|null>} The tab's context.
     */
    async function mountTab(tab, version) {
        if (!modulesLoaded) {
            const query = version ? `?v=${encodeURIComponent(version)}` : '';
            modulesLoaded = SECTION_FILES.reduce((chain, file) => chain.then(() => loadScript(ApiClient.getUrl(`/JellyfinEnhanced/js/enhanced/admintags/${file}`) + query)), Promise.resolve());
            // A module that failed to load is tried again the next time the tab opens.
            modulesLoaded.catch(() => { modulesLoaded = null; });
        }
        await modulesLoaded;
        const page = /** @type {HTMLElement} */ (tab.closest('[data-role="page"]') || tab);
        if (!page.dataset.jeTaWired) {
            page.dataset.jeTaWired = '1';
            // Shown again: the configuration page calls mountTab when the tab is (or becomes) the one shown.
            page.addEventListener('viewshow', () => { hiddenPages.delete(page); });
            page.addEventListener('viewbeforehide', () => {
                hiddenPages.add(page);
                if (active?.page !== page) return;
                active.ctx.preview?.suspend();
                leaveWithPending();
            });
        }
        if (!unloadWired) {
            unloadWired = true;
            // Leaving the dashboard (reload, closing the tab) with an edit not saved: the browser asks.
            window.addEventListener('beforeunload', (e) => {
                if (!hasPending()) return;
                flushStore();
                e.preventDefault();
                e.returnValue = '';
            });
        }
        return activate(page);
    }

    // Signing out, another administrator or another server: the edits and the view go with the old session,
    // unless the page noticed first (checkSession) and already belongs to the new one. JE.session reports a
    // sign-in or sign-out before the ApiClient has the new credentials, so the change names who comes next.
    JE.session?.onUserChange?.('admin-tags', (change) => {
        if (!change || store.owner !== `${change.serverId || ''}|${change.userId || ''}`) resetSession();
    });

    JE.adminTags = {
        fmt, WORDS,
        TABS,
        SECTION_FILES,
        SEEDED_KEYS,
        MAIN_PAGE_NAME,
        TAB_ID,
        LEGACY_PAGE_NAME,
        PLUGIN_ID,
        sections,
        registerSection,
        markAnalytics,
        pageFields,
        seedUser,
        pageUrl,
        mainPageUrl,
        fieldHtml,
        fieldsHtml,
        redrawList,
        fieldValue,
        controlValue,
        createPage,
        mountTab,
        activate,
        holdSaves,
        /** @returns {Object|null} The tab's context once it is built. */
        current: () => active?.ctx || null,
        requestedTarget,
        /** @returns {{state: string, fields: string[], failed: string[]}} The unsaved edits (tests, diagnostics). */
        pendingState: () => ({ state: store.state, fields: Array.from(store.values.keys()), failed: store.failed.slice() }),
        leaveWithPending,
    };
})(window.JellyfinEnhanced);
