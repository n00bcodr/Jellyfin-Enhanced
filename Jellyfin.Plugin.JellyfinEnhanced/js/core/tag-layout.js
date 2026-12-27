// @ts-check
// /js/core/tag-layout.js
//
// Shared placement layer for the poster tag groups (quality, genre, language,
// rating, age rating, status, awards, logos, custom). Renderers keep building their group wrapper
// (.quality-overlay-container and friends, with the same chip classes) and
// hand it to commitGroup(); this module decides where, and in what form, it
// appears on the card for the user's layout:
//
//   corners  tl/tr/bl/br stacks (the original behaviour)
//   bands    a top band and a wrapping bottom band
//   caption  a strip below the image, plus a small poster stack
//   summary  one fact pill, full chips on hover/focus
//   minimal  status top, quality dots, rating corner, full chips on hover/focus
//
// The committed wrapper is kept as the group's master copy and never placed
// itself: each representation (slot chips, pill fact, dots, hover chips) is
// built from it, so a settings change re-presents every card from the facts
// already on the page, without refetching anything.
//
// DOM: one .je-tag-host per image (data-je-layout) with .je-tag-slot
// [data-je-slot] children for on-image slots. The caption slot is an owned
// outlet (.je-tag-caption) inserted between .cardScalable and the card's
// first .cardText, never inside .cardImageContainer. Cards without that
// topology (list rows, bare images) show caption groups in the poster slot.
//
// Card shapes: portrait posters (and square cards), landscape cards (episode
// thumbnails, backdrop cards) and large list rows can each have their own
// look (tagShapeOverrides). A card's shape comes from Jellyfin's card classes
// or the list row selector, else from the image's rendered aspect ratio,
// measured in the fitting pass's batched reads.
//
// Public surface: JE.core.tagLayout (see the object at the bottom) and
// JE.reinitializeTagLayout().
(function (JE) {
    'use strict';

    JE.core = JE.core || {};

    /** Group ids in the default priority order. */
    const DEFAULT_ORDER = ['status', 'quality', 'rating', 'ageRating', 'language', 'genre', 'awards', 'logos', 'custom'];
    const GROUPS = new Set(DEFAULT_ORDER);

    /** Valid slots per layout; "off" hides a group in any layout. */
    const LAYOUT_SLOTS = Object.assign(Object.create(null), {
        corners: ['tl', 'tc', 'tr', 'ml', 'c', 'mr', 'bl', 'bc', 'br', 'off'],
        bands: ['top', 'bottom', 'off'],
        caption: ['poster', 'caption', 'off'],
        summary: ['pill', 'hover', 'off'],
        minimal: ['top', 'dots', 'corner', 'hover', 'off'],
    });
    const LAYOUTS = Object.keys(LAYOUT_SLOTS);
    /** Every slot, in the order they sit in a card's host. */
    const SLOT_ORDER = [...new Set(Object.values(LAYOUT_SLOTS).flat().filter((slot) => slot !== 'off'))];

    /** Built-in profiles (corners comes from the position settings instead). */
    const DEFAULT_PROFILES = {
        bands: { quality: 'bottom', genre: 'off', language: 'bottom', rating: 'bottom', ageRating: 'top', status: 'top', awards: 'bottom', logos: 'top', custom: 'bottom' },
        caption: { quality: 'caption', genre: 'off', language: 'caption', rating: 'caption', ageRating: 'caption', status: 'poster', awards: 'caption', logos: 'caption', custom: 'caption' },
        summary: { quality: 'pill', genre: 'hover', language: 'hover', rating: 'pill', ageRating: 'hover', status: 'pill', awards: 'hover', logos: 'hover', custom: 'hover' },
        minimal: { quality: 'dots', genre: 'hover', language: 'hover', rating: 'corner', ageRating: 'hover', status: 'top', awards: 'hover', logos: 'hover', custom: 'hover' },
    };

    /** Card shapes with a look of their own; every other card is a portrait (the default look). */
    const SHAPES = ['landscape', 'list'];
    /** A card is landscape when its image is this much wider than tall (portrait the other way; squares count as portrait). */
    const SHAPE_RATIO = 1.2;
    /** Jellyfin card classes (overflowPortraitCard, backdropCard, …) per shape. */
    const PORTRAIT_CARD = /^(?:overflow)?(?:portrait|square)card$/i;
    const LANDSCAPE_CARD = /^(?:overflow)?(?:backdrop|smallbackdrop|banner|thumb)card$/i;

    /**
     * The looks "Use recommended" gives each shape (the settings panel writes
     * them; configPage.html carries the same looks for the admin defaults).
     * Episode thumbnails: bands, compact, status and age on top, quality and
     * rating below. List rows: corners, compact, quality top left, status top
     * right, rating bottom right, up to 2 chips each.
     */
    const RECOMMENDED_SHAPES = {
        landscape: {
            layout: 'bands', density: 'compact', caps: null,
            slots: { status: 'top', ageRating: 'top', quality: 'bottom', rating: 'bottom', language: 'off', genre: 'off', custom: 'off' },
        },
        list: {
            layout: 'corners', density: 'compact', caps: { quality: 2, status: 2, rating: 2 },
            slots: { quality: 'tl', status: 'tr', rating: 'br', ageRating: 'off', language: 'off', genre: 'off', custom: 'off' },
        },
    };

    /**
     * Edge spacing of the corners layout (all nine anchors): the inset, in
     * CSS px, between a chip and the card edges. "default" is the inset the
     * corners always had; tight and flush move every anchor closer, flush
     * onto the edge (the host then clips to the card's rounded corners).
     */
    const EDGE_SPACINGS = Object.assign(Object.create(null), { default: 6, tight: 3, flush: 0 });

    /** Built-in chip limits (0 = unlimited): the limits each group had before caps existed. */
    const DEFAULT_CAPS = { quality: 0, genre: 3, language: 3, rating: 0, ageRating: 1, status: 1, awards: 2, logos: 0, custom: 3 };
    const MAX_CAP = 10;
    const TAG_SCALES = { smaller: 0.85, default: 1, larger: 1.15, largest: 1.3 };
    const TAG_GAPS = { tight: 0.75, default: 1, roomy: 1.5 };

    /** @param {*} value @returns {string|null} Canonical size, or null to inherit. */
    function readScale(value) {
        const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
        return Object.hasOwn(TAG_SCALES, key) ? key : null;
    }

    /** @param {*} value @returns {string|null} Canonical gap, or null to inherit. */
    function readGap(value) {
        const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
        return Object.hasOwn(TAG_GAPS, key) ? key : null;
    }

    /** Apply the card's size and gap to an image host or its caption outlet.
     * @param {HTMLElement} element @param {TagLayoutSettings} conf
     */
    function applySize(element, conf) {
        element.style.setProperty('--je-tag-scale', String(TAG_SCALES[conf.tagScale]));
        element.style.setProperty('--je-tag-gap', String(TAG_GAPS[conf.tagGap]));
    }

    /**
     * Keep legacy posters on their original CSS expressions. Even multiplying
     * a clamp by 1 can change Chromium's fractional shadow rasterization.
     * Derive the overrides from the same sizing rules, inside their original
     * media/supports context, so responsive legacy geometry cannot drift.
     * @param {string} css - Stylesheet with the scale/gap multipliers.
     * @returns {string} Stylesheet plus legacy-only sizing declarations.
     */
    function preserveLegacySizing(css) {
        return css.replace(/([^{}]+)\{([^{}]*)\}/g, (rule, selector, body) => {
            if (!body.includes('--je-tag-scale')) return rule;
            const declarations = body.split(';').filter((declaration) => declaration.includes('--je-tag-scale')).join(';') + ';';
            const original = declarations.replace(/calc\((clamp\([^)]*\)|[\d.]+(?:px|rem|em|cqw|vw)) \* var\(--je-tag-scale, 1\)(?: \* var\(--je-tag-gap, 1\))?\)/g, '$1');
            if (original === declarations) return rule;
            const scoped = selector.includes('.je-tag-host')
                ? selector.trim().replace(/\.je-tag-host/g, '.je-tag-host[data-je-legacy]')
                : `.je-tag-host[data-je-legacy] :is(${selector.trim()})`;
            return `${rule}\n${scoped} {${original}}`;
        });
    }

    /** The legacy per-group position settings the corners profile migrates from. */
    const POSITION_SETTINGS = {
        quality: { userKey: 'qualityTagsPosition', pluginKey: 'QualityTagsPosition', fallback: 'top-left' },
        genre: { userKey: 'genreTagsPosition', pluginKey: 'GenreTagsPosition', fallback: 'top-right' },
        language: { userKey: 'languageTagsPosition', pluginKey: 'LanguageTagsPosition', fallback: 'bottom-left' },
        rating: { userKey: 'ratingTagsPosition', pluginKey: 'RatingTagsPosition', fallback: 'bottom-right' },
        ageRating: { userKey: 'ageRatingTagsPosition', pluginKey: 'AgeRatingTagsPosition', fallback: 'bottom-right' },
        awards: { userKey: 'awardsTagsPosition', pluginKey: 'AwardsTagsPosition', fallback: 'top-left' },
        status: { userKey: 'statusTagsPosition', pluginKey: 'StatusTagsPosition', fallback: 'top-right' },
        logos: { userKey: 'logoTagsPosition', pluginKey: 'LogoTagsPosition', fallback: 'bottom-left' },
        custom: { userKey: 'customTagsPosition', pluginKey: 'CustomTagsPosition', fallback: 'top-left' },
    };
    const POSITION_TO_SLOT = Object.assign(Object.create(null), { 'top-left': 'tl', 'top-right': 'tr', 'bottom-left': 'bl', 'bottom-right': 'br', 'top-center': 'tc', 'bottom-center': 'bc', 'center-left': 'ml', 'center-right': 'mr', 'center': 'c' });

    /** The setting that turns each group's renderer on. */
    const ENABLED_SETTING = {
        quality: 'qualityTagsEnabled',
        genre: 'genreTagsEnabled',
        language: 'languageTagsEnabled',
        rating: 'ratingTagsEnabled',
        ageRating: 'ageRatingTagsEnabled',
        status: 'statusTagsEnabled',
        awards: 'awardsTagsEnabled',
        logos: 'logoTagsEnabled',
        custom: 'customTagsEnabled',
    };
    const SLOT_TO_POSITION = Object.assign(Object.create(null), { tl: 'top-left', tr: 'top-right', bl: 'bottom-left', br: 'bottom-right', tc: 'top-center', bc: 'bottom-center', ml: 'center-left', mr: 'center-right', c: 'center' });

    /** Group wrapper class per group (frozen DOM: Tag Styles and custom CSS target these). */
    const CONTAINER_CLASS = {
        quality: 'quality-overlay-container',
        genre: 'genre-overlay-container',
        language: 'language-overlay-container',
        rating: 'rating-overlay-container',
        ageRating: 'age-rating-overlay-container',
        status: 'status-overlay-container',
        awards: 'awards-overlay-container',
        logos: 'logo-overlay-container',
        custom: 'custom-overlay-container',
    };

    /** Slots that summarise a group; its full chips are added to the hover scrim. */
    const SUMMARY_SLOTS = new Set(['pill', 'dots', 'corner']);
    const PILL_MAX_FACTS = 3;

    /**
     * Settings for the hover/focus reveal's chips: always compact labels, so
     * its two rows say as much as they can in the bottom of the card.
     * @param {TagLayoutSettings} conf
     * @returns {TagLayoutSettings}
     */
    function revealSettings(conf) {
        return conf.density === 'compact' ? conf : { ...conf, density: 'compact' };
    }

    /** Layouts whose representations are fitted to the card's measured size. */
    const FIT_LAYOUTS = new Set(['bands', 'caption', 'summary', 'minimal']);
    /** Rows a wrapping slot (caption strip, bottom band, hover reveal) shows before its "+N" overflow chip. */
    const FIT_MAX_ROWS = 2;
    const CENTRE_SLOTS = new Set(['tc', 'bc', 'ml', 'mr', 'c']);
    /**
     * Layouts whose resting slots can be laid out in flow (tags/tag-layout-styles.js
     * buildFlowStyles). Summary and Minimal fade single slots on hover, which
     * needs each slot to be a layer of its own.
     */
    const FLOW_LAYOUTS = new Set(['corners', 'bands', 'caption']);
    /**
     * Column stacks outside Corners, per layout, and their inset from each card
     * edge (tags/tag-layout-styles.js): their chips are whole, so one wider than
     * the card is ellipsized at that inset by the fitting pass.
     */
    const STACK_SLOTS = Object.assign(Object.create(null), { minimal: ['top', 'corner'], caption: ['poster'] });
    const STACK_INSET = 6;
    /** Inline custom property: how far Minimal's corner stack rises above its corner to clear the quality dots. */
    const STACK_LIFT = '--je-stack-lift';
    /**
     * Height a Corners top- or bottom-centre row may use below or above its
     * offset (reads only): a third of the image, and never past its middle,
     * where the other centre row starts on a short image.
     * @param {number} height - The image's height.
     * @param {number} offset - The row's distance from its edge.
     * @returns {number}
     */
    const centreRowLimit = (height, offset) => Math.max(0, Math.min(height / 3, height / 2 - offset));
    /** Cards narrower than this show bands with compact labels. */
    const NARROW_CARD_PX = 160;

    // Generated by scripts/generate_quality_compact.py; edit tags/quality-compact.json.
    const COMPACT_QUALITY = {"Dolby Vision": ["DV", true], "HDR10+": ["HDR+", true], "BluRay": ["BD", true], "Dolby Digital": ["DD", true], "Dolby Digital+": ["DD+", true], "DTS-HD MA": ["DTS-HD", true], "DTS-HD HRA": ["DTS-HD", true], "DTS-HD": ["DTS-HD", true], "Dolby TrueHD": ["TrueHD", true], "Dolby Atmos": ["Atmos", true], "DTS:X": ["DTS:X", true], "ATMOS": ["ATMOS", false], "TRUEHD ATMOS": ["ATMOS", false], "DD+ ATMOS": ["ATMOS", false], "DTS-X": ["DTS-X", false], "TRUEHD": ["TRUEHD", false], "DTS": ["DTS", false]};
    const DYNAMIC_RANGE = ['Dolby Vision', 'HDR10+', 'HDR10', 'HLG', 'HDR'];

    /** Dot kind per quality chip class (minimal layout). */
    const DOT_KIND = [
        ['resolution', 'resolution'],
        ['video-codec', 'range'],
        ['audio-codec', 'audio'],
        ['video-format', 'codec'],
        ['other-quality', 'codec'],
    ];

    // ── Settings ───────────────────────────────────────────────────────

    /**
     * Read a key from an object that may use the client's camelCase or the
     * server's PascalCase (plugin configuration, array items the key
     * converter never reaches).
     * @param {*} obj
     * @param {string} key - camelCase key.
     * @returns {*}
     */
    function pick(obj, key) {
        if (!obj || typeof obj !== 'object') return undefined;
        if (Object.hasOwn(obj, key) && obj[key] !== undefined && obj[key] !== null) return obj[key];
        const pascal = key.charAt(0).toUpperCase() + key.slice(1);
        return Object.hasOwn(obj, pascal) && obj[pascal] !== undefined && obj[pascal] !== null ? obj[pascal] : undefined;
    }

    /**
     * Canonical group id for a renderer or settings name, or null.
     * "agerating" (the age rating renderer's registration name) → "ageRating".
     * @param {*} name
     * @returns {string|null}
     */
    function normalizeGroup(name) {
        if (typeof name !== 'string') return null;
        const lowered = name.trim().toLowerCase();
        for (const group of DEFAULT_ORDER) {
            if (group.toLowerCase() === lowered) return group;
        }
        return null;
    }

    /**
     * Canonical layout id, or "corners".
     * @param {*} value
     * @returns {string}
     */
    function normalizeLayout(value) {
        const lowered = typeof value === 'string' ? value.trim().toLowerCase() : '';
        return LAYOUTS.includes(lowered) ? lowered : 'corners';
    }

    /**
     * Read one layout profile ({ groups: [{group, slot}] }) into a group → slot
     * map, dropping unknown groups, invalid slots and repeats.
     * @param {*} profiles - tagLayouts object (either key case).
     * @param {string} layout
     * @returns {Object<string, string>}
     */
    function readProfile(profiles, layout) {
        const out = {};
        const groups = pick(pick(profiles, layout), 'groups');
        if (!Array.isArray(groups)) return out;
        for (const entry of groups) {
            const group = normalizeGroup(pick(entry, 'group'));
            const raw = pick(entry, 'slot');
            const slot = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
            if (!group || out[group] || !LAYOUT_SLOTS[layout].includes(slot)) continue;
            if (slot === 'dots' && group !== 'quality') continue;
            out[group] = slot;
        }
        return out;
    }

    /**
     * Known groups in the given order without repeats, or null when none.
     * @param {*} order
     * @returns {string[]|null}
     */
    function readOrder(order) {
        if (!Array.isArray(order)) return null;
        const out = [];
        for (const entry of order) {
            const group = normalizeGroup(entry);
            if (group && !out.includes(group)) out.push(group);
        }
        return out.length ? out : null;
    }

    /**
     * Canonical edge spacing id: null for a missing or empty value (inherit),
     * "default" for anything unknown.
     * @param {*} value
     * @returns {string|null}
     */
    function readEdge(value) {
        if (value === null || value === undefined || value === '') return null;
        const lowered = String(value).trim().toLowerCase();
        return Object.hasOwn(EDGE_SPACINGS, lowered) ? lowered : 'default';
    }

    /**
     * Clamp a cap value to 0..MAX_CAP, or undefined when not a number.
     * @param {*} value
     * @returns {number|undefined}
     */
    function readCap(value) {
        const n = Number(value);
        if (value === null || value === undefined || value === '' || !Number.isFinite(n)) return undefined;
        return Math.max(0, Math.min(MAX_CAP, Math.round(n)));
    }

    /**
     * Whether a group can produce only one chip, independent of its saved cap.
     * @param {string} group
     * @param {Object} [config] Administrator policy (the admin preview passes its draft).
     * @returns {boolean}
     */
    function singleChipGroup(group, config = JE.pluginConfig || {}) {
        return group === 'status' || group === 'ageRating'
            || (group === 'logos' && Number(pick(config, 'logoTagsMaxLogos') ?? 1) < 2);
    }

    /** @param {Object<string, number>} caps @returns {Object<string, number>} Effective limits, including look overrides. */
    function normalizeGroupCaps(caps) {
        return Object.fromEntries(DEFAULT_ORDER.map(group => [group, singleChipGroup(group) ? 1 : caps[group]]));
    }

    /**
     * @typedef {Object} TagShapeLook
     * @property {string|null} layout - null keeps the default layout.
     * @property {string|null} density - null keeps the default density.
     * @property {string} [tagScale] - Missing keeps the default size.
     * @property {string} [tagGap] - Missing keeps the default gap.
     * @property {Object<string, string>|null} slots - group → slot over the profile of the
     *   layout the card resolves to (checked against it there).
     * @property {Object<string, number>|null} caps - group → cap over the default caps.
     */

    /**
     * One shape's look ({ layout, density, slots: [{group, slot}] or
     * { group: slot }, caps: { group: n } }, either key case), or null.
     * Unknown layouts and densities inherit (null), unknown groups and
     * slots no layout has are dropped, caps are clamped.
     * @param {*} raw
     * @returns {TagShapeLook|null}
     */
    function readShapeLook(raw) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        const layoutRaw = pick(raw, 'layout');
        const layout = typeof layoutRaw === 'string' && LAYOUTS.includes(layoutRaw.trim().toLowerCase()) ? layoutRaw.trim().toLowerCase() : null;
        const densityRaw = String(pick(raw, 'density') ?? '').trim().toLowerCase();
        const slotsRaw = pick(raw, 'slots');
        /** @type {Object<string, string>} */
        const slots = {};
        const pairs = Array.isArray(slotsRaw)
            ? slotsRaw.map((entry) => [pick(entry, 'group'), pick(entry, 'slot')])
            : (slotsRaw && typeof slotsRaw === 'object' ? Object.entries(slotsRaw) : []);
        const valid = layout ? LAYOUT_SLOTS[layout] : LAYOUTS.flatMap((name) => LAYOUT_SLOTS[name]);
        for (const [rawGroup, rawSlot] of pairs) {
            const group = normalizeGroup(rawGroup);
            const slot = typeof rawSlot === 'string' ? rawSlot.trim().toLowerCase() : '';
            if (!group || slots[group] || !valid.includes(slot) || (slot === 'dots' && group !== 'quality')) continue;
            slots[group] = slot;
        }
        /** @type {Object<string, number>} */
        const caps = {};
        const capsRaw = pick(raw, 'caps');
        for (const group of DEFAULT_ORDER) {
            const cap = readCap(pick(capsRaw, group));
            if (cap !== undefined) caps[group] = cap;
        }
        return {
            layout,
            density: densityRaw === 'compact' || densityRaw === 'full' ? densityRaw : null,
            ...(readScale(pick(raw, 'tagScale')) ? { tagScale: readScale(pick(raw, 'tagScale')) } : {}),
            ...(readGap(pick(raw, 'tagGap')) ? { tagGap: readGap(pick(raw, 'tagGap')) } : {}),
            slots: Object.keys(slots).length ? slots : null,
            caps: Object.keys(caps).length ? caps : null,
        };
    }

    /**
     * Per-shape looks ({ landscape, list }, either key case) normalised:
     * unknown shapes dropped, a missing or null shape inherits the default look.
     * @param {*} raw
     * @returns {{landscape: TagShapeLook|null, list: TagShapeLook|null}}
     */
    function readShapeOverrides(raw) {
        const out = { landscape: null, list: null };
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
        for (const shape of SHAPES) out[shape] = readShapeLook(pick(raw, shape));
        return out;
    }

    /**
     * Wire form of per-shape looks (slots as [{group, slot}], the form the
     * server stores); null when no shape has a look.
     * @param {{landscape?: TagShapeLook|null, list?: TagShapeLook|null}|null} shapes
     * @returns {Object|null}
     */
    function shapesToWire(shapes) {
        if (!shapes || !SHAPES.some((shape) => shapes[shape])) return null;
        /** @type {Object<string, Object|null>} */
        const out = {};
        for (const shape of SHAPES) {
            const look = shapes[shape];
            out[shape] = look ? {
                layout: look.layout || null,
                density: look.density || null,
                ...(look.tagScale ? { tagScale: look.tagScale } : {}),
                ...(look.tagGap ? { tagGap: look.tagGap } : {}),
                slots: look.slots ? Object.entries(look.slots).map(([group, slot]) => ({ group, slot })) : null,
                caps: look.caps ? { ...look.caps } : null,
            } : null;
        }
        return out;
    }

    /**
     * The corners slot a group's legacy position setting maps to, read exactly
     * like the old resolvePosition(): the first non-empty of user → admin →
     * built-in, "top" anywhere in it means a top corner and "left" a left one
     * (so a stray "top" is top-right and "middle" bottom-right, as before).
     * @param {Object} settings
     * @param {Object} plugin
     * @param {string} group
     * @returns {string}
     */
    function positionSlot(settings, plugin, group) {
        const p = POSITION_SETTINGS[group];
        const pos = String(settings?.[p.userKey] || plugin?.[p.pluginKey] || p.fallback);
        if (Object.hasOwn(POSITION_TO_SLOT, pos)) return POSITION_TO_SLOT[pos];
        const isTop = pos.includes('top');
        const isLeft = pos.includes('left');
        return isTop ? (isLeft ? 'tl' : 'tr') : (isLeft ? 'bl' : 'br');
    }

    /**
     * @typedef {Object} TagLayoutSettings
     * @property {string} layout - Active layout id.
     * @property {boolean} legacy - True for a document saved before layouts existed.
     * @property {string} density - 'full' or 'compact'.
     * @property {string} tagScale - smaller, default, larger or largest.
     * @property {string} tagGap - tight, default or roomy.
     * @property {string[]|null} order - Complete group priority order, or null for arrival order.
     * @property {Object<string, number>} caps - Chips per group, 0 = unlimited.
     * @property {Object<string, Object<string, string>>} profiles - layout → group → slot.
     * @property {Object<string, string>} slots - group → slot for the active layout.
     * @property {Set<string>} indicatorGap - Groups set to exactly top-right: a corners card
     *   holding one moves its top-right stack below Jellyfin's played/count indicator.
     * @property {boolean} reserveCaption - Caption layout with at least one enabled group in
     *   the caption slot: cards reserve the strip before their data arrives.
     * @property {boolean} orderChosen - The order was set by the user or administrator.
     * @property {boolean} locked - The look comes from a per-item lock.
     * @property {{landscape: TagShapeLook|null, list: TagShapeLook|null}} shapes - The
     *   per-shape looks in effect (the user's own, else the administrator's on a
     *   normalized document; none on a legacy one unless the user set them).
     * @property {string} edge - Corners edge spacing: 'default', 'tight' or 'flush'.
     * @property {string} lookKey - Identifies the presentation (see lookKeyOf).
     */

    /**
     * Whether this document predates normalized layouts and must retain legacy facts.
     * @param {Object} [settings] Defaults to the current personal document.
     * @returns {boolean} The version alone controls legacy presentation.
     */
    function isLegacySettings(settings) {
        return !(Number((settings || JE.currentSettings || {}).tagLayoutSettingsVersion) >= 1);
    }

    /**
     * Resolve the effective layout settings from a user document and the
     * administrator defaults. A legacy document (no tagLayoutSettingsVersion)
     * keeps corners with its position settings, arrival ordering, full labels
     * and the built-in limits — exactly what it showed before layouts existed —
     * whatever the administrator's new defaults are. A normalized document
     * inherits each slot and cap it does not set: user → administrator →
     * built-in. Its priority order is its own: without one, corners keeps
     * arrival order and the other layouts use the default order (the
     * administrator's order reaches users only through new-user seeding,
     * "apply defaults to all users" and Reset, which copy it).
     * @param {Object} [settings] - Defaults to JE.currentSettings.
     * @param {Object} [plugin] - Defaults to JE.pluginConfig.
     * @returns {TagLayoutSettings}
     */
    function normalizeSettings(settings, plugin) {
        const s = settings || JE.currentSettings || {};
        const p = plugin || JE.pluginConfig || {};
        const legacy = isLegacySettings(s);
        const layout = legacy ? 'corners' : normalizeLayout(s.tagLayout);
        const densityRaw = legacy ? 'full' : String(s.tagLabelDensity || '').toLowerCase();
        const density = densityRaw === 'compact' ? 'compact' : 'full';

        const profiles = {};
        const indicatorGap = new Set();
        const ownCorners = readProfile(s.tagLayouts, 'corners');
        for (const group of DEFAULT_ORDER) {
            const pos = POSITION_SETTINGS[group];
            // The original rule (and Native Poster Tags): only a position of
            // exactly "top-right" earns the indicator offset.
            const raw = s[pos.userKey] || p[pos.pluginKey] || pos.fallback;
            if (ownCorners[group] ? ownCorners[group] === 'tr' : raw === 'top-right') indicatorGap.add(group);
        }
        for (const name of LAYOUTS) {
            const own = readProfile(s.tagLayouts, name);
            // The corners profile is the position settings (kept in step with
            // it by the panel), so an admin corners profile never overrides them.
            const admin = name === 'corners' ? {} : readProfile(pick(p, 'tagLayouts'), name);
            const profile = {};
            for (const group of DEFAULT_ORDER) {
                profile[group] = own[group] || admin[group]
                    || (name === 'corners' ? positionSlot(s, p, group) : DEFAULT_PROFILES[name][group]);
            }
            profiles[name] = profile;
        }

        let order = null;
        let orderChosen = false;
        if (!legacy) {
            const own = readOrder(s.tagGroupOrder);
            orderChosen = !!own;
            const chosen = own || (layout === 'corners' ? null : DEFAULT_ORDER);
            if (chosen) order = chosen.concat(DEFAULT_ORDER.filter((g) => !chosen.includes(g)));
        }

        const caps = {};
        for (const group of DEFAULT_ORDER) {
            const own = legacy ? undefined : readCap(pick(s.tagGroupCaps, group));
            const admin = legacy ? undefined : readCap(pick(pick(p, 'tagGroupCaps'), group));
            caps[group] = singleChipGroup(group) ? 1 : own ?? admin ?? DEFAULT_CAPS[group];
        }

        // Only a group that is switched on can still fill the caption strip.
        const reserveCaption = layout === 'caption'
            && DEFAULT_ORDER.some((g) => profiles.caption[g] === 'caption' && !!s[ENABLED_SETTING[g]] && (g !== 'awards' || p.AwardsTagsEnabled !== false));

        // Per-shape looks: the document's own; without one, a normalized
        // document inherits the administrator's and a legacy one has none.
        const ownShapes = s.tagShapeOverrides;
        const shapes = readShapeOverrides(ownShapes && typeof ownShapes === 'object' ? ownShapes : (legacy ? null : pick(p, 'tagShapeOverrides')));

        const tagScale = legacy ? 'default' : readScale(s.tagScale) || (s.tagScale != null ? 'default' : readScale(pick(p, 'tagScale'))) || 'default';
        const tagGap = legacy ? 'default' : readGap(s.tagGap) || (s.tagGap != null ? 'default' : readGap(pick(p, 'tagGap'))) || 'default';
        // Edge spacing: the document's own, else the administrator's; a
        // legacy document keeps the inset it always had.
        const edge = legacy ? 'default' : (readEdge(s.tagEdgeSpacing) || readEdge(pick(p, 'tagEdgeSpacing')) || 'default');

        const conf = { layout, legacy, density, tagScale, tagGap, order, orderChosen, caps, profiles, slots: profiles[layout], indicatorGap, reserveCaption, locked: false, shapes, edge, lookKey: '' };
        conf.lookKey = lookKeyOf(conf);
        return conf;
    }

    /**
     * Make a legacy document (no tagLayoutSettingsVersion) a normalized one
     * without changing what it shows, before the first layout write: corners,
     * full labels, the built-in limits as explicit caps (so the administrator's
     * caps do not take over), no order (arrival order), and explicit personal
     * rules (so the administrator's rules do not take over). The position
     * settings and any corners profile already read the same either way.
     * Every caller that writes version 1 must call this first.
     * @param {Object} [settings] - Defaults to JE.currentSettings; changed in place.
     * @returns {boolean} True when the document was promoted.
     */
    function promoteLegacySettings(settings) {
        const s = settings || JE.currentSettings;
        if (!s || !isLegacySettings(s)) return false;
        s.tagLayout = 'corners';
        s.tagLabelDensity = 'full';
        s.tagScale = 'default';
        s.tagGap = 'default';
        s.tagGroupCaps = { ...DEFAULT_CAPS };
        s.tagGroupOrder = null;
        if (!Array.isArray(s.tagLookRules)) s.tagLookRules = [];
        // Promotion by any layout control must not opt a legacy user into
        // the administrator's shape looks. Only an explicit shape edit does.
        if (!s.tagShapeOverrides || typeof s.tagShapeOverrides !== 'object' || Array.isArray(s.tagShapeOverrides)) {
            s.tagShapeOverrides = { landscape: null, list: null };
        }
        // Nor into the administrator's edge spacing.
        if (!readEdge(s.tagEdgeSpacing)) s.tagEdgeSpacing = 'default';
        s.tagLayoutSettingsVersion = 1;
        if (s === JE.currentSettings) invalidateSettings();
        return true;
    }

    /**
     * A string that differs whenever two settings would present a card
     * differently (layout, density, slots, caps — a shape look can change
     * them —, lock marker, corners edge spacing).
     * @param {TagLayoutSettings} conf
     * @returns {string}
     */
    function lookKeyOf(conf) {
        return [conf.layout, conf.density, conf.tagScale, conf.tagGap, conf.locked ? 'L' : '', DEFAULT_ORDER.map((g) => conf.slots[g] || '').join(','),
            DEFAULT_ORDER.map((g) => conf.caps[g]).join(','), conf.edge === 'default' ? '' : conf.edge].join('|');
    }

    /** @type {TagLayoutSettings|null} memoised until the next invalidateSettings() */
    let cachedSettings = null;
    /** What the memo was computed from (see settingsSource). */
    let cachedSource = null;

    /**
     * The inputs the memoised settings must still match: the settings and
     * plugin objects (the panel reloads replace them) and the tag toggles
     * (reserveCaption depends on them, and they change without a layout edit).
     * @returns {{settings: *, plugin: *, enabled: string}}
     */
    function settingsSource() {
        const s = JE.currentSettings;
        return { settings: s, plugin: JE.pluginConfig, enabled: DEFAULT_ORDER.map((g) => (s?.[ENABLED_SETTING[g]] ? '1' : '0')).join('') };
    }

    /** @returns {TagLayoutSettings} */
    function currentSettings() {
        const source = settingsSource();
        if (!cachedSettings || !cachedSource || cachedSource.settings !== source.settings
            || cachedSource.plugin !== source.plugin || cachedSource.enabled !== source.enabled) {
            cachedSettings = normalizeSettings();
            cachedSource = source;
        }
        return cachedSettings;
    }

    /** Forget the memoised settings (they changed, or the user switched). */
    function invalidateSettings() {
        cachedSettings = null;
        cachedLooks = null;
        lookSettingsCache.clear();
        forgetPageCss();
    }

    /** @type {boolean|null} whether the page's CSS leaves resting flow on (flowAllowedByPage) */
    let flowAllowed = null;
    /** @type {Map<string, boolean>} kind of element → whether the page's CSS makes it a layer of its own (layeredByPage) */
    const flowVerdicts = new Map();
    /** @type {Map<string, boolean>} kind of slot → whether the browser lays it out in flow exactly as positioned (laidOutAlike) */
    const flowAlike = new Map();
    /** Goes up whenever what was learnt of the page's CSS is forgotten: elements inspected under an older number are inspected again. */
    let flowEpoch = 1;

    /** @type {{rules: Array<Object>, locks: Map<string, Object>, overrides: Map<string, Object>}|null} memoised rules, locks and item looks */
    let cachedLooks = null;
    /** @type {Map<string, TagLayoutSettings>} derived settings per rule/lock look */
    const lookSettingsCache = new Map();

    /** @returns {{rules: Array<Object>, locks: Map<string, Object>, overrides: Map<string, Object>}} The user's rules and locks and the administrator's item looks (core/tag-look.js). */
    function currentLooks() {
        if (!cachedLooks) cachedLooks = JE.core.tagLook?.read() || { rules: [], locks: new Map(), overrides: new Map() };
        if (!cachedLooks.overrides) cachedLooks.overrides = new Map();
        return cachedLooks;
    }

    /**
     * The slots of a look that are valid in a layout (a shape look that keeps
     * the default layout may name another layout's slots).
     * @param {string} layout
     * @param {Object<string, string>|null|undefined} slots
     * @returns {Object<string, string>}
     */
    function validSlots(layout, slots) {
        /** @type {Object<string, string>} */
        const out = {};
        for (const [group, slot] of Object.entries(slots || {})) {
            if (GROUPS.has(group) && LAYOUT_SLOTS[layout].includes(slot) && (slot !== 'dots' || group === 'quality')) out[group] = slot;
        }
        return out;
    }

    /**
     * A look with a card shape's look laid over it: the shape's layout and
     * density where it sets them, its slots over the look's (only the
     * shape's own when it switches to another layout, whose profile fills
     * the rest) and its caps over the look's.
     * @param {{layout: string|null, density: string|null, tagScale?: string, tagGap?: string, slots: Object<string, string>|null, caps?: Object<string, number>|null}} look
     * @param {TagShapeLook|null|undefined} shapeLook
     * @returns {{layout: string|null, density: string|null, tagScale?: string, tagGap?: string, slots: Object<string, string>|null, caps: Object<string, number>|null}}
     */
    function withShape(look, shapeLook) {
        if (!shapeLook) return { ...look, caps: look.caps || null };
        const switches = !!shapeLook.layout && shapeLook.layout !== look.layout;
        const slots = switches ? shapeLook.slots : (look.slots || shapeLook.slots ? { ...(look.slots || {}), ...(shapeLook.slots || {}) } : null);
        const caps = look.caps || shapeLook.caps ? { ...(look.caps || {}), ...(shapeLook.caps || {}) } : null;
        return { layout: shapeLook.layout || look.layout, density: shapeLook.density || look.density,
            tagScale: shapeLook.tagScale || look.tagScale, tagGap: shapeLook.tagGap || look.tagGap, edge: look.edge || null, slots, caps };
    }

    /**
     * The settings a look (a rule's, a lock's or a card shape's) gives a
     * card: the user's settings with the look's layout and density (the
     * user's where it sets none), its slot overrides (a lock carries the
     * whole profile it was locked with) over the user's profile for that
     * layout, and its caps over the user's. Order stays the user's.
     * Memoised per look.
     * @param {TagLayoutSettings} base
     * @param {{layout: string|null, density: string|null, tagScale?: string, tagGap?: string, edge?: string|null, slots: Object<string, string>|null, caps?: Object<string, number>|null}} look
     * @param {boolean} locked
     * @returns {TagLayoutSettings}
     */
    function lookSettings(base, look, locked) {
        const layout = look.layout ? normalizeLayout(look.layout) : base.layout;
        const own = validSlots(layout, look.slots);
        const slots = { ...base.profiles[layout], ...own };
        const conf = {
            ...base,
            layout,
            density: look.density ? (look.density === 'compact' ? 'compact' : 'full') : base.density,
            tagScale: readScale(look.tagScale) || base.tagScale,
            tagGap: readGap(look.tagGap) || base.tagGap,
            // A lock or item look may set its own edge spacing (an unknown one inherits).
            edge: (look.edge && Object.hasOwn(EDGE_SPACINGS, look.edge) ? look.edge : null) || base.edge,
            caps: look.caps ? normalizeGroupCaps({ ...base.caps, ...look.caps }) : base.caps,
            // A chosen order applies everywhere; otherwise corners keeps
            // arrival order and the other layouts the built-in order.
            order: base.orderChosen ? base.order : (layout === 'corners' ? null : DEFAULT_ORDER),
            profiles: { ...base.profiles, [layout]: slots },
            slots,
            indicatorGap: Object.keys(own).length && layout === 'corners'
                ? new Set(DEFAULT_ORDER.filter((g) => slots[g] === 'tr')) : base.indicatorGap,
            reserveCaption: layout === 'caption'
                && DEFAULT_ORDER.some((g) => slots[g] === 'caption' && !!JE.currentSettings?.[ENABLED_SETTING[g]] && (g !== 'awards' || JE.pluginConfig?.AwardsTagsEnabled !== false)),
            locked,
            lookKey: '',
        };
        conf.lookKey = lookKeyOf(conf);
        const memo = lookSettingsCache.get(conf.lookKey + '|' + (conf.order ? 'o' : ''));
        if (memo) return memo;
        lookSettingsCache.set(conf.lookKey + '|' + (conf.order ? 'o' : ''), conf);
        return conf;
    }

    // ── Card context ───────────────────────────────────────────────────

    /**
     * @typedef {Object} CardController
     * @property {HTMLElement} host
     * @property {string} itemId - Normalised item id the groups belong to.
     * @property {Map<string, {master: HTMLElement, seq: number}>} groups
     * @property {Map<string, HTMLElement[]>} nodes - Representations placed per group.
     * @property {HTMLElement|null} outlet - Caption outlet owned by this card.
     * @property {HTMLElement|null} pill
     * @property {string|null} layout - Layout the card is currently presented in.
     * @property {number} seq - Arrival counter (legacy ordering).
     * @property {Map<string, number>} [arrived] - Each group's first arrival on the card.
     * @property {boolean} [narrow] - Last measured narrower than NARROW_CARD_PX (bands go compact).
     * @property {HTMLElement|null} [moreTip] - Names of the chips behind "+N" chips (moreTipOf).
     * @property {HTMLElement|null} [described] - The card link whose aria-describedby names moreTip.
     * @property {string} lookKey - lookKey of the settings the card is presented with.
     * @property {boolean} [pendingPresentation] - A detached card needs presentation on reconnection.
     * @property {boolean} [refit] - It is to be fitted again when the state it is waited out of ends (snapLater).
     * @property {string|null} shape - 'portrait', 'landscape' or 'list'; null until the
     *   fitting pass measured a card its classes don't classify (see shapeOfCard).
     * @property {Set<HTMLElement>} layered - Elements of the card the page's CSS moves or makes a layer (layeredFlow).
     * @property {string} kinds - The kinds of slot the card holds now (laidOutAlike).
     * @property {string} flowKinds - The kinds it held when it was last let into flow.
     */

    /** @type {WeakMap<HTMLElement, CardController>} host → controller */
    const controllers = new WeakMap();
    /** @type {WeakMap<HTMLElement, Object>} render target / host → what the card's item data says (setCardContext) */
    let cardData = new WeakMap();
    /** @type {WeakMap<HTMLElement, {cardId: string, timer: *, token: {cardId: string, generation: number}}>} render target / host → item data the card waits for (awaitCardContext) */
    let awaitingData = new WeakMap();
    let waitGeneration = 0;
    // A card waiting for its item data shows its tags after this long even
    // when the data never comes (a failed fetch the pipeline didn't report).
    const AWAIT_CONTEXT_MS = 8000;
    /**
     * Hosts given pendingPresentation while off the page (releaseCardContext),
     * held weakly so a dropped view is still collected: resumeDue() looks
     * through them. Null without WeakRef (resumeDue() then always says yes).
     * @type {Set<WeakRef<HTMLElement>>|null}
     */
    const pendingHosts = typeof WeakRef === 'function' ? new Set() : null;
    /** @type {WeakMap<HTMLElement, WeakRef<HTMLElement>>} a host → its entry in `pendingHosts` */
    const pendingRef = new WeakMap();
    let outletSeq = 0;
    let stylesInjected = false;

    /**
     * Inject the shared layout stylesheet once (tags/tag-layout-styles.js
     * provides it), and start re-fitting cards when the window resizes.
     */
    function injectStyles() {
        if (stylesInjected || typeof api.buildStyles !== 'function' || !JE.core.ui?.injectCss) return;
        stylesInjected = true;
        JE.core.ui.injectCss('je-tag-layout', api.buildStyles());
        window.addEventListener('resize', refitOnResize, { passive: true });
    }

    let resizeQueued = false;
    /** How long a window size must hold before the page's CSS is asked about again (ms), and the timer that waits for it. */
    const RESIZE_SETTLE_MS = 250;
    /** @type {ReturnType<typeof setTimeout>|0} */
    let resizeSettle = 0;
    /** The window width the page's CSS was last asked about at. */
    let probedWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
    /** The window width cards were last re-fitted for, and whether the window was taller than wide. */
    let refitWidth = probedWidth;
    let refitTall = typeof window !== 'undefined' ? window.innerHeight >= window.innerWidth : false;

    /** Card sizes follow the window's width: re-fit every fitted card once per frame of resizing it (or of turning it). */
    function refitOnResize() {
        // The page's CSS may answer differently at this size (a media query crossed): asked again once the size holds.
        // (The width: a phone's address bar coming and going resizes the window on every scroll.)
        if (resizeSettle) clearTimeout(resizeSettle);
        resizeSettle = setTimeout(() => {
            resizeSettle = 0;
            if (window.innerWidth === probedWidth) return;
            probedWidth = window.innerWidth;
            queueReprobe();
        }, RESIZE_SETTLE_MS);
        // Tag sizes follow the window's width (vw units, media queries), its orientation and each card's own
        // size, not the window's height. A resize that changes the height alone refits nothing: a card whose
        // size did change is refitted by the size observer, and every card queued here would have its
        // whole-pixel nudges taken off for the fit (scheduleFit), on a phone each time the address bar comes
        // or goes.
        const tall = window.innerHeight >= window.innerWidth;
        if (window.innerWidth === refitWidth && tall === refitTall) return;
        if (resizeQueued) return;
        resizeQueued = true;
        requestAnimationFrame(() => {
            resizeQueued = false;
            refitWidth = window.innerWidth;
            refitTall = window.innerHeight >= window.innerWidth;
            for (const host of document.querySelectorAll('.je-tag-host')) {
                const ctrl = controllers.get(/** @type {HTMLElement} */ (host));
                if (!ctrl) continue;
                scheduleFit(ctrl);
            }
        });
    }

    /**
     * Normalised id of the item a card shows, from its data-id/data-itemid
     * attribute (what a virtualised list rewrites when it reuses a card; the
     * lazily set artwork URL is deliberately not used, it can name the series).
     * @param {HTMLElement} el
     * @returns {string}
     */
    function identityOf(el) {
        const holder = el.closest('[data-id]') || el.closest('[data-itemid]');
        const raw = holder?.getAttribute('data-id') || holder?.getAttribute('data-itemid') || '';
        return raw.replace(/-/g, '').toLowerCase();
    }

    /**
     * A card's shape from its markup alone: a large list row by its image
     * selector, an explicit data-je-shape (the settings panel's samples),
     * else Jellyfin's card shape class (overflowPortraitCard, backdropCard,
     * squareCard, …; square cards count as portrait). Null when the markup
     * doesn't say (the fitting pass then measures the image).
     * @param {Element|null} el - The host, render target or any element of the card.
     * @returns {string|null}
     */
    function shapeOfCard(el) {
        if (!el || typeof el.closest !== 'function') return null;
        if (el.closest('.listItemImage-large')) return 'list';
        // The host's marker describes output; only an ancestor may declare
        // an input shape (the preview samples). Never classify from stale output.
        const origin = el.classList.contains('je-tag-host') ? el.parentElement : el;
        const explicit = origin?.closest('[data-je-shape]:not(.je-tag-host)')?.getAttribute('data-je-shape');
        if (explicit === 'portrait' || SHAPES.includes(explicit || '')) return explicit;
        const card = el.closest('.card');
        if (!card) return null;
        for (const cls of card.classList) {
            if (PORTRAIT_CARD.test(cls)) return 'portrait';
            if (LANDSCAPE_CARD.test(cls)) return 'landscape';
        }
        return null;
    }

    /**
     * A card's shape from its image's rendered size: landscape when it is
     * clearly wider than tall, else portrait (squares included).
     * @param {number} width
     * @param {number} height
     * @returns {string}
     */
    function shapeOfSize(width, height) {
        return width > 0 && height > 0 && width / height > SHAPE_RATIO ? 'landscape' : 'portrait';
    }

    /**
     * The shape a card context resolves with: a controller's (portrait while
     * still unmeasured), an element's controller's or markup's, or a plain
     * item description's `shape`; portrait otherwise.
     * @param {CardController|HTMLElement|Object} cardContext
     * @returns {string}
     */
    function shapeOf(cardContext) {
        if (cardContext?.host && cardContext.groups) return cardContext.shape || 'portrait';
        if (cardContext?.nodeType === 1) {
            const el = /** @type {HTMLElement} */ (cardContext);
            const ctrl = controllers.get(findHost(el) || el);
            return ctrl?.shape || shapeOfCard(el) || 'portrait';
        }
        return SHAPES.includes(cardContext?.shape) ? cardContext.shape : 'portrait';
    }

    /**
     * Whether any look depends on the card shape: a shape look in the
     * settings, or a rule or lock that carries one. Without, every card
     * resolves as before shapes existed and nothing is measured.
     * @returns {boolean}
     */
    function shapesInUse() {
        const base = currentSettings();
        if (SHAPES.some((shape) => base.shapes[shape])) return true;
        const looks = currentLooks();
        return looks.rules.some((rule) => !!rule.shapes) || Array.from(looks.locks.values()).some((lock) => !!lock.shapes)
            || Array.from(looks.overrides.values()).some((look) => !!look.shapes);
    }

    /**
     * The .je-tag-host a render target already has, without creating one.
     * @param {HTMLElement} target
     * @returns {HTMLElement|null}
     */
    function findHost(target) {
        if (!target) return null;
        if (target.classList?.contains('je-tag-host')) return target;
        for (const child of target.children || []) {
            if (child.classList.contains('je-tag-host')) return /** @type {HTMLElement} */ (child);
        }
        return null;
    }

    /**
     * The .je-tag-host for a render target: the target itself when the
     * pipeline already gave it one, else a host created inside the target —
     * in .cardScalable before Jellyfin's hover overlay, or appended to a bare
     * image target (a list row image) the way overlays were before.
     * @param {HTMLElement} target - Render target from the tag pipeline.
     * @returns {HTMLElement|null}
     */
    function ensureHost(target) {
        const existing = findHost(target);
        if (existing || !target) return existing;
        const host = document.createElement('div');
        host.className = 'je-tag-host';
        const overlay = target.classList.contains('cardScalable')
            ? Array.from(target.children).find((c) => c.classList.contains('cardOverlayContainer')) || null
            : null;
        target.insertBefore(host, overlay);
        return host;
    }

    /**
     * Where a caption outlet goes for a host: after .cardScalable, before the
     * first sibling that is (or holds) a .cardText — Modern and legacy cards
     * both put the title block there, directly or in a .cardFooter. Null for
     * topologies without one (list rows, bare images, cards without titles).
     * @param {HTMLElement} host
     * @returns {{parent: HTMLElement, before: HTMLElement}|null}
     */
    function captionAnchor(host) {
        const scalable = host.closest('.cardScalable');
        const box = scalable?.parentElement;
        if (!scalable || !box || !box.classList.contains('cardBox')) return null;
        for (let next = scalable.nextElementSibling; next; next = next.nextElementSibling) {
            if (next.classList.contains('je-tag-caption')) continue;
            if (next.classList.contains('cardText') || next.querySelector('.cardText')) {
                return { parent: box, before: /** @type {HTMLElement} */ (next) };
            }
        }
        return null;
    }

    /**
     * Whether the card sits in a context that never shows tags (detail-page
     * poster, cast, dialogs, admin pages): no caption space is reserved there.
     * @param {HTMLElement} host
     * @returns {boolean}
     */
    function isIgnoredContext(host) {
        const check = JE.core.tagRenderer?.isIgnoredContext;
        return typeof check === 'function' ? check(host) : false;
    }

    /**
     * The controller for a render target, created on demand. A controller
     * whose card now shows another item (a reused virtualised card) is
     * cleared first, so the previous item's groups never linger.
     * @param {HTMLElement} target
     * @param {boolean} create
     * @returns {CardController|null}
     */
    function controllerFor(target, create) {
        const host = create ? ensureHost(target) : findHost(target);
        if (!host) return null;
        let ctrl = controllers.get(host) || null;
        const itemId = identityOf(host);
        if (ctrl && ctrl.itemId !== itemId) {
            forget(ctrl);
            ctrl = null;
        }
        if (!ctrl && create) {
            injectStyles();
            ctrl = { host, itemId, groups: new Map(), nodes: new Map(), outlet: null, pill: null, layout: null, seq: 0, moreTip: null, described: null, lookKey: '', shape: shapeOfCard(host), layered: new Set(), kinds: '', flowKinds: '' };
            controllers.set(host, ctrl);
        }
        return ctrl;
    }

    /**
     * What is known about the item a card (or a plain description of an
     * item) shows, for matching rules and locks: the card's type
     * (data-type, which can differ from the fetched item's when an episode
     * card shows series artwork) and the item data the pipeline passed to
     * setCardContext() — ignored once the card shows another item.
     * @param {CardController|HTMLElement|Object} cardContext
     * @returns {Object} CardFacts (core/tag-look.js)
     */
    function cardFacts(cardContext) {
        const look = JE.core.tagLook;
        const el = cardContext?.host || (cardContext?.nodeType === 1 ? cardContext : null);
        if (!el) return look.factsFrom(cardContext, { itemId: cardContext?.itemId, cardType: cardContext?.cardType || null });
        const cardId = cardContext.host ? cardContext.itemId : identityOf(el);
        const data = contextOf(cardData, el);
        const usable = data && (!data.cardId || data.cardId === cardId);
        const cardType = el.closest('[data-type]')?.getAttribute('data-type') || null;
        return look.factsFrom(usable ? data.entry : null, { itemId: usable ? data.itemId : '', cardId, cardType });
    }

    /**
     * A per-card record kept for a render target or its host: the pipeline
     * may hand over the target before the host inside it exists.
     * @template T
     * @param {WeakMap<HTMLElement, T>} map
     * @param {HTMLElement} el - Host or render target.
     * @returns {T|undefined}
     */
    function contextOf(map, el) {
        return map.get(el) || (el.parentElement ? map.get(el.parentElement) : undefined);
    }

    /**
     * Whether some rule or lock could give this card another look once its
     * item data (library, genres, rating, series) is known. Without rules
     * and locks, or with type-only rules on a typed card, it cannot.
     * @param {string|null} cardType - The card's data-type.
     * @returns {boolean}
     */
    function needsCardData(cardType) {
        const looks = currentLooks();
        const perItem = looks.locks.size + looks.overrides.size;
        if (!looks.rules.length && !perItem) return false;
        if (!cardType) return true;
        if (looks.rules.some((rule) => rule.enabled && rule.when.some((cond) => cond.field !== 'type'))) return true;
        // A season or episode inherits its series' lock or item look: the series id comes with the data.
        return perItem > 0 && (cardType === 'Season' || cardType === 'Episode');
    }

    /**
     * Whether a card's tags wait for its item data (see awaitCardContext).
     * @param {HTMLElement} host
     * @returns {boolean}
     */
    function isAwaiting(host) {
        const rec = contextOf(awaitingData, host);
        return !!rec && rec.cardId === identityOf(host);
    }

    /**
     * The look decision for one card, and the only place it is made:
     * the user's lock on the item (or, for a season or episode, on its
     * series) → the administrator's item look for it (or its series) → the
     * first enabled rule whose conditions all hold → the look of the card's
     * shape (landscape cards, list rows) → the user's default layout and
     * density. A lock, item look or rule may carry its own per-shape looks,
     * laid over its look on cards of that shape. The item editor's sample
     * card (setPreviewLook) shows its draft look before any of them. With no
     * rules, locks, item looks and shape looks every card follows the user's
     * settings, exactly as before.
     * @param {CardController|HTMLElement|Object} cardContext - A card
     *   controller, a card element, or a plain item description
     *   ({ itemId, cardType, Type, Genres, OfficialRating, LibraryId, SeriesId, shape }).
     * @returns {TagLayoutSettings}
     */
    function resolveLayout(cardContext) {
        const base = currentSettings();
        const source = lookSource(cardContext);
        const shape = source.shape;
        if (source.lock) return lookSettings(base, withShape(source.lock, source.lock.shapes?.[shape]), source.source === 'lock' || !!source.lock.locked);
        if (source.rule) return lookSettings(base, withShape(source.rule, source.rule.shapes?.[shape]), false);
        if (source.source === 'shape') {
            return lookSettings(base, withShape({ layout: base.layout, density: base.density, slots: null, caps: null }, base.shapes[shape]), false);
        }
        return base;
    }

    /**
     * Where a card's look comes from: its lock, the first enabled rule that
     * matches (with its position in the user's rule list), its shape's look,
     * or the default. resolveLayout() decides through this, so a caller that
     * names the source (the settings panel's preview) always agrees with the
     * cards.
     * @param {CardController|HTMLElement|Object} cardContext - As for resolveLayout.
     * @returns {{source: 'preview'|'lock'|'override'|'rule'|'shape'|'default', lock: Object|null, rule: Object|null, index: number, shape: string}}
     *   lock is the lock, item look or preview look that decides; index is
     *   the rule's position in the list (-1 otherwise); shape is the card's shape.
     */
    function lookSource(cardContext) {
        const looks = currentLooks();
        const shape = shapeOf(cardContext);
        const el = cardContext?.host || (cardContext?.nodeType === 1 ? cardContext : null);
        const preview = el ? contextOf(previewLooks, el) : undefined;
        if (preview) return { source: 'preview', lock: preview, rule: null, index: -1, shape };
        const shaped = SHAPES.includes(shape) && !!currentSettings().shapes[shape];
        const none = { source: /** @type {'shape'|'default'} */ (shaped ? 'shape' : 'default'), lock: null, rule: null, index: -1, shape };
        if (!looks.rules.length && !looks.locks.size && !looks.overrides.size) return none;
        const facts = cardFacts(cardContext);
        const lock = JE.core.tagLook.findLock(looks.locks, facts);
        if (lock) return { source: 'lock', lock, rule: null, index: -1, shape };
        const override = JE.core.tagLook.findLock(looks.overrides, facts);
        if (override) return { source: 'override', lock: override, rule: null, index: -1, shape };
        const rule = JE.core.tagLook.firstMatch(looks.rules, facts);
        return rule ? { source: 'rule', lock: null, rule, index: looks.rules.indexOf(rule), shape } : none;
    }

    /** @type {WeakMap<HTMLElement, Object>} render target / host → the item editor's draft look */
    const previewLooks = new WeakMap();

    /**
     * Give one card (the item editor's sample) a draft look that wins over
     * every lock, item look and rule, or take it away (null), and re-present it.
     * @param {HTMLElement} target - Render target.
     * @param {Object|null} look - A lock document ({ layout, density, slots,
     *   caps, tagScale, tagGap, edge, locked }), or null.
     */
    function setPreviewLook(target, look) {
        if (!target) return;
        if (look) previewLooks.set(target, look);
        else previewLooks.delete(target);
        refreshPresentation(target);
    }

    /**
     * The identity of the item a card shows (its data-id), to capture when
     * the card's item data is requested and hand back with setCardContext.
     * Cards without this DOM identity can still use the artwork URL for a
     * pipeline lookup; an episode's borrowed poster never overrides its id.
     * @param {HTMLElement} target - Render target.
     * @returns {string}
     */
    function cardIdentity(target) {
        return target ? identityOf(findHost(target) || target) : '';
    }

    /**
     * Record what the item data says about a card (type, genres, rating,
     * library, series) so rules can match it, and re-present the card if its
     * look changes. The pipeline calls this before rendering a card from a
     * server-cache entry, remembered item data or a fetched item. Data for a
     * card that shows another item by now (a reused virtualised card) is
     * dropped.
     * @param {HTMLElement} target - Render target.
     * @param {Object} entry - Tag-cache entry or /tag-data item.
     * @param {string} itemId - The id the pipeline resolved for the card.
     * @param {string} [cardId] - cardIdentity() when the data was requested;
     *   omitted, the card's identity now.
     * @returns {boolean} False when the data was dropped.
     */
    function setCardContext(target, entry, itemId, cardId) {
        if (!target || !entry) return false;
        const host = findHost(target) || target;
        const current = identityOf(host);
        if (cardId !== undefined && cardId !== null && cardId !== current) return false;
        cardData.set(host, { entry, itemId, cardId: current });
        const waited = endAwait(host);
        const ctrl = controllers.get(host);
        if (!ctrl || !ctrl.host.isConnected || !ctrl.groups.size) return true;
        const looks = currentLooks();
        if (waited || ((looks.rules.length || looks.locks.size) && resolveLayout(ctrl).lookKey !== ctrl.lookKey)) presentAll(ctrl);
        return true;
    }

    /**
     * Hold a card's tags back until its item data arrives (setCardContext)
     * when a rule or lock could change its look, so its chips don't land in
     * the default look first and then move. Caption space follows the
     * default meanwhile. The pipeline calls this for a card it has no item
     * data for yet and then fetches the data.
     * @param {HTMLElement} target - Render target.
     * @param {string} cardId - cardIdentity() of the card.
     * @param {string|null} cardType - The card's data-type.
     * @returns {{cardId: string, generation: number}|false} Token for this hold, or false when no data is needed.
     */
    function awaitCardContext(target, cardId, cardType) {
        if (!target || !needsCardData(cardType)) return false;
        const host = findHost(target) || target;
        endAwait(host);
        const token = { cardId, generation: ++waitGeneration };
        const timer = setTimeout(() => releaseCardContext(target, token), AWAIT_CONTEXT_MS);
        awaitingData.set(host, { cardId, timer, token });
        return token;
    }

    /**
     * Stop a card waiting.
     * @param {HTMLElement} el - Host or render target the wait was recorded on.
     * @returns {boolean} Whether it was waiting.
     */
    function endAwait(el) {
        let waited = false;
        for (const key of [el, el.parentElement]) {
            const rec = key ? awaitingData.get(key) : undefined;
            if (!rec) continue;
            clearTimeout(rec.timer);
            awaitingData.delete(key);
            waited = true;
        }
        return waited;
    }

    /**
     * Show a waiting card's tags in the look known without its item data
     * (the fetch failed or returned nothing for it). No-op for other cards.
     * @param {HTMLElement} target - Render target.
     * @param {{cardId: string, generation: number}} token - The hold being released.
     */
    function releaseCardContext(target, token) {
        if (!target) return;
        const host = findHost(target) || target;
        const rec = contextOf(awaitingData, host);
        if (!rec || rec.token !== token || token.cardId !== identityOf(host)) return;
        if (!endAwait(host)) return;
        const ctrl = controllers.get(host);
        if (!ctrl || !ctrl.groups.size) return;
        if (ctrl.host.isConnected) presentAll(ctrl);
        else {
            ctrl.pendingPresentation = true;
            if (pendingHosts && !pendingRef.has(ctrl.host)) {
                const ref = new WeakRef(ctrl.host);
                pendingHosts.add(ref);
                pendingRef.set(ctrl.host, ref);
            }
        }
    }

    /**
     * Finish a detached card's safety release when a scan sees it reattached.
     * @param {HTMLElement} target - Existing render target; never creates a host.
     */
    function resumePresentation(target) {
        const ctrl = target ? controllerFor(target, false) : null;
        if (ctrl?.pendingPresentation && ctrl.host.isConnected) presentAll(ctrl);
        // The status-tag painter let go of the card while it was off the page (tags/status-tag-backdrop.js).
        if (ctrl?.host.isConnected) JE.statusTagBackdrop?.resume?.(ctrl.host);
    }

    /**
     * Whether resumePresentation() has more to do on the page now than drop a
     * controller whose card shows another item by now: a card left waiting for
     * presentation while it was off the page, or one the status-tag painter
     * let go of then, is back on it. The tag pipeline then resumes every
     * scanned card, as each of its scans once did; otherwise only the cards in
     * what was added to the page since its last scan. True whenever that
     * cannot be told (no WeakRef, or a painter without the answer).
     * @returns {boolean}
     */
    function resumeDue() {
        if (!pendingHosts) return true;
        for (const ref of pendingHosts) {
            const host = ref.deref();
            // Collected, presented since, or its controller retired: nothing left to resume.
            if (!host || !controllers.get(host)?.pendingPresentation) {
                pendingHosts.delete(ref);
                if (host) pendingRef.delete(host);
                continue;
            }
            if (host.isConnected) return true;
        }
        const backdrop = JE.statusTagBackdrop;
        if (!backdrop) return false;
        return typeof backdrop.releasedBack === 'function' ? backdrop.releasedBack() !== false : true;
    }

    // ── Representations ────────────────────────────────────────────────

    /**
     * Shorter quality label from the shared vocabulary, retaining codec identity
     * and channels where specified by the table. Full density never calls this.
     * @param {string} label
     * @returns {string}
     */
    function compactQualityLabel(label) {
        const audio = /^(.*) (\d+\.\d+(?:\.\d+)?)$/.exec(label);
        const base = audio ? audio[1] : label;
        if (!Object.hasOwn(COMPACT_QUALITY, base)) return label;
        const [text, keepChannels] = COMPACT_QUALITY[base];
        return text + (audio && keepChannels ? ` ${audio[2]}` : '');
    }

    // Community, critic and user-review rating chips by their class (named sources carry data-je-rating-source).
    const RATING_CHIP_LABELS = [['rating-tag-tmdb', 'community'], ['rating-tag-critic', 'critic'], ['rating-tag-userreview', 'userReview']];

    /**
     * Whether a chip is hidden (Hidden tags, JE.core.tagHidden): its Tag Styles label, read from the
     * attributes the colours match it by, is on its group's list. Languages and logos are dropped by their
     * renderers before their grouping and limit; a language chip is checked here only for its kind.
     * @param {string} group
     * @param {HTMLElement} chip - A child of the group's display copy.
     * @returns {boolean}
     */
    function isHiddenChip(group, chip) {
        const H = JE.core.tagHidden;
        if (!H?.any(group)) return false;
        switch (group) {
            case 'quality': return H.hides(group, chip.dataset.quality);
            case 'genre': return H.hides(group, chip.dataset.jeGenre);
            case 'status': return H.hides(group, chip.dataset.jeStatus);
            case 'awards': return H.hides(group, chip.dataset.jeAward);
            case 'custom': return H.hides(group, chip.dataset.jeCustom);
            case 'logos': return H.hides(group, chip.dataset.jeLogoStyle);
            case 'ageRating': return H.hidesAgeRating(chip.querySelector('[rating]')?.getAttribute('rating') ?? chip.getAttribute('rating'));
            case 'rating': {
                const own = chip.dataset.jeRatingSource || chip.querySelector('[data-je-rating-source]')?.getAttribute('data-je-rating-source');
                const label = own || RATING_CHIP_LABELS.find(([cls]) => chip.classList.contains(cls))?.[1];
                return H.hides(group, label);
            }
            case 'language': {
                const kind = chip.dataset.jeLanguage;
                if (kind === 'subtitles') return H.hides(group, 'subtitles');
                if (kind === 'countBadge') return H.hides(group, 'countBadge') || H.hides(group, chip.dataset.jeLanguageLabel);
                return false;
            }
            default: return false;
        }
    }

    /**
     * Apply density and the cap to a group copy in place: compact shortens
     * quality and status labels and drops the critic chip next to a community score;
     * the cap then keeps the first N chips.
     * @param {string} group
     * @param {HTMLElement} node
     * @param {TagLayoutSettings} conf
     */
    function applyDensityAndCap(group, node, conf) {
        // Hidden tags leave first, so the next chips take their places within the limit.
        for (const chip of Array.from(node.children)) {
            if (isHiddenChip(group, /** @type {HTMLElement} */ (chip))) chip.remove();
        }
        if (conf.density === 'compact') {
            if (group === 'quality') {
                for (const chip of node.querySelectorAll('.quality-overlay-label')) {
                    const text = chip.textContent || '';
                    const short = chip.dataset.jeCompact || compactQualityLabel(text);
                    if (short !== text) chip.textContent = short;
                }
            } else if (group === 'rating') {
                for (const chip of node.querySelectorAll('.rating-tag--source')) chip.dataset.jeRatingCompact = '1';
                // Legacy Community/Critic chips retain their historical compact density.
                if (node.querySelector('.rating-tag-tmdb')) node.querySelector('.rating-tag-critic')?.remove();
            } else if (group === 'status') {
                // Status badges carry their own short label ("Season Premiere" → "Premiere").
                for (const chip of node.querySelectorAll('[data-je-compact]')) {
                    chip.textContent = /** @type {HTMLElement} */ (chip).dataset.jeCompact || chip.textContent;
                }
            }
        }
        applyTextOverrides(group, node);
        if (group === 'quality') applyQualityImages(node);
        const cap = conf.caps[group];
        if (cap > 0) {
            while (node.children.length > cap) node.lastElementChild?.remove();
        }
    }

    /**
     * Tag text (JE.core.tagText): chips whose Tag Styles label has a text from the administrator show it
     * instead of their own, in every density. Quality, genre, status and awards chips only.
     * @param {string} group
     * @param {HTMLElement} node - A group display copy.
     */
    function applyTextOverrides(group, node) {
        const T = JE.core.tagText;
        if (!T) return;
        for (const chip of /** @type {HTMLElement[]} */ (Array.from(node.children))) {
            let target = null;
            let text = null;
            if (group === 'quality') {
                text = T.of(group, chip.dataset.quality);
                target = chip;
            } else if (group === 'genre') {
                text = T.of(group, chip.dataset.jeGenre);
                target = chip.querySelector('.genre-text');
            } else if (group === 'status') {
                text = T.of(group, chip.dataset.jeStatus);
                target = chip;
                delete chip.dataset.jeCompact;
            } else if (group === 'awards') {
                text = T.of(group, chip.dataset.jeAward);
                target = chip.lastElementChild;
            }
            if (text && target) target.textContent = text;
        }
    }

    /** Widest quality tag image, as a multiple of its height (QualityTagImageStore.MaxAspect, native posters). */
    const QUALITY_IMAGE_MAX_ASPECT = 5;

    /** @type {boolean|null} Whether the browser sizes a box from its height through aspect-ratio (read once). */
    let qualityImageBoxSupported = null;

    /**
     * Whether a quality image chip can keep the text chip's own box (aspect-ratio and vertical writing modes).
     * Older browsers draw the image in the chip's place at an approximate height instead.
     * @returns {boolean}
     */
    function qualityImageBox() {
        if (qualityImageBoxSupported === null) {
            const css = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' ? CSS : null;
            qualityImageBoxSupported = !!css && css.supports('aspect-ratio', '2 / 1') && css.supports('writing-mode', 'vertical-lr');
        }
        return qualityImageBoxSupported;
    }

    /** Inline paint an image chip sets, important so it wins over Tag Styles and custom CSS colours. */
    const QUALITY_IMAGE_PAINT = ['background-color', 'background-image', 'background-size', 'background-position', 'background-repeat', 'background-origin', 'background-clip', 'border-color', 'box-shadow', 'outline', 'aspect-ratio'];

    /**
     * Quality tag images (JE.core.tagImages, #958): a quality chip whose Tag Styles label has an image from the
     * administrator shows the image instead of its text, in every density. The chip keeps its text, padding and
     * border, so its box is exactly as tall as the text chips beside it in every layout, look and tag size: the
     * text sits in a zero-width line that sets the height, the chip takes the image's width from that height
     * (aspect-ratio, measured along the chip's vertical inline axis) and the image paints its whole border box.
     * The text stays readable by dots, the summary pill, tooltips and screen readers.
     * @param {HTMLElement} node - A quality group display copy.
     */
    function applyQualityImages(node) {
        const I = JE.core.tagImages;
        if (!I || !JE.pluginConfig?.QualityTagImages) return;
        const boxed = qualityImageBox();
        for (const chip of /** @type {HTMLElement[]} */ (Array.from(node.children))) {
            if (!chip.classList.contains('quality-overlay-label')) continue;
            const image = I.of(chip.dataset.quality);
            if (!image) continue;
            const text = chip.textContent || '';
            const img = document.createElement('img');
            img.className = 'je-quality-image';
            img.src = image.src;
            img.width = image.width;
            img.height = image.height;
            img.alt = '';
            img.decoding = 'async';
            img.draggable = false;
            // An image that no longer loads (removed since this page read the configuration) gives the text back.
            img.onerror = () => {
                chip.classList.remove('je-quality-image-chip', 'je-quality-image-box');
                for (const prop of [...QUALITY_IMAGE_PAINT, 'background', 'border', 'padding']) chip.style.removeProperty(prop);
                chip.textContent = text;
            };
            const label = document.createElement('span');
            label.className = 'je-quality-image-text';
            label.textContent = text;
            chip.replaceChildren(img, label);
            chip.classList.add('je-quality-image-chip');
            if (boxed) {
                // The <img> stays hidden in the chip: it loads the file once (the background reuses it) and
                // reports a failed load. Paint covers the border box, so a transparent border still counts.
                const ratio = Math.min(image.width / image.height, QUALITY_IMAGE_MAX_ASPECT);
                // The box has the image's own shape, so filling it hides the pixel `contain` can leave open at an
                // edge when the box is not a whole number of pixels. Only an image wider than the limit is fitted.
                const size = image.width / image.height > QUALITY_IMAGE_MAX_ASPECT ? 'contain' : '100% 100%';
                chip.classList.add('je-quality-image-box');
                const url = `url("${String(image.src).replace(/["\\\n\r]/g, (c) => encodeURIComponent(c))}")`;
                for (const [prop, value] of [['background-color', 'transparent'], ['background-image', url], ['background-size', size],
                    ['background-position', 'center'], ['background-repeat', 'no-repeat'], ['background-origin', 'border-box'],
                    ['background-clip', 'border-box'], ['border-color', 'transparent'], ['box-shadow', 'none'], ['outline', 'none'],
                    ['aspect-ratio', `${Math.round(ratio * 10000) / 10000} / 1`]]) {
                    chip.style.setProperty(prop, value, 'important');
                }
            } else {
                for (const [prop, value] of [['background', 'none'], ['border', '0'], ['box-shadow', 'none'], ['padding', '0'], ['outline', 'none']]) {
                    chip.style.setProperty(prop, value, 'important');
                }
            }
            if (!chip.title) chip.title = text;
        }
    }

    /**
     * A display copy of a group's master wrapper (the master itself never
     * enters the DOM, so later re-presentations start from the full facts).
     * @param {string} group
     * @param {HTMLElement} master
     * @param {TagLayoutSettings} conf
     * @param {HTMLElement} [host] - Card host for native language/Awards chip links.
     * @returns {HTMLElement}
     */
    function buildChips(group, master, conf, host) {
        const node = /** @type {HTMLElement} */ (master.cloneNode(true));
        node.dataset.jeGroup = group;
        // Event handler properties are not cloned: a flag whose country is
        // missing from the flag set still removes itself.
        for (const img of node.querySelectorAll('img')) img.onerror = () => img.remove();
        applyDensityAndCap(group, node, conf);
        if ((group === 'language' || group === 'awards') && host) {
            const link = cardLinkOf(host);
            if (link?.matches('a[href]') && !link.contains(host)) {
                for (const chip of Array.from(node.children)) {
                    const anchor = document.createElement('a');
                    anchor.className = group === 'language' ? 'language-link' : 'awards-link';
                    anchor.href = link.getAttribute('href');
                    anchor.title = chip.getAttribute('title') || '';
                    // Mouse/touch only: keyboard focus stays on the poster's own link.
                    anchor.setAttribute('tabindex', '-1');
                    for (const attr of ['target', 'rel']) {
                        if (link.hasAttribute(attr)) anchor.setAttribute(attr, link.getAttribute(attr));
                    }
                    chip.replaceWith(anchor);
                    anchor.appendChild(chip);
                }
            }
        }
        return node;
    }

    /**
     * Quality dots for the minimal layout: one coloured dot per (capped)
     * quality chip, with one combined accessible label for the set.
     * @param {HTMLElement} master
     * @param {TagLayoutSettings} conf
     * @returns {HTMLElement|null}
     */
    function buildDots(master, conf) {
        const copy = buildChips('quality', master, { ...conf, density: 'full' });
        const labels = [];
        const dots = document.createElement('div');
        dots.className = 'je-tag-dots';
        dots.dataset.jeGroup = 'quality';
        for (const chip of Array.from(copy.children)) {
            const label = chip.textContent || '';
            const kind = DOT_KIND.find(([cls]) => chip.classList.contains(cls))?.[1] || 'codec';
            const dot = document.createElement('span');
            dot.className = 'je-tag-dot';
            dot.dataset.jeDot = kind;
            dot.title = label;
            dot.setAttribute('aria-hidden', 'true');
            dots.appendChild(dot);
            labels.push(label);
        }
        if (labels.length === 0) return null;
        dots.setAttribute('role', 'img');
        dots.setAttribute('aria-label', labels.join(', '));
        dots.title = labels.join(' · ');
        return dots;
    }

    /**
     * The one short fact a group contributes to the summary pill, or null.
     * @param {string} group
     * @param {HTMLElement} master - The group's capped display copy (buildChips).
     * @returns {{text: string, title?: string, glyph?: string, flag?: HTMLElement}|null}
     */
    function pillFact(group, master) {
        switch (group) {
            case 'quality': {
                const labels = Array.from(master.querySelectorAll('.quality-overlay-label'));
                const resolution = labels.find((l) => l.classList.contains('resolution'))?.textContent || '';
                const range = labels.map((l) => /** @type {HTMLElement} */ (l).dataset.quality || '').find((q) => DYNAMIC_RANGE.includes(q)) || '';
                const text = [resolution, range ? compactQualityLabel(range) : ''].filter(Boolean).join(' ')
                    || labels[0]?.textContent || '';
                return text ? { text } : null;
            }
            case 'rating': {
                const source = master.querySelector('.rating-tag--source');
                if (source) return { text: source.getAttribute('aria-label') || source.textContent };
                const community = master.querySelector('.rating-tag-tmdb .rating-text')?.textContent;
                if (community) return { text: community, glyph: '★' };
                const critic = master.querySelector('.rating-tag-critic .rating-text')?.textContent;
                if (critic) return { text: critic };
                const review = master.querySelector('.je-userreview-tag .rating-text')?.textContent;
                return review ? { text: review, glyph: '♥' } : null;
            }
            case 'awards': {
                const chip = master.firstElementChild;
                return chip ? { text: chip.textContent, title: chip.title } : null;
            }
            case 'status':
            case 'ageRating': {
                const text = (master.firstElementChild?.textContent || '').trim();
                return text ? { text } : null;
            }
            case 'language': {
                const first = master.firstElementChild;
                if (first?.classList.contains('language-code') || first?.classList.contains('language-count-badge')) {
                    const copy = /** @type {HTMLElement} */ (first.cloneNode(true));
                    const marker = copy.querySelector('.language-cc');
                    const glyph = marker?.textContent || undefined;
                    marker?.remove();
                    return { text: (copy.textContent || '').trim(), glyph, title: first.getAttribute('title') || undefined };
                }
                const img = first?.matches('img') ? first : first?.querySelector('img');
                if (!img) return null;
                const flag = /** @type {HTMLElement} */ (img.cloneNode(true));
                flag.className = 'je-tag-pill-flag';
                /** @type {HTMLImageElement} */ (flag).onerror = () => flag.remove();
                return { text: img.getAttribute('alt') || '', title: first?.getAttribute('title') || undefined,
                    glyph: first?.querySelector('.language-cc')?.textContent || undefined, flag };
            }
            case 'genre': {
                const text = master.querySelector('.genre-tag')?.getAttribute('title') || '';
                return text ? { text } : null;
            }
            case 'logos': {
                const text = master.querySelector('.je-logo-chip')?.getAttribute('title') || '';
                return text ? { text } : null;
            }
            case 'custom': {
                // The label alone: the chip's icon is a ligature word, not text.
                const text = /** @type {HTMLElement|null} */ (master.firstElementChild)?.dataset.jeCustom || '';
                return text ? { text } : null;
            }
            default:
                return null;
        }
    }

    /**
     * Priority of a group on a card: its index in the configured order, or
     * its arrival on the card (legacy corners documents).
     * @param {CardController} ctrl
     * @param {TagLayoutSettings} conf
     * @param {string} group
     * @returns {number}
     */
    function rankOf(ctrl, conf, group) {
        if (conf.order) return conf.order.indexOf(group);
        return ctrl.groups.get(group)?.seq ?? Number.MAX_SAFE_INTEGER;
    }

    /**
     * The element a slot's representations go into, created on demand.
     * @param {CardController} ctrl
     * @param {string} slot
     * @returns {HTMLElement}
     */
    function slotElement(ctrl, slot) {
        if (slot === 'caption') return /** @type {HTMLElement} */ (ensureOutlet(ctrl));
        for (const child of ctrl.host.children) {
            if (child.classList.contains('je-tag-slot') && /** @type {HTMLElement} */ (child).dataset.jeSlot === slot) {
                return /** @type {HTMLElement} */ (child);
            }
        }
        const el = document.createElement('div');
        el.className = 'je-tag-slot';
        el.dataset.jeSlot = slot;
        // Slots keep one order in the host (also the reading order), whichever group arrived first:
        // turning a group off and on again leaves the card exactly as it was.
        const rank = SLOT_ORDER.indexOf(slot);
        const children = Array.from(ctrl.host.children);
        const isSlot = (child) => child.classList.contains('je-tag-slot');
        let next = children.find((child) => isSlot(child) && SLOT_ORDER.indexOf(/** @type {HTMLElement} */ (child).dataset.jeSlot || '') > rank);
        if (!next) {
            // After the last slot (any other child, such as the "+N" tooltip, stays after the slots).
            let last = -1;
            children.forEach((child, i) => { if (isSlot(child)) last = i; });
            next = last >= 0 ? children[last + 1] : undefined;
        }
        if (next) ctrl.host.insertBefore(el, next); else ctrl.host.appendChild(el);
        return el;
    }

    /**
     * Reserve (or return) the card's caption outlet. Null when the card has
     * no supported topology for one.
     * @param {CardController} ctrl
     * @returns {HTMLElement|null}
     */
    function ensureOutlet(ctrl) {
        if (ctrl.outlet && ctrl.outlet.isConnected) return ctrl.outlet;
        const anchor = captionAnchor(ctrl.host);
        if (!anchor) return null;
        // An outlet left by a previous host of the same card (Jellyfin rebuilt
        // the image block) is reused rather than stacked.
        let outlet = Array.from(anchor.parent.children).find((c) => c.classList.contains('je-tag-caption')) || null;
        if (!outlet) {
            outlet = document.createElement('div');
            outlet.className = 'je-tag-slot je-tag-caption';
            outlet.dataset.jeSlot = 'caption';
            anchor.parent.insertBefore(outlet, anchor.before);
        }
        outlet.dataset.jeOwner = String(++outletSeq);
        outlet.replaceChildren();
        ctrl.outlet = /** @type {HTMLElement} */ (outlet);
        return ctrl.outlet;
    }

    /**
     * Whether a card keeps a caption strip: its look reserves one (a switched-on group goes in
     * the strip) and at least one such group shows on this card's type and home row
     * ("Where to show"), so a card whose caption groups are all switched off for it has none.
     * @param {TagLayoutSettings} conf
     * @param {Element} el - The card's host or render target.
     * @returns {boolean}
     */
    function reservesCaption(conf, el) {
        if (!conf.reserveCaption) return false;
        const scopes = JE.core.tagScopes;
        if (!scopes) return true;
        return DEFAULT_ORDER.some((g) => conf.slots[g] === 'caption' && !!JE.currentSettings?.[ENABLED_SETTING[g]] && !scopes.excludes(g, el));
    }

    /**
     * Insert a representation into a slot at its priority position.
     * @param {CardController} ctrl
     * @param {TagLayoutSettings} conf
     * @param {HTMLElement} slotEl
     * @param {HTMLElement} node - Carries data-je-group.
     */
    function placeSorted(ctrl, conf, slotEl, node) {
        const rank = rankOf(ctrl, conf, node.dataset.jeGroup || '');
        let before = null;
        for (const sibling of slotEl.children) {
            const group = /** @type {HTMLElement} */ (sibling).dataset.jeGroup;
            if (group && rankOf(ctrl, conf, group) > rank) { before = sibling; break; }
        }
        // The "+N" overflow chip stays last.
        slotEl.insertBefore(node, before || moreChipOf(slotEl));
    }

    /**
     * Remove a group's representations, and any slot left empty (the
     * caption outlet stays: it is the card's reserved space).
     * @param {CardController} ctrl
     * @param {string} group
     */
    function removeNodes(ctrl, group) {
        const nodes = ctrl.nodes.get(group);
        if (!nodes) return;
        ctrl.nodes.delete(group);
        for (const node of nodes) {
            const slot = node.parentElement;
            node.remove();
            if (slot && slot !== ctrl.outlet && slot.classList.contains('je-tag-slot') && !holdsGroups(slot)) slot.remove();
        }
    }

    /**
     * The slot a group is actually shown in on this card: caption groups
     * fall back to the poster slot where no caption outlet fits.
     * @param {CardController} ctrl
     * @param {TagLayoutSettings} conf
     * @param {string} group
     * @returns {string}
     */
    function effectiveSlot(ctrl, conf, group) {
        const slot = conf.slots[group] || 'off';
        if (slot === 'caption' && !ensureOutlet(ctrl)) return 'poster';
        return slot;
    }

    /**
     * Rebuild the summary pill from the card's pill groups in priority order.
     * @param {CardController} ctrl
     * @param {TagLayoutSettings} conf
     */
    function refreshPill(ctrl, conf) {
        if (ctrl.pill) {
            const slot = ctrl.pill.parentElement;
            ctrl.pill.remove();
            if (slot && slot.children.length === 0) slot.remove();
            ctrl.pill = null;
        }
        if (conf.layout !== 'summary') return;
        const groups = Array.from(ctrl.groups.keys())
            .filter((g) => conf.slots[g] === 'pill')
            .sort((a, b) => rankOf(ctrl, conf, a) - rankOf(ctrl, conf, b));
        const facts = [];
        for (const group of groups) {
            // From the same capped, density-adjusted copy the chips show, so
            // the pill never names a chip the caps or density left out.
            const shown = buildChips(group, /** @type {HTMLElement} */ (ctrl.groups.get(group)?.master), conf);
            const fact = pillFact(group, shown);
            if (fact) facts.push({ group, ...fact });
            if (facts.length >= PILL_MAX_FACTS) break;
        }
        if (facts.length === 0) return;
        const link = facts.some(f => f.group === 'language' || f.group === 'awards') ? cardLinkOf(ctrl.host) : null;
        const pill = document.createElement(link?.matches('a[href]') && !link.contains(ctrl.host) ? 'a' : 'div');
        if (pill.tagName === 'A') {
            pill.setAttribute('href', link.getAttribute('href'));
            pill.setAttribute('tabindex', '-1');
            for (const attr of ['target', 'rel']) {
                if (link.hasAttribute(attr)) pill.setAttribute(attr, link.getAttribute(attr));
            }
        }
        pill.className = 'je-tag-pill';
        const spoken = [];
        facts.forEach((fact, i) => {
            if (i > 0) {
                const sep = document.createElement('span');
                sep.className = 'je-tag-pill-sep';
                sep.setAttribute('aria-hidden', 'true');
                sep.textContent = '·';
                pill.appendChild(sep);
            }
            const span = document.createElement('span');
            span.className = 'je-tag-pill-fact';
            span.dataset.jeGroup = fact.group;
            if (fact.title) span.title = fact.title;
            if (fact.glyph) {
                const glyph = document.createElement('span');
                glyph.className = fact.group === 'language' ? 'language-cc' : 'je-tag-pill-glyph';
                glyph.setAttribute('aria-hidden', 'true');
                glyph.textContent = fact.glyph;
                span.append(glyph, ' ');
            }
            if (fact.flag) {
                span.appendChild(fact.flag);
            } else {
                span.append(fact.text);
            }
            pill.appendChild(span);
            spoken.push(fact.title || fact.text);
        });
        pill.title = spoken.join(' · ');
        pill.setAttribute('aria-label', spoken.join(', '));
        slotElement(ctrl, 'pill').appendChild(pill);
        ctrl.pill = pill;
    }

    /**
     * Place one group's representations for the card's layout.
     * @param {CardController} ctrl
     * @param {TagLayoutSettings} conf
     * @param {string} group
     */
    function presentGroup(ctrl, conf, group) {
        removeNodes(ctrl, group);
        const rec = ctrl.groups.get(group);
        if (!rec) return;
        const slot = effectiveSlot(ctrl, conf, group);
        if (slot === 'off') return;
        /** @type {HTMLElement[]} */
        const nodes = [];
        if (slot === 'dots') {
            const dots = buildDots(rec.master, conf);
            if (dots) { placeSorted(ctrl, conf, slotElement(ctrl, 'dots'), dots); nodes.push(dots); }
        } else if (slot !== 'pill') {
            const chips = buildChips(group, rec.master, slot === 'hover' || (conf.layout === 'bands' && ctrl.narrow) ? revealSettings(conf) : conf, ctrl.host);
            if (conf.layout === 'corners') chips.dataset.jeCorner = SLOT_TO_POSITION[slot];
            // The original web rule for settings saved before layouts: only a
            // container set to exactly top-right clears the played indicator.
            if (conf.layout === 'corners' && conf.legacy && conf.indicatorGap.has(group)) chips.dataset.jeIndicatorGap = '1';
            if (chips.children.length > 0) { placeSorted(ctrl, conf, slotElement(ctrl, slot), chips); nodes.push(chips); }
        }
        // Summaries (pill, dots, corner score) keep their full chips for the
        // hover/focus scrim of the summary and minimal layouts.
        if (SUMMARY_SLOTS.has(slot) && (conf.layout === 'summary' || conf.layout === 'minimal')) {
            const full = buildChips(group, rec.master, revealSettings(conf), ctrl.host);
            if (full.children.length > 0) { placeSorted(ctrl, conf, slotElement(ctrl, 'hover'), full); nodes.push(full); }
        }
        ctrl.nodes.set(group, nodes);
    }

    /**
     * Mark a corners card whose shown groups include one set to exactly
     * top-right, so the layout stylesheet moves its top-right stack below
     * Jellyfin's played / unplayed-count indicator (the Native Poster Tags
     * rule). Settings saved before layouts mark that group's container
     * instead (presentGroup), as the web always did.
     * @param {CardController} ctrl
     * @param {TagLayoutSettings} conf
     */
    function syncIndicatorGap(ctrl, conf) {
        const on = conf.layout === 'corners' && !conf.legacy
            && Array.from(ctrl.groups.keys()).some((g) => conf.indicatorGap.has(g) && (ctrl.nodes.get(g)?.length || 0) > 0);
        if (on) ctrl.host.dataset.jeIndicatorGap = '1';
        else delete ctrl.host.dataset.jeIndicatorGap;
    }

    /** @type {boolean|null} whether this browser has what the flow rules are written with (asked once) */
    let flowSupport = null;

    /**
     * Whether the browser supports everything the resting flow rules use: a
     * size container and its cqh unit, and `overflow: clip`. Without any of
     * them cards keep the positioned layout.
     * @returns {boolean}
     */
    function flowSupported() {
        if (flowSupport === null) {
            const css = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' ? CSS : null;
            flowSupport = !!css && css.supports('container-type', 'size') && css.supports('max-height', '1cqh') && css.supports('overflow', 'clip');
        }
        return flowSupport;
    }

    /**
     * Whether the page's own CSS leaves resting flow on: `:root {
     * --je-tag-flow: off; }` keeps every card positioned. Read from the root
     * once and kept until what is known of the page's CSS is next forgotten
     * (forgetPageCss).
     * @returns {boolean}
     */
    function flowAllowedByPage() {
        if (flowAllowed === null) {
            let value = '';
            try { value = getComputedStyle(document.documentElement).getPropertyValue('--je-tag-flow'); } catch { value = ''; }
            flowAllowed = String(value || '').trim().toLowerCase() !== 'off';
        }
        return flowAllowed;
    }

    /** @type {boolean|null} whether genre names float beside their icons, as the stylesheet has them (genreNamesFloat) */
    let namesFloat = null;

    /**
     * Whether genre names float out of their icons (the stylesheet's absolute
     * position), read from the first name a card shows and kept until what is
     * known of the page's CSS is next forgotten. Custom CSS can show them
     * inline instead (`position: static`, the documented recipe): they are
     * then part of the resting card and cannot be left out of it.
     * @param {HTMLElement} host - A host holding at least one genre name.
     * @returns {boolean}
     */
    function genreNamesFloat(host) {
        if (namesFloat === null) {
            const name = host.querySelector('.genre-tag > .genre-text');
            if (!name) return true;
            let position = '';
            try { position = getComputedStyle(name).position; } catch { position = ''; }
            namesFloat = position !== 'static' && position !== 'relative';
        }
        return namesFloat;
    }

    /**
     * Whether a card's resting tags may be laid out in flow, with nothing
     * positioned inside the host (tags/tag-layout-styles.js buildFlowStyles),
     * or stay positioned as they always were. Flow paints the same pixels only
     * while nothing inside the host is a layer in its own right, so a card
     * keeps the positioned layout when it has
     *   - a layout or anchor that positions or fades slots one by one
     *     (Summary, Minimal, the five centre anchors, Flush's clipped host);
     *   - a dimmed "partial" language flag (its opacity makes it a layer, and
     *     the chips after it must then be layers to paint over it);
     *   - a status tag with the live backdrop filter (`data-je-blur` on the
     *     host, tags/status-tag-backdrop.js): a filtered tag is a layer too;
     *   - genre names custom CSS shows inline (genreNamesFloat);
     *   - a context that is not a library card or list row (the previews
     *     style their sample hosts themselves);
     *   - a page whose CSS turns flow off (flowAllowedByPage).
     * Floating genre names hang off a positioned icon: a flow card leaves them
     * out while it rests. Any flow card is laid out positioned for as long
     * as the pointer is on it with its tags on show, or focus is in it
     * (goLive).
     * @param {CardController} ctrl
     * @param {TagLayoutSettings} conf
     * @param {boolean} [read] - False while a card is being drawn: nothing is read from styles then, and
     *   an answer that needs a read is null (flushAlike reads it in idle time).
     * @returns {boolean|null}
     */
    function flowFor(ctrl, conf, read = true) {
        if (!api.restingFlow || !FLOW_LAYOUTS.has(conf.layout) || !flowSupported()) return false;
        // The page's switch is a style read: for a card that is being drawn it waits for the idle pass.
        if (flowAllowed === null && !read) return null;
        if (!flowAllowedByPage()) return false;
        if (conf.layout === 'corners' && conf.edge === 'flush') return false;
        const host = ctrl.host;
        if (!host.closest('.card, .listItem')) return false;
        const blur = host.dataset.jeBlur === '1';
        let names = false;
        for (const child of host.children) {
            if (!child.classList.contains('je-tag-slot')) continue;
            if (CENTRE_SLOTS.has(/** @type {HTMLElement} */ (child).dataset.jeSlot || '')) return false;
            if (child.querySelector('.language-flag-partial')) return false;
            if (blur && child.querySelector('.status-tag')) return false;
            if (!names && child.querySelector('.genre-tag')) names = true;
        }
        if (!names) return true;
        if (namesFloat === null && !read) return null;
        return genreNamesFloat(host);
    }

    // ── The page's own CSS on a flow card ──────────────────────────────
    // Custom CSS written against the positioned layout must keep working with
    // nothing added to it. Two questions decide whether a card may rest in
    // flow, each asked once per kind and remembered:
    //   - does the browser lay its slots out in flow exactly as positioned?
    //     Asked of the browser itself: a card of the kind is measured both
    //     ways in idle time (flushAlike). A nudged group, a slot with
    //     another inset or margin, a re-ordered or re-aligned stack, padding
    //     on the host: whatever moves a box by any property answers no.
    //   - is anything on it a layer of its own (translucent, transformed,
    //     filtered, given a stacking order)? Read from its computed styles
    //     (layeredFlow): flow paints in another order around such a box.
    // A card that fails either keeps the positioned layout, where its CSS
    // works as it always did.

    /** Style sheets the page had when the answers were reached: another count means other rules. */
    let flowSheets = -1;
    let reprobeQueued = false;
    /** @type {WeakSet<CardController>} cards that had no size when their layout was to be decided: decided when they get one (refitOnSizeChange) */
    const unmeasured = new WeakSet();

    /**
     * Run after the next paint (the shared pass where the DOM module is
     * loaded, so the layout read there is the one the paint just made).
     * @param {() => void} fn
     */
    function afterPaint(fn) {
        if (typeof JE.core.dom?.afterNextPaint === 'function') JE.core.dom.afterNextPaint(fn);
        else requestAnimationFrame(fn);
    }

    /**
     * Forget what was learnt of the page's CSS: the switch, how genre names
     * are shown, and every answer about a kind of slot or element. Elements
     * inspected before are inspected again (flowEpoch).
     */
    function forgetPageCss() {
        flowAllowed = null;
        namesFloat = null;
        flowVerdicts.clear();
        flowAlike.clear();
        flowEpoch++;
    }

    /**
     * Notice style sheets arriving or leaving after cards were drawn (custom
     * CSS saved in the dashboard, a theme, a sheet JE injects late), at the
     * next card placed: every kind on the page is asked about again after
     * the next paint (reprobe). Text written into an existing sheet and a
     * sheet pulled in by `@import` do not change the count: those apply
     * from the next JE.reinitializeTagLayout().
     */
    function noteSheets() {
        const sheets = document.styleSheets ? document.styleSheets.length : 0;
        if (sheets === flowSheets) return;
        const first = flowSheets < 0;
        flowSheets = sheets;
        if (!first) queueReprobe();
    }

    /**
     * A card with no size (its page is hidden) has no boxes to compare: its
     * resting layout is decided when the size observer first reports one.
     * @param {CardController} ctrl
     */
    function awaitSize(ctrl) {
        unmeasured.add(ctrl);
        watchSize(ctrl.host);
    }

    /** Ask about every kind on the page again after the next paint (other style sheets, or a window size that may cross a media query). */
    function queueReprobe() {
        if (reprobeQueued) return;
        reprobeQueued = true;
        afterPaint(() => {
            reprobeQueued = false;
            reprobe();
        });
    }

    /**
     * The page's CSS may have changed under cards already drawn. What was
     * learnt is forgotten and every card is decided again in the idle pass
     * (flushAlike): one card of each kind is measured where it stands, and
     * only cards whose answers changed are touched. A card resting in flow
     * keeps its layout meanwhile.
     */
    function reprobe() {
        forgetPageCss();
        for (const el of document.querySelectorAll('.je-tag-host')) {
            const ctrl = controllers.get(/** @type {HTMLElement} */ (el));
            if (!ctrl || !ctrl.layout) continue;
            ctrl.layered.clear();
            queueFlow(ctrl);
        }
    }

    /**
     * The z-index each group container's own stylesheet gives it. A group is
     * a flex or grid item in either layout, so it stacks by that number the
     * same way in both; inside a tag host the pipeline's base rules reset
     * all but the custom group's to auto. Any other value is the page's
     * (the awards container sets none).
     */
    const OWN_Z_INDEX = {
        [CONTAINER_CLASS.quality]: '100', [CONTAINER_CLASS.genre]: '101', [CONTAINER_CLASS.language]: '101', [CONTAINER_CLASS.rating]: '10',
        [CONTAINER_CLASS.ageRating]: '10', [CONTAINER_CLASS.status]: '10', [CONTAINER_CLASS.logos]: '10', [CONTAINER_CLASS.custom]: '10',
    };

    /** @param {Element} el @returns {string} Its class attribute (an SVG element's `className` is not a string). */
    const classOf = (el) => el.getAttribute('class') || '';

    /**
     * What tells one kind of card from another for the page's CSS: the page
     * it is on, the card's classes, item type and indicators, and the look
     * its tags are drawn in.
     * @param {CardController} ctrl
     * @param {TagLayoutSettings} conf
     * @returns {string}
     */
    function flowContext(ctrl, conf) {
        const card = ctrl.host.closest('.card, .listItem');
        const page = ctrl.host.closest('.page, .mainAnimatedPage');
        const indicators = card ? card.querySelector('.cardIndicators') : null;
        return `${page ? page.id || classOf(page) : ''}|${card ? classOf(card) : ''}|${card ? card.getAttribute('data-type') || '' : ''}`
            + `|${indicators ? Array.from(indicators.children, classOf).join(',') : ''}`
            + `|${conf.layout}|${conf.legacy ? 1 : 0}|${edgeOf(ctrl)}|${conf.tagScale}|${conf.tagGap}`;
    }

    // ── Laid out alike ─────────────────────────────────────────────────

    /** Boxes are the same when no edge differs by more than this (CSS px): engines round a grid item and a positioned box a few hundredths apart. */
    const ALIKE_PX = 0.1;
    /** How often the browser was asked about a kind of slot, and an element's styles were read (performance checks and tests). */
    const flowCounters = { probes: 0, inspections: 0 };
    /** @type {Set<CardController>} cards holding a kind of slot the browser has not been asked about */
    const pendingAlike = new Set();
    let alikeScheduled = false;

    /**
     * A card's slots with the key of their kind: the card's context, the
     * slot, and the classes of what it holds, in order.
     * @param {CardController} ctrl
     * @param {TagLayoutSettings} conf
     * @returns {Array<[HTMLElement, string]>}
     */
    function slotKinds(ctrl, conf) {
        const context = flowContext(ctrl, conf);
        /** @type {Array<[HTMLElement, string]>} */
        const kinds = [];
        for (const child of ctrl.host.children) {
            if (!child.classList.contains('je-tag-slot')) continue;
            const slot = /** @type {HTMLElement} */ (child);
            kinds.push([slot, `${context}|${slot.dataset.jeSlot || ''}|${Array.from(slot.children, classOf).join(',')}`]);
        }
        return kinds;
    }

    /** @type {WeakSet<HTMLElement>} hosts waiting for an image of theirs to load before they are asked about (awaitImages) */
    const awaitingImages = new WeakSet();

    /**
     * Whether a slot holds an image that has not finished loading (a flag, a
     * logo): its chips do not have the boxes they will have, and two layouts
     * of empty boxes prove nothing.
     * @param {HTMLElement} slot
     * @returns {boolean}
     */
    function imagesLoading(slot) {
        for (const img of slot.querySelectorAll('img')) if (!(/** @type {HTMLImageElement} */ (img)).complete) return true;
        return false;
    }

    /**
     * Decide a card's layout again when one of its images has loaded or
     * failed (neither event bubbles: heard on the way down to it).
     * @param {CardController} ctrl
     */
    function awaitImages(ctrl) {
        const host = ctrl.host;
        if (awaitingImages.has(host)) return;
        awaitingImages.add(host);
        const settled = () => {
            host.removeEventListener('load', settled, true);
            host.removeEventListener('error', settled, true);
            awaitingImages.delete(host);
            if (!host.isConnected || controllers.get(host) !== ctrl || !ctrl.layout) return;
            syncFlow(ctrl, resolveLayout(ctrl));
            // Its container has another size: where the whole-pixel pass put it no longer holds.
            snapAgain(ctrl);
        };
        host.addEventListener('load', settled, true);
        host.addEventListener('error', settled, true);
    }

    /**
     * The kinds of slot of a card that can be asked about now; a card with a
     * slot whose images are still loading is asked about that slot later.
     * @param {CardController} ctrl
     * @param {TagLayoutSettings} conf
     * @returns {Array<[HTMLElement, string]>}
     */
    function measurableKinds(ctrl, conf) {
        const kinds = slotKinds(ctrl, conf);
        const ready = kinds.filter(([slot]) => !imagesLoading(slot));
        if (ready.length < kinds.length) awaitImages(ctrl);
        return ready;
    }

    /**
     * Whether the browser lays every slot of a card out in flow exactly as
     * positioned, from what is remembered. A kind not asked about yet
     * answers null (flushAlike asks).
     * @param {CardController} ctrl
     * @param {TagLayoutSettings} conf
     * @returns {boolean|null}
     */
    function laidOutAlike(ctrl, conf) {
        let known = true;
        let differs = false;
        let kinds = '';
        for (const [, key] of slotKinds(ctrl, conf)) {
            kinds += `${key}\n`;
            const alike = flowAlike.get(key);
            if (alike === false) differs = true;
            if (alike === undefined) known = false;
        }
        ctrl.kinds = kinds;
        if (differs) return false;
        return known ? true : null;
    }

    /** How many cards were ever queued for the idle pass, and how many had been when it was last scheduled. */
    let flowQueued = 0;
    let flowSeen = 0;
    /** The idle pass runs at the latest this long after it was asked for (ms). */
    const FLOW_IDLE_TIMEOUT_MS = 2000;
    /**
     * The idle pass works through its cards in slices: each takes about this
     * much script time (ms), then gives the thread back, and the next runs
     * in a later idle period. A page of cards decided and measured in one go
     * was one long task, and the frame that then laid all of them out again
     * (in flow, on their pixels) another; a slice's frame costs about twice
     * the slice, so both stay well under a long task on any device.
     */
    const IDLE_SLICE_MS = 12;
    /** A slice takes this many cards at least, whatever is left of the idle period, and no more than the most. */
    const IDLE_SLICE_MIN_CARDS = 2;
    const IDLE_SLICE_MAX_CARDS = 48;
    /**
     * What a card that is only measured again, or only marked, counts for
     * beside one whose resting layout is decided: it reads a few boxes of a
     * layout that stands, where the other is asked about, marked, nudged
     * and laid out again by the frame that follows.
     */
    const IDLE_LIGHT_CARD = 0.25;
    /** A slice that is not the first runs at the latest this long after the one before it (ms). */
    const IDLE_NEXT_TIMEOUT_MS = 500;
    /** What a card costs a slice on this device (ms), learnt from the slices that ran; the first assumes this. */
    let idleMsPerCard = 1.5;
    /**
     * Cards another card's answer has freed for flow (flushAlike): marked in
     * the slices that follow, a slice's worth at a time like any card.
     * @type {Set<CardController>}
     */
    const pendingFreed = new Set();

    /**
     * Have a card's resting layout decided in idle time (flushAlike): what
     * decides it has to be read from the page, and a card that is being
     * drawn reads nothing.
     * @param {CardController} ctrl
     */
    function queueFlow(ctrl) {
        pendingAlike.add(ctrl);
        flowQueued++;
        scheduleAlike();
    }

    /**
     * Run the idle pass when the browser is next idle.
     * @param {boolean} [next] - For the slice after one that just ran: it need not wait as long.
     */
    function scheduleAlike(next = false) {
        if (alikeScheduled) return;
        alikeScheduled = true;
        flowSeen = flowQueued;
        if (typeof requestIdleCallback === 'function') requestIdleCallback((deadline) => flushIdle(deadline), { timeout: next ? IDLE_NEXT_TIMEOUT_MS : FLOW_IDLE_TIMEOUT_MS });
        else setTimeout(flushIdle, next ? 16 : 200);
    }

    /**
     * How long the next slice of the idle pass may take (ms): a slice's
     * time, and no more than the idle period has left.
     * @param {IdleDeadline} [deadline] - The idle period's (none where there is no requestIdleCallback).
     * @returns {number}
     */
    function idleSliceRoom(deadline) {
        let room = IDLE_SLICE_MS;
        try {
            // Run because it had waited too long, not because the browser is idle: half a slice.
            if (deadline && deadline.didTimeout) room = IDLE_SLICE_MS / 2;
            else if (deadline && typeof deadline.timeRemaining === 'function') room = Math.min(IDLE_SLICE_MS, deadline.timeRemaining());
        } catch { /* a deadline that cannot be read: a whole slice */ }
        return room;
    }

    /**
     * How many cards fit in a slice's time at what a card has cost so far:
     * two at least, so the pass always ends.
     * @param {number} room - ms.
     * @returns {number}
     */
    function idleSliceCards(room) {
        return Math.max(IDLE_SLICE_MIN_CARDS, Math.min(IDLE_SLICE_MAX_CARDS, Math.floor(room / Math.max(idleMsPerCard, 0.05))));
    }

    /**
     * The idle pass. Nothing is read from the page while cards are being
     * drawn; here, once a whole idle period has passed with no card queued,
     * the queued cards' resting layout is decided (flushAlike) and their
     * group containers are moved onto whole pixels (measureSnap,
     * applySnap): one layout for both, and one paint. It takes a slice of
     * the cards at a time (idleSliceCards) and leaves the rest to the idle
     * periods that follow, so neither the pass nor the frame after it is a
     * long task. A slice writes to its own cards only, and each card is
     * laid out by itself (Jellyfin's image box is contained), so no slice
     * undoes a layout an earlier one paid for.
     * @param {IdleDeadline} [deadline]
     */
    function flushIdle(deadline) {
        alikeScheduled = false;
        if (flowQueued !== flowSeen) { scheduleAlike(); return; }
        const began = performance.now();
        const room = idleSliceRoom(deadline);
        // One slice of cards that had something done to them. Cards with nothing to do (hidden, under the
        // pointer, about to be fitted, gone) take no time and leave nothing for a frame to do: after a slice of
        // those alone the next follows at once, while the slice's time lasts.
        for (;;) {
            const started = performance.now();
            const worked = idleSlice(idleSliceCards(room - (started - began)));
            // What a card costs is learnt from cards that were worked on: counted, the others made a card look
            // free, and the slice after a run of them took every card it was allowed.
            if (worked > 0) idleMsPerCard = idleMsPerCard * 0.5 + ((performance.now() - started) / worked) * 0.5;
            const more = pendingAlike.size > 0 || pendingFreed.size > 0 || (pendingSnap.size > 0 && snapReady());
            if (!more) return;
            if (worked > 0 || performance.now() - began >= room) break;
        }
        scheduleAlike(true);
    }

    /**
     * One slice of the idle pass (flushIdle).
     * @param {number} count - How many cards it takes (one only measured again, or only marked, counts for a quarter).
     * @returns {number} How many of them had something done (counted the same way): the rest cost nothing.
     */
    function idleSlice(count) {
        const snapping = pendingSnap.size > 0 && snapReady();
        // The cards waiting to be measured in the order they came (one queued again to be checked in flow comes
        // after every card that has not had its turn), then those waiting for their resting layout alone, then
        // those an answer has freed.
        /** @type {CardController[]} */
        const measuring = [];
        /** @type {CardController[]} */
        const deciding = [];
        /** @type {CardController[]} */
        const freed = [];
        let taken = 0;
        if (snapping) {
            for (const ctrl of pendingSnap) {
                if (taken >= count) break;
                measuring.push(ctrl);
                if (pendingAlike.has(ctrl)) { deciding.push(ctrl); taken += 1; } else taken += IDLE_LIGHT_CARD;
            }
        }
        for (const ctrl of pendingAlike) {
            if (taken >= count) break;
            if (snapping && pendingSnap.has(ctrl)) continue;
            deciding.push(ctrl);
            taken += 1;
        }
        for (const ctrl of pendingFreed) {
            if (taken >= count) break;
            freed.push(ctrl);
            taken += IDLE_LIGHT_CARD;
        }
        for (const ctrl of measuring) pendingSnap.delete(ctrl);
        for (const ctrl of deciding) { pendingAlike.delete(ctrl); pendingFreed.delete(ctrl); }
        for (const ctrl of freed) pendingFreed.delete(ctrl);
        // Measured first, while the layout the last frame made still stands, and written with the marks below,
        // so the browser lays the cards out once for both. A card whose layout the marks change lies where it
        // lay to within what the comparison allows, which is more than a layout unit: it is queued again
        // (markFlow) and checked in a later idle period, when the reading is free.
        const measuredBefore = snapCounters.cards;
        const plans = measuring.length ? measureSnap(measuring) : null;
        const measured = snapCounters.cards - measuredBefore;
        const decided = flushAlike(deciding);
        // Cards an earlier slice's answers freed: nothing of theirs is read, their kinds are known.
        let marked = 0;
        for (const ctrl of freed) {
            if (!ctrl.host.isConnected || controllers.get(ctrl.host) !== ctrl || !ctrl.layout || ctrl.host.dataset.jeFlow === '1') continue;
            if (decideFlow(ctrl, resolveLayout(ctrl)) === true) { markFlow(ctrl, true, true); marked++; }
        }
        if (plans) applySnap(plans);
        return decided + IDLE_LIGHT_CARD * (Math.max(0, measured - decided) + marked);
    }

    /**
     * The boxes of some slots of a host, from the host's corner (reads only):
     * each slot, what it holds, and the chips of each group. Null for a slot whose quality or language group the page's
     * CSS no longer clips (positioned state only): flow would clip it again.
     * @param {HTMLElement} host
     * @param {Array<[HTMLElement, string]>} slots
     * @param {boolean} positioned - The host is laid out positioned now.
     * @returns {Array<number[]|null>}
     */
    function boxesOf(host, slots, positioned) {
        const origin = host.getBoundingClientRect();
        return slots.map(([slot]) => {
            /** @type {number[]} */
            const boxes = [];
            const add = (el) => {
                const r = el.getBoundingClientRect();
                boxes.push(r.left - origin.left, r.top - origin.top, r.width, r.height);
            };
            add(slot);
            for (const node of slot.children) {
                if (positioned && (node.classList.contains(CONTAINER_CLASS.quality) || node.classList.contains(CONTAINER_CLASS.language))) {
                    let cs;
                    try { cs = getComputedStyle(node); } catch { cs = null; }
                    if (cs && ((cs.overflowX && cs.overflowX !== 'hidden') || (cs.overflowY && cs.overflowY !== 'hidden'))) return null;
                }
                // Its chips too: a genre icon is positioned in one layout and not in the other.
                add(node);
                for (const chip of node.children) add(chip);
            }
            return boxes;
        });
    }

    /**
     * Measure cards both ways and remember, for each kind of slot asked
     * about, whether every box came out the same: each card's boxes in the
     * layout it has (reads), the mark flipped on all of them (writes), their
     * boxes again (one layout for all), and the mark put back. A card that
     * also shows kinds of element not seen before has their styles read
     * while it is laid out in flow (layeredFlow). Nothing is painted in
     * between.
     * @param {Array<{host: HTMLElement, slots: Array<[HTMLElement, string]>, ctrl: CardController|null, conf: TagLayoutSettings}>} probes
     */
    function askBrowser(probes) {
        if (!probes.length) return;
        const marked = probes.map((probe) => probe.host.dataset.jeFlow === '1');
        const flip = (host, flow) => {
            if (flow) host.dataset.jeFlow = '1';
            else delete host.dataset.jeFlow;
        };
        const first = probes.map((probe, i) => boxesOf(probe.host, probe.slots, !marked[i]));
        probes.forEach((probe, i) => { if (marked[i] && probe.ctrl) layeredFlow(probe.ctrl, probe.conf, true); });
        probes.forEach((probe, i) => flip(probe.host, !marked[i]));
        const second = probes.map((probe, i) => boxesOf(probe.host, probe.slots, marked[i]));
        probes.forEach((probe, i) => { if (!marked[i] && probe.ctrl) layeredFlow(probe.ctrl, probe.conf, true); });
        probes.forEach((probe, i) => {
            probe.slots.forEach(([, key], k) => {
                const a = first[i][k], b = second[i][k];
                flowAlike.set(key, !!a && !!b && a.length === b.length && a.every((value, at) => Math.abs(value - b[at]) <= ALIKE_PX));
            });
            flip(probe.host, marked[i]);
            flowCounters.probes += probe.slots.length;
        });
    }

    /**
     * The idle pass: decide the resting layout of every card queued for it.
     * Nothing is read from the page while cards are being drawn; here, once
     * a whole idle period has passed with no card queued, the page's switch
     * is read, one card of each kind of slot not answered yet is measured
     * both ways, the styles of kinds of element not seen yet are read, and
     * every queued card is marked for flow or left positioned.
     * @param {CardController[]} [cards] - The cards of this slice, already taken off the queue (default: every queued card).
     * @returns {number} How many of them were decided (the others had nothing done: gone, hidden, under the pointer).
     */
    function flushAlike(cards) {
        if (!cards) { cards = Array.from(pendingAlike); pendingAlike.clear(); }
        const list = cards.filter((c) => c.host.isConnected && controllers.get(c.host) === c && c.layout);
        /** @type {Array<{host: HTMLElement, slots: Array<[HTMLElement, string]>, ctrl: CardController|null, conf: TagLayoutSettings}>} */
        const probes = [];
        const claimed = new Set();
        /** @type {Array<[CardController, TagLayoutSettings]>} */
        const deciding = [];
        for (const ctrl of list) {
            const host = ctrl.host;
            // A live card is not at rest: decided when it is. A hidden one has no boxes to compare: when it gets a
            // size. Unless an earlier slice has answered for every kind it holds: then it is marked as the cards
            // those answers freed are, with nothing of its own read.
            const waits = !!host.dataset.jeLive || !(host.clientWidth > 0);
            if (waits) {
                if (decideFlow(ctrl, resolveLayout(ctrl)) === true) markFlow(ctrl, true, true);
                else if (!host.dataset.jeLive) awaitSize(ctrl);
                continue;
            }
            const conf = resolveLayout(ctrl);
            deciding.push([ctrl, conf]);
            if (flowFor(ctrl, conf, true) !== true) continue;
            const slots = measurableKinds(ctrl, conf).filter(([, key]) => !flowAlike.has(key) && !claimed.has(key));
            for (const [, key] of slots) claimed.add(key);
            // Kinds of element no card has shown yet: their styles are read on this card.
            const fresh = new Set();
            layeredFlow(ctrl, conf, false, fresh);
            let inspect = false;
            for (const key of fresh) if (!claimed.has(key)) { claimed.add(key); inspect = true; }
            if (slots.length || inspect) probes.push({ host, slots, ctrl: inspect ? ctrl : null, conf });
        }
        askBrowser(probes);
        for (const [ctrl, conf] of deciding) {
            const flow = decideFlow(ctrl, conf);
            // Still not known (an image of the card is loading): it stays as it is and is decided when that settles.
            if (flow !== null) markFlow(ctrl, flow, true);
        }
        // The answers reach every card they free, not only the ones that asked: those take their turn in the
        // slices that follow (flushIdle), like any card.
        if (!probes.length) return deciding.length;
        for (const el of document.querySelectorAll('.je-tag-host:not([data-je-flow])')) {
            const ctrl = controllers.get(/** @type {HTMLElement} */ (el));
            if (!ctrl || !ctrl.layout || pendingAlike.has(ctrl) || pendingFreed.has(ctrl)) continue;
            if (decideFlow(ctrl, resolveLayout(ctrl)) === true) pendingFreed.add(ctrl);
        }
        return deciding.length;
    }

    // ── Layers of the page's making ────────────────────────────────────

    /**
     * A reader of an element's computed values that forces no layout: the
     * typed style map where the browser has one (`getComputedStyle` lays the
     * page out to answer for a transform or an offset, whatever its value).
     * @param {Element} el
     * @returns {((property: string) => string)|null}
     */
    function styleReader(el) {
        try {
            if (typeof el.computedStyleMap === 'function') {
                const map = el.computedStyleMap();
                return (property) => {
                    // The map throws for a property the browser does not know (an older one without
                    // unprefixed mask-image or backdrop-filter): unknown is unset.
                    try {
                        const value = map.get(property);
                        return value === null || value === undefined ? '' : String(value);
                    } catch {
                        return '';
                    }
                };
            }
            const cs = getComputedStyle(el);
            return (property) => cs.getPropertyValue(property);
        } catch {
            return null;
        }
    }

    /**
     * Whether the page's CSS, read from a flow card's element, makes that
     * element a layer of its own: positioned, transformed, translucent,
     * filtered, masked, isolated or given a stacking order other than its
     * group's own. A flow card paints such a box in another order than the
     * positioned layout does. Reads styles only (styleReader).
     * @param {Element} el
     * @returns {boolean}
     */
    function layeredByPage(el) {
        const read = styleReader(el);
        if (!read) return false;
        const off = (property, none) => {
            const value = read(property);
            return !!value && value !== none;
        };
        if (off('position', 'static') || off('transform', 'none') || off('translate', 'none') || off('rotate', 'none') || off('scale', 'none')
            || off('opacity', '1') || off('filter', 'none') || off('backdrop-filter', 'none') || off('mix-blend-mode', 'normal')
            || off('clip-path', 'none') || off('mask-image', 'none') || off('perspective', 'none') || off('will-change', 'auto')
            || off('isolation', 'auto') || /paint|layout|strict|content/.test(read('contain') || '')) return true;
        const z = read('z-index');
        return !!z && z !== 'auto' && z !== OWN_Z_INDEX[el.classList[0]];
    }

    /** @type {WeakMap<Element, string>} slots and what they hold, with the stamp they were inspected under (layeredFlow) */
    const inspected = new WeakMap();

    /**
     * Whether anything on a flow card is a layer of the page's making
     * (layeredByPage). Looks only at the slots and group nodes it has not
     * seen as they are (a node is seen again when it gains or loses
     * elements, as the fitting pass's "+N" does), and asks the styles once
     * per kind of element: the card's context, the slot, the group, the chip
     * it is part of, its tag and classes. On a settled page that is a map
     * lookup per new element.
     * @param {CardController} ctrl
     * @param {TagLayoutSettings} conf
     * @param {boolean} read - Read the styles of kinds not seen yet. The host must then be marked for flow
     *   and not live, so the styles read are a flow card's. False (a card being drawn, or one being
     *   decided from what is remembered): nothing is read, and a kind not seen yet makes the answer null.
     * @param {Set<string>} [fresh] - Receives the keys of the kinds not seen yet.
     * @returns {boolean|null}
     */
    function layeredFlow(ctrl, conf, read, fresh) {
        const host = ctrl.host;
        let context = '';
        let unknown = false;
        /**
         * @param {Element} el
         * @param {string} where - Slot, group and enclosing chip.
         * @param {boolean} [passing] - The element is in a passing state of JE's own (a fading slot): never
         *   read, and not offered to the idle pass as the one to read its kind from.
         * @returns {boolean} False when its kind has not been seen and is not read now.
         */
        const look = (el, where, passing = false) => {
            if (!context) context = flowContext(ctrl, conf);
            const key = `${context}|${where}|${el.tagName}|${classOf(el)}`;
            let layered = flowVerdicts.get(key);
            if (layered === undefined) {
                if (!read || passing) {
                    unknown = true;
                    if (fresh && !passing) fresh.add(key);
                    return false;
                }
                layered = layeredByPage(el);
                flowVerdicts.set(key, layered);
                flowCounters.inspections++;
            }
            if (layered) ctrl.layered.add(/** @type {HTMLElement} */ (el));
            return true;
        };
        // Hide Tags on Hover fades the slots of the card under the pointer: an opacity read then is JE's
        // own and passing, and would be remembered against every card of the kind.
        // (Told from where the pointer is and was: asking a slot for its animations lays the page out.)
        const hides = hidesOnHover(host);
        let hovered = false;
        if (hides) { try { hovered = !!host.closest('.card, .listItem')?.matches(':hover'); } catch { hovered = false; } }
        const easingBack = hides && !hovered && lastLeft.host === host && performance.now() - lastLeft.at < REST_AFTER_MS;
        let fading = false;
        for (const child of host.children) {
            if (!child.classList.contains('je-tag-slot')) continue;
            const slot = /** @type {HTMLElement} */ (child).dataset.jeSlot || '';
            if (inspected.get(child) !== `${flowEpoch}`) {
                // Another card of the kind answers for a fading slot; with none, it is read once the pointer has gone.
                if (look(child, `${slot}|slot`, hovered || easingBack)) inspected.set(child, `${flowEpoch}`);
                else if (hovered || easingBack) fading = true;
            }
            for (const node of child.children) {
                const parts = node.getElementsByTagName('*');
                const stamp = `${flowEpoch}:${parts.length}`;
                if (inspected.get(node) === stamp) continue;
                const group = /** @type {HTMLElement} */ (node).dataset.jeGroup || classOf(node);
                let seen = look(node, `${slot}|${group}`);
                for (const part of Array.from(parts)) {
                    // A genre's floating name is JE's own (left out of a resting card); the inside of an inline SVG paints with it.
                    if (part.namespaceURI !== 'http://www.w3.org/1999/xhtml' && part.localName !== 'svg') continue;
                    if (part.classList.contains('genre-text')) continue;
                    // The chip it belongs to: a rule can tell `.rating-tag-critic .rating-text` from another chip's.
                    let chip = part;
                    while (chip.parentElement && chip.parentElement !== node) chip = chip.parentElement;
                    if (!look(part, `${slot}|${group}|${chip === part ? '' : classOf(chip)}`)) seen = false;
                }
                if (seen) inspected.set(node, stamp);
            }
        }
        if (fading) inspectLater(ctrl, hovered);
        if (ctrl.layered.size > 0) return true;
        return unknown ? null : false;
    }

    /** @type {WeakSet<HTMLElement>} hosts whose slots were fading when they were to be inspected: looked at when the pointer has left */
    const uninspected = new WeakSet();
    /** The host of the card the pointer last left, and when (performance.now()): its slots ease back for a moment. */
    const lastLeft = { host: /** @type {HTMLElement|null} */ (null), at: 0 };
    /** @type {WeakMap<HTMLElement, ReturnType<typeof setTimeout>>} hosts due another look once their slots have faded back */
    const inspectTimers = new WeakMap();

    /**
     * Inspect a card's slots once they are no longer fading: after the
     * pointer has left the card (the pointerout handler), or shortly, when
     * it already has and the slots are easing back.
     * @param {CardController} ctrl
     * @param {boolean} hovered
     */
    function inspectLater(ctrl, hovered) {
        const host = ctrl.host;
        if (hovered) { uninspected.add(host); return; }
        if (inspectTimers.has(host)) return;
        inspectTimers.set(host, setTimeout(() => {
            inspectTimers.delete(host);
            if (host.isConnected && controllers.get(host) === ctrl && ctrl.layout) syncFlow(ctrl, resolveLayout(ctrl));
        }, REST_AFTER_MS));
    }

    /**
     * Whether a card may rest in flow, from what is remembered: nothing is
     * read from the page. Null when the page has to be asked first (its
     * switch, how it shows genre names, a kind of slot or of element not
     * seen yet); flushAlike asks in idle time. A card that is hovered or
     * focused when its tags arrive is live at once (and is inspected once it
     * rests).
     * @param {CardController} ctrl
     * @param {TagLayoutSettings} conf
     * @returns {boolean|null}
     */
    function decideFlow(ctrl, conf) {
        const host = ctrl.host;
        const alike = laidOutAlike(ctrl, conf);
        const eligible = flowFor(ctrl, conf, false);
        if (eligible !== true) return eligible;
        // What the page layered last time and is still on the card keeps it positioned, with nothing to re-read.
        for (const el of ctrl.layered) if (!host.contains(el)) ctrl.layered.delete(el);
        if (ctrl.layered.size > 0) return false;
        if (alike !== true) return alike;
        if (!host.dataset.jeLive && notAtRest(host)) host.dataset.jeLive = '1';
        // A live mark nothing will take off: the card was removed while focused and put back.
        else if (host.dataset.jeLive && !restTimers.has(host) && lingering !== host && !notAtRest(host)) delete host.dataset.jeLive;
        if (host.dataset.jeLive) return true;
        const layered = layeredFlow(ctrl, conf, false);
        return layered === null ? null : !layered;
    }

    /**
     * Put the resting flow mark on a card's host or take it off.
     * @param {CardController} ctrl
     * @param {boolean} flow
     * @param {boolean} [measure] - The idle pass is settling the card's resting layout: its whole-pixel nudges
     *   are measured again as it then lies (the two layouts agree to within what the comparison allows, which
     *   is more than a layout unit). Not for a card that changes layout for a moment under the pointer or
     *   focus: that would read its layout on every hover.
     */
    function markFlow(ctrl, flow, measure = false) {
        const host = ctrl.host;
        if (flow !== (host.dataset.jeFlow === '1')) {
            if (flow) host.dataset.jeFlow = '1';
            else delete host.dataset.jeFlow;
            if (measure && snapSupported()) pendingSnap.add(ctrl);
        }
        if (flow) ctrl.flowKinds = ctrl.kinds;
    }

    /**
     * Mark (or unmark) a card's host for the resting flow rules, after its
     * groups were placed or removed. This runs while the card is being
     * drawn, so it reads nothing from the page: a card of kinds already
     * answered is marked or left positioned at once, and any other stays
     * positioned, as every card always was, until the idle pass has asked
     * the page (flushAlike). A card resting in flow that holds what it held
     * when it was let in keeps its layout while it is asked about again
     * (only the answers were forgotten: a style sheet came, the width
     * changed), instead of being laid out twice to get back there.
     * @param {CardController} ctrl
     * @param {TagLayoutSettings} conf
     */
    function syncFlow(ctrl, conf) {
        const host = ctrl.host;
        noteSheets();
        const flow = decideFlow(ctrl, conf);
        if (flow !== null) {
            markFlow(ctrl, flow);
            return;
        }
        queueFlow(ctrl);
        if (host.dataset.jeFlow === '1' && ctrl.flowKinds === ctrl.kinds) return;
        markFlow(ctrl, false);
    }


    // ── Whole pixels ───────────────────────────────────────────────────
    // Chromium paints a box that has layout and style containment from a
    // whole pixel: the box's corner is rounded to one, and everything
    // inside is placed from there. Seven group containers had that
    // containment, at the price of a paint property node for each on every
    // card. Without it a container whose corner falls between two pixels
    // paints its chips a fraction of a pixel off, which shows in their
    // edges and in the anti-aliasing of their text. So each of those
    // containers is moved by that fraction instead (--je-snap-x and
    // --je-snap-y, a pair of margins that cancel: tags/tag-layout-styles.js):
    // its corner then lies on the pixel the contained box was painted from,
    // and the card paints the same pixels with no containment, layer or
    // stacking context added.
    //
    // A card is measured once its tags have been drawn and the page has come
    // to rest, in the idle pass that settles resting layouts: one pass for
    // every card queued (reads, then writes). It is measured again only when
    // its size changes (the size observer that refits cards), an image in
    // its tags loads or a font arrives: no layout is read while a page
    // loads, scrolls or the pointer moves. A card the fitting pass is about
    // to measure is un-nudged first, so that pass reads the layout as it is
    // without the nudge.
    //
    // Firefox and WebKit paint a contained box where they paint a plain one
    // (measured: nothing differs between them), so nothing is nudged there.

    /** The groups whose containers had layout and style containment. */
    const SNAPPED_GROUPS = new Set(['genre', 'quality', 'language', 'rating', 'ageRating', 'status', 'logos']);
    /** A size that differs by less than this is the same size (CSS px; a layout unit is several times this on any screen). */
    const SNAP_SAME_PX = 0.002;
    /** A card whose size is changing is measured once it has kept a size for this long (ms). */
    const SNAP_SETTLE_MS = 120;
    /** What ends a state a card cannot be measured in (snapLater). */
    const SNAP_AGAIN_EVENTS = ['pointerleave', 'focusout', 'transitionend', 'transitioncancel', 'animationend', 'animationcancel'];
    /** A plain move as a computed transform. */
    const MOVE_ONLY = /^matrix\(1, 0, 0, 1, (-?[\d.e-]+), (-?[\d.e-]+)\)$/;
    /** @type {WeakMap<HTMLElement, {x: number, y: number, vx: string, vy: string, left: string}>} container → how far it is moved (CSS px) and the values written */
    const nudges = new WeakMap();
    /** The written values and the custom properties that carry them. @type {Array<['vx'|'vy'|'left', string]>} */
    const SNAP_PROPERTIES = [['vx', '--je-snap-x'], ['vy', '--je-snap-y'], ['left', '--je-band-left']];
    /** @type {Set<CardController>} cards to measure in the next pass */
    const pendingSnap = new Set();
    /** @type {ReturnType<typeof setTimeout>|0} */
    let snapSettle = 0;
    /** @type {boolean|null} */
    let snapSupport = null;
    /** Layout pixels per CSS pixel: the grid boxes are snapped to. 0 until the browser has said (watchScale). */
    let layoutScale = 0;
    /** @type {ResizeObserver|null} */
    let scaleObserver = null;
    /** @type {ResizeObserver|null} the top bands of Bands cards (watchBand) */
    let bandObserver = null;
    /** @type {WeakMap<Element, number[]>} top band → the room inside its padding [width, height], as its observer last reported it */
    const bandSizes = new WeakMap();
    /**
     * top band → what the last pass found in it: the height inside its padding, and what it held (bandSignature).
     * (A measured box and an observer's report are not the same number to the last layout unit, so the height
     * is only held against a report for a whole line more or less: BAND_LINE_PX.)
     * @type {WeakMap<Element, {height: number, held: string}>}
     */
    const bandRooms = new WeakMap();
    /** @type {WeakMap<Element, number>} top band → when its groups' margins across were last written or taken off (performance.now) */
    const bandWrites = new WeakMap();
    /** @type {WeakSet<Element>} top bands whose margins changed their own lines: left as they are across until they change size for another reason */
    const bandHeld = new WeakSet();
    /** A band that gains or loses a line within this long of its margins being written, holding what it held, did so because of them (ms). */
    const BAND_OWN_MS = 1000;
    /** A band this much taller or shorter than the pass measured it has a line more or less (CSS px; a line is a chip's height at least). */
    const BAND_LINE_PX = 1;
    /** @type {WeakSet<HTMLElement>} hosts waiting for a state they cannot be measured in to end */
    const snapWaiting = new WeakSet();
    const snapCounters = { passes: 0, cards: 0, moved: 0, deferred: 0, passMs: 0, held: 0 };

    /**
     * Whether containers are nudged here: an engine that paints a contained
     * box from a whole pixel (Chromium's family) and can say which grid it
     * snaps to (`devicePixelContentBoxSize`, Chromium 84).
     * @returns {boolean}
     */
    function snapSupported() {
        if (snapSupport === null) {
            snapSupport = false;
            try {
                snapSupport = navigator.vendor === 'Google Inc.' && typeof ResizeObserver === 'function'
                    && typeof ResizeObserverEntry === 'function' && 'devicePixelContentBoxSize' in ResizeObserverEntry.prototype;
            } catch { snapSupport = false; }
            // Registered so that they are not inherited: writing one on a container restyles the container, not
            // every chip inside it. As any value ('*'), not as a length: a registered length is kept to six
            // decimals, which is coarser than a layout unit on a dense screen. (plugin.js registers them as the
            // page starts, when that restyles nothing: registering one restyles every element of the page.
            // This is for a page that came by another loader.)
            if (snapSupport) {
                for (const [, name] of SNAP_PROPERTIES) {
                    try { CSS.registerProperty({ name, syntax: '*', inherits: false }); } catch { /* registered already, or not registrable: it is inherited then, which draws the same */ }
                }
            }
        }
        return snapSupport && api.wholePixels;
    }

    /**
     * Learn the grid the browser snaps boxes to, and hear when it changes
     * (browser zoom, a window moved to another screen). It is the device
     * pixel ratio, except under an emulated one (the developer tools' device
     * mode): boxes still snap in CSS pixels there, which the root's size in
     * device pixels shows.
     */
    function watchScale() {
        if (scaleObserver || typeof ResizeObserver !== 'function') return;
        try {
            scaleObserver = new ResizeObserver((entries) => {
                const entry = entries[entries.length - 1];
                const css = entry.contentBoxSize?.[0]?.inlineSize;
                const device = entry.devicePixelContentBoxSize?.[0]?.inlineSize;
                if (!(css > 0 && device > 0)) return;
                const ratio = window.devicePixelRatio || 1;
                // The same within a pixel over the root's width: the ratio is real.
                const scale = Math.abs(device - css * ratio) <= 1 ? ratio : Math.round(device / css * 100) / 100;
                if (scale === layoutScale) return;
                const first = !layoutScale;
                layoutScale = scale;
                // Another grid: every card's containers land elsewhere on it.
                if (!first) for (const el of document.querySelectorAll('.je-tag-host')) {
                    const ctrl = controllers.get(/** @type {HTMLElement} */ (el));
                    if (ctrl && ctrl.layout) pendingSnap.add(ctrl);
                }
                if (pendingSnap.size) scheduleSnapPass();
            });
            scaleObserver.observe(document.documentElement, { box: 'device-pixel-content-box' });
            watchFonts();
        } catch {
            scaleObserver = null;
            snapSupport = false;
        }
    }

    /** Whether fonts arriving are heard (watchFonts). */
    let fontsWatched = false;
    /** Faces come in bursts (a family's weights, a script's subsets): the cards are gone through once, this long after the first (ms). */
    const FONTS_SETTLE_MS = 150;
    /** @type {ReturnType<typeof setTimeout>|0} */
    let fontsDue = 0;
    /**
     * The characters the faces that arrived since the cards were last gone
     * through can draw ([from, to] code points); null: not known, so any.
     * @type {number[][]|null}
     */
    let fontRanges = [];

    /**
     * @param {string} text - A font face's unicode-range ("U+0000-00FF, U+0131, U+4??").
     * @returns {number[][]} [from, to] code points.
     */
    function unicodeRanges(text) {
        const ranges = [];
        for (const part of String(text || 'U+0-10FFFF').split(',')) {
            const found = /U\+([0-9a-f?]+)(?:-([0-9a-f]+))?/i.exec(part);
            if (!found) continue;
            const from = parseInt(found[1].replace(/\?/g, '0'), 16);
            const to = found[2] ? parseInt(found[2], 16) : parseInt(found[1].replace(/\?/g, 'F'), 16);
            if (from <= to) ranges.push([from, to]);
        }
        return ranges;
    }

    /**
     * A font that arrives after tags were drawn gives chips other widths:
     * an icon is a word until its font has come, several times as wide. A
     * card fitted before that hid chips there is room for (a "+1" where the
     * chip fits), and nothing else would fit it again; and every
     * right-aligned container has another corner. So when fonts have
     * arrived, the cards they concern are fitted again where they are
     * fitted, and measured again for their whole pixels otherwise.
     *
     * A page loads fonts all the time that no tag is drawn in: Jellyfin's
     * text font comes in a hundred subsets, one for each script a title
     * needs, as titles scroll into view. A card is concerned only if a face
     * that arrived can draw a character of its tags' text, and a load that
     * brought no face (it failed) concerns none.
     */
    function watchFonts() {
        if (fontsWatched) return;
        fontsWatched = true;
        try {
            document.fonts?.addEventListener?.('loadingdone', (event) => {
                const faces = /** @type {any} */ (event)?.fontfaces;
                if (faces && !faces.length) return;
                if (!faces) fontRanges = null;
                else if (fontRanges) {
                    try { for (const face of faces) fontRanges.push(...unicodeRanges(face.unicodeRange)); } catch { fontRanges = null; }
                }
                if (!fontsDue) fontsDue = setTimeout(refitForFonts, FONTS_SETTLE_MS);
            });
        } catch { /* no font loading to hear of */ }
    }

    /** Go through the cards the fonts that arrived concern (watchFonts). */
    function refitForFonts() {
        fontsDue = 0;
        const ranges = fontRanges;
        fontRanges = [];
        /** @type {Map<number, boolean>} whether a character can be drawn by a face that arrived */
        const drawn = new Map();
        const concerns = (/** @type {HTMLElement} */ host) => {
            if (!ranges) return true;
            const text = host.textContent || '';
            for (let i = 0; i < text.length; i++) {
                const code = /** @type {number} */ (text.codePointAt(i));
                if (code > 0xffff) i++;
                if (code <= 0x20) continue;
                let can = drawn.get(code);
                if (can === undefined) { can = ranges.some(([from, to]) => code >= from && code <= to); drawn.set(code, can); }
                if (can) return true;
            }
            return false;
        };
        for (const el of document.querySelectorAll('.je-tag-host')) {
            const host = /** @type {HTMLElement} */ (el);
            const ctrl = controllers.get(host);
            if (!ctrl || !ctrl.layout || !concerns(host)) continue;
            // Under the pointer or holding focus a theme may have the card zoomed, and widths read then are
            // scaled against room that is not: it is fitted when that is over (snapLater).
            const card = host.closest('.card, .listItem') || host.parentElement;
            let busy = false;
            try { busy = !!card && card.matches(':hover, :focus-within'); } catch { busy = false; }
            if (busy) { ctrl.refit = true; snapLater(ctrl); continue; }
            // (A card that is fitted is measured after its fit; scheduleFit takes its nudges off for it.)
            scheduleFit(ctrl);
            if (!pendingFit.has(ctrl) && snapSupported()) snapAgain(ctrl);
        }
    }

    /**
     * Whether cards can be measured now: whole pixels are done here, and
     * the browser has said which grid it snaps to. (Where they are not done
     * nothing waits; while the grid is not known the cards wait, and the
     * pass runs when the browser has said.)
     * @returns {boolean}
     */
    function snapReady() {
        if (!snapSupported()) { pendingSnap.clear(); return false; }
        if (!layoutScale) { watchScale(); return false; }
        return true;
    }

    /**
     * Run the pass with the idle pass (flushIdle): when the browser is idle
     * and no card has been drawn for a whole idle period. A page that is
     * loading or scrolling new cards in is measured once, when it has come
     * to rest, not after every batch of cards.
     */
    function scheduleSnapPass() {
        flowQueued++;
        scheduleAlike();
    }

    /**
     * Queue a card for the next whole-pixel pass.
     * @param {CardController} ctrl
     * @param {boolean} [settle] - Its size is changing: wait until it has kept one (a window being resized
     *   reports every card on every frame).
     */
    function scheduleSnap(ctrl, settle = false) {
        if (!snapSupported()) return;
        watchScale();
        pendingSnap.add(ctrl);
        if (!settle) { scheduleSnapPass(); return; }
        if (snapSettle) clearTimeout(snapSettle);
        snapSettle = setTimeout(() => {
            snapSettle = 0;
            scheduleSnapPass();
        }, SNAP_SETTLE_MS);
    }

    /**
     * Take a card's nudges off (writes only): the fitting pass is about to
     * measure it, and reads the layout as it is without them.
     * @param {CardController} ctrl
     */
    function unsnap(ctrl) {
        for (const slot of ctrl.host.children) {
            for (const node of slot.children) {
                if (!nudges.has(/** @type {HTMLElement} */ (node))) continue;
                nudges.delete(/** @type {HTMLElement} */ (node));
                for (const [, name] of SNAP_PROPERTIES) /** @type {HTMLElement} */ (node).style.removeProperty(name);
            }
        }
    }

    /**
     * A card the whole-pixel pass measured has another size now (the size
     * observer, refitOnSizeChange): its containers lie elsewhere. Bands'
     * margins given as lengths (bandNudges) do not follow a size that
     * changes, so they come off at once, before the frame is painted.
     * @param {CardController} ctrl
     */
    function snapAgain(ctrl) {
        if (ctrl.layout === 'bands') unsnap(ctrl);
        scheduleSnap(ctrl, true);
    }

    /**
     * Size observer of the top bands: the room inside a band's padding,
     * which follows Jellyfin's indicators, is what its groups are spread
     * over.
     * @param {ResizeObserverEntry[]} entries
     */
    function onBandSizes(entries) {
        for (const entry of entries) {
            const slot = /** @type {HTMLElement} */ (entry.target);
            if (!slot.isConnected) {
                bandObserver?.unobserve(slot);
                bandsWatched.delete(slot);
                bandSizes.delete(slot);
                continue;
            }
            const seen = bandSizes.get(slot);
            const { width, height } = entry.contentRect;
            bandSizes.set(slot, [width, height]);
            const host = /** @type {HTMLElement|null} */ (slot.closest('.je-tag-host'));
            const ctrl = host ? controllers.get(host) : null;
            if (!ctrl || !ctrl.layout) continue;
            // A band must never gain or lose a line because of its nudges (bandNudges keeps a group from
            // changing lines). Should one do so all the same, it is left as it is across from then on:
            // measured again it would get the same margins, change lines again, and so on without end.
            // The margins are to blame only where nothing else explains it: they were written a moment ago,
            // and the band holds exactly what the pass measured, in the room it measured. A tag drawn late or
            // an image that arrived changes what it holds, and is measured again like any other change.
            const wrote = bandWrites.get(slot);
            const recent = wrote !== undefined && performance.now() - wrote < BAND_OWN_MS;
            const room = bandRooms.get(slot);
            const own = recent && room !== undefined && bandSignature(slot) === room.held;
            const lines = own && Math.abs(height - /** @type {{height: number}} */ (room).height) >= BAND_LINE_PX;
            // The first report is the size the last pass measured in, unless its margins have changed the lines since.
            const changed = seen ? Math.abs(seen[0] - width) >= SNAP_SAME_PX || Math.abs(seen[1] - height) >= SNAP_SAME_PX : lines;
            if (!changed) continue;
            if (bandHeld.has(slot)) {
                // Its size coming back as the margins come off is still its own doing; any other change frees it.
                if (own) continue;
                bandHeld.delete(slot);
            } else if (lines) {
                bandHeld.add(slot);
                snapCounters.held++;
            }
            snapAgain(ctrl);
            // (snapAgain took the margins off: the size report that follows is this band's own too.)
            if (bandHeld.has(slot)) bandWrites.set(slot, performance.now());
        }
    }

    /**
     * What a top band holds, for telling a change of its lines that its
     * margins made from any other (reads only; where it is asked, the
     * layout stands): the room across inside its padding, and the size of
     * every item laid out in it, in layout units, and its gap. Margins
     * move items and change none of this.
     * @param {HTMLElement} slot
     * @returns {string}
     */
    function bandSignature(slot) {
        try {
            const style = getComputedStyle(slot);
            const box = slot.getBoundingClientRect();
            const pad = (/** @type {string} */ side) => parseFloat(style.getPropertyValue(`padding-${side}`)) || 0;
            const rects = [];
            for (const child of slot.children) {
                const rect = child.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0) rects.push(rect);
            }
            return bandHolds(box.width - pad('left') - pad('right'), style.columnGap, rects);
        } catch {
            return '';
        }
    }

    /**
     * @param {number} room - The room across inside the band's padding, CSS px.
     * @param {string} gap - The band's computed column gap.
     * @param {Array<{width: number, height: number}>} rects - The boxes of the items laid out in it, in order.
     * @returns {string} bandSignature's text for them.
     */
    function bandHolds(room, gap, rects) {
        return `${toUnits(room)}:${gap}:${rects.map((rect) => `${toUnits(rect.width)}x${toUnits(rect.height)}`).join(',')}`;
    }

    /** @type {WeakSet<Element>} top bands being watched */
    const bandsWatched = new WeakSet();

    /** @param {HTMLElement} slot - A top band the pass measured (bandNudges notes the room it found in it). */
    function watchBand(slot) {
        if (bandsWatched.has(slot)) return;
        bandsWatched.add(slot);
        bandObserver ??= new ResizeObserver(onBandSizes);
        bandObserver.observe(slot);
    }

    /**
     * Have the size observer watch a card the pass measured, and note the
     * size it measured at: another size queues the card again
     * (refitOnSizeChange).
     * @param {HTMLElement} host
     * @param {number} width - 0 for a card that was not laid out: any size it gets is another.
     * @param {number} height
     */
    function noteSnapSize(host, width, height) {
        watchSize(host);
        const sizes = fittedWidths.get(host);
        if (!sizes) return;
        // In the observer's own units where it has reported (they differ from the box by any padding of the page's).
        const known = width > 0 && sizes.observed >= 0;
        sizes.snapWidth = known ? sizes.observed : width;
        sizes.snapHeight = known ? sizes.observedHeight : height;
    }

    /**
     * A box this far (CSS px) from the size the observer reported for it is
     * scaled. A report and a measured box differ by a layout unit at most
     * (a 64th of a pixel), and by two for a card hundreds of thousands of
     * pixels down the page, where a measured box is that coarse.
     */
    const SCALED_PX = 0.05;

    /**
     * Whether a card's box is not the size it is laid out at: it is scaled
     * (hovered or focused under a theme, animating), and distances read
     * then are scaled too.
     * @param {HTMLElement} host
     * @param {DOMRect} rect
     * @returns {boolean}
     */
    function scaled(host, rect) {
        // The size observer reports the box as it is laid out, to the layout unit: against that, a card a
        // fraction of a pixel off its size shows (the last frames of a zoom on its way back, when it would be
        // measured and nudged for a size it is about to leave). The report is used where it agrees with the
        // layout's size in whole pixels, which is always known; without one, that rounding is all there is, and
        // a scale that hides inside it is taken for none.
        const sizes = fittedWidths.get(host);
        const width = host.offsetWidth;
        const height = host.offsetHeight;
        if (sizes && sizes.boxWidth !== undefined && sizes.boxHeight !== undefined) {
            // (The report is inline size first: in a vertical writing mode that is the height. Either way round.)
            let agrees = false;
            for (const [across, down] of [[sizes.boxWidth, sizes.boxHeight], [sizes.boxHeight, sizes.boxWidth]]) {
                if (Math.abs(across - width) > 0.5 || Math.abs(down - height) > 0.5) continue;
                agrees = true;
                if (Math.abs(rect.width - across) <= SCALED_PX && Math.abs(rect.height - down) <= SCALED_PX) return false;
            }
            if (agrees) return true;
        }
        return Math.abs(rect.width - width) > 0.51 || Math.abs(rect.height - height) > 0.51;
    }

    /**
     * Measure a card again when the state it could not be measured in ends
     * (the pointer leaves, focus leaves, an animation finishes).
     * @param {CardController} ctrl
     */
    function snapLater(ctrl) {
        const host = ctrl.host;
        const card = host.closest('.card, .listItem') || host.parentElement;
        if (!card || snapWaiting.has(host)) return;
        snapWaiting.add(host);
        snapCounters.deferred++;
        /** @param {string} state */
        const inState = (state) => { try { return card.matches(state); } catch { return false; } };
        /** Whether a transition of a transform is still running in the card: it is on its way back to its own size. */
        const settling = () => {
            try {
                return card.getAnimations({ subtree: true }).some((animation) => animation.playState === 'running'
                    && /^(?:transform|scale|translate|rotate|zoom)$/.test(/** @type {any} */ (animation).transitionProperty || ''));
            } catch {
                return false;
            }
        };
        /** @param {Event} event */
        const again = (event) => {
            // The listeners hear the card's descendants too (neither pointerleave nor the end of a transition is
            // the card's own alone). Only what ends the state counts: the pointer leaving the card itself, focus
            // going outside it, or a transition or animation finishing once neither is on it any more. A pointer
            // moving between the card's buttons, or the transition that brought the card to its hover size,
            // must not have it measured. Nor is it measured on its way back: the pointer has left, the card is
            // still a hair larger than its own size, and that reads as not scaled (scaled). The end of that
            // transition is what is waited for then.
            if (event.type === 'pointerleave') {
                if (event.target !== card || settling()) return;
            } else if (event.type === 'focusout') {
                const to = /** @type {FocusEvent} */ (event).relatedTarget;
                if ((to instanceof Node && card.contains(to)) || settling()) return;
            } else if (inState(':hover') || inState(':focus-within')) {
                return;
            }
            for (const type of SNAP_AGAIN_EVENTS) card.removeEventListener(type, again, true);
            snapWaiting.delete(host);
            if (!(host.isConnected && controllers.get(host) === ctrl && ctrl.layout)) return;
            // (A font arrived meanwhile: its fit waited too.)
            if (ctrl.refit) { ctrl.refit = false; scheduleFit(ctrl); }
            scheduleSnap(ctrl, true);
        };
        for (const type of SNAP_AGAIN_EVENTS) card.addEventListener(type, again, true);
    }

    /**
     * Whether an element starts a pixel grid of its own: the browser snaps
     * the boxes inside it from its own (snapped) corner, not from the page's.
     * Measured on Chromium 145: paint containment, layout with style
     * containment (Jellyfin's `.cardScalable`), content-visibility,
     * `will-change: transform` or `scale` (a home row's scroll slider), and
     * here any transform that is more than a move. (The same rule places the
     * status tags' pictures: tags/status-tag-backdrop.js.)
     * @param {CSSStyleDeclaration} style
     * @param {boolean} moves - Its transform is none or a plain move.
     * @returns {boolean}
     */
    function startsPixelGrid(style, moves) {
        const contain = style.contain || '';
        const paint = /\b(?:paint|content|strict)\b/.test(contain);
        const layout = /\b(?:layout|content|strict)\b/.test(contain);
        const styled = /\b(?:style|content|strict)\b/.test(contain) || (!!style.containerType && style.containerType !== 'normal');
        return paint || (layout && styled) || /\b(?:transform|scale|rotate)\b/.test(style.willChange || '')
            || (!!style.contentVisibility && style.contentVisibility !== 'visible') || !moves;
    }

    /**
     * What an element's styles say of the pixel grid, kept until what is
     * known of the page's CSS is next forgotten (forgetPageCss): whether it
     * starts one. (An element that makes a plain move is read on every pass:
     * the move is its own, and may differ the next time.)
     * @type {WeakMap<Element, {epoch: number, starts: boolean, move: number[]|null}>}
     */
    const gridFacts = new WeakMap();

    /** A plain move as a computed `translate`: one or two lengths in px or percentages of the element's own box (a third of 0px allowed). */
    const TRANSLATE_PX = /^(-?[\d.e-]+)(px|%)(?: (-?[\d.e-]+)(px|%))?(?: 0px)?$/;
    /** A computed `scale` or `rotate` that changes nothing: it starts no grid (measured on Chromium 145). */
    const NO_SCALE = /^(?:none|1(?: 1){0,2})$/;
    const NO_ROTATE = /^(?:none|(?:.* )?0deg)$/;

    /** @param {Element} el @returns {{epoch: number, starts: boolean, move: number[]|null}} */
    function gridFact(el) {
        let fact = gridFacts.get(el);
        if (fact && fact.epoch === flowEpoch) return fact;
        fact = { epoch: flowEpoch, starts: false, move: null };
        try {
            const style = getComputedStyle(el);
            const transform = style.transform || 'none';
            const matrix = transform === 'none' ? null : MOVE_ONLY.exec(transform);
            // The properties of their own (translate, scale, rotate) are not part of the computed transform.
            // (A translate the browser reports as a calc() does not say how far it moves: it is taken for a
            // grid of its own, which is an approximation. A percentage is of the element's own box.)
            const translate = style.translate && style.translate !== 'none' ? style.translate : '';
            const shift = translate ? TRANSLATE_PX.exec(translate) : null;
            const turned = !NO_SCALE.test(style.scale || 'none') || !NO_ROTATE.test(style.rotate || 'none');
            const moves = (transform === 'none' || !!matrix) && (!translate || !!shift) && !turned;
            fact.starts = startsPixelGrid(style, moves);
            if (!fact.starts && (matrix || shift)) {
                let dx = 0;
                let dy = 0;
                if (shift) {
                    const box = shift[2] === '%' || shift[4] === '%' ? el.getBoundingClientRect() : null;
                    dx = Number(shift[1]) * (shift[2] === '%' && box ? box.width / 100 : 1);
                    dy = Number(shift[3] || 0) * (shift[4] === '%' && box ? box.height / 100 : 1);
                }
                fact.move = [(matrix ? Number(matrix[1]) : 0) + dx, (matrix ? Number(matrix[2]) : 0) + dy];
            }
        } catch { /* no styles to read: it starts nothing */ }
        // How far an element is moved can change from one frame to the next (a row that slides, a transition): read each pass.
        if (!fact.move) gridFacts.set(el, fact);
        return fact;
    }

    /**
     * Where the pixel grid of an element's children starts (reads only):
     * the corner of the nearest element that starts one, itself included,
     * else the page's. A plain move in between moves the grid with it.
     * @param {Element|null} el
     * @param {Map<Element, {x: number, y: number}>} memo - One pass's answers.
     * @returns {{x: number, y: number}} In viewport CSS pixels.
     */
    function gridOrigin(el, memo) {
        if (!el || el === document.documentElement) return { x: 0, y: 0 };
        const known = memo.get(el);
        if (known) return known;
        const fact = gridFact(el);
        let origin;
        if (fact.starts) {
            const rect = el.getBoundingClientRect();
            origin = { x: rect.left, y: rect.top };
        } else {
            const up = gridOrigin(el.parentElement, memo);
            origin = fact.move ? { x: up.x + fact.move[0], y: up.y + fact.move[1] } : up;
        }
        memo.set(el, origin);
        return origin;
    }

    /**
     * How far a coordinate is from the whole pixel a contained box there
     * was painted from. Layout works in 64ths of a pixel, and rounds a half
     * up.
     * @param {number} value - CSS px from the grid's corner.
     * @returns {number} Layout units (64ths of a layout pixel) to move by.
     */
    function snapUnits(value) {
        const units = Math.round(value * layoutScale * 64);
        return Math.floor(units / 64 + 0.5) * 64 - units;
    }

    /**
     * snapUnits for a container of a Flush card. Moving its left or top to a
     * whole pixel can leave its right or bottom a pixel short of the card's
     * edge, which then shows as a line of artwork beside the chips. A
     * container that ends at the edge is moved on to the pixel that reaches
     * it; the host clips what passes the edge.
     * @param {number} start - Its left or top, CSS px from the grid's corner.
     * @param {number} size - Its width or height.
     * @param {number} edge - The host's right or bottom.
     * @returns {number} Layout units to move by.
     */
    function flushSnapUnits(start, size, edge) {
        const units = snapUnits(start);
        const end = toUnits(start + size);
        const wall = toUnits(edge);
        if (Math.abs(wall - end) > 32) return units;
        /** @param {number} value */
        const pixel = (value) => Math.floor(value / 64 + 0.5);
        return units + Math.max(0, pixel(wall) - pixel(end + units)) * 64;
    }

    /** @param {number} units - Layout units. @returns {number} CSS px. */
    const unitsToPx = (units) => units / 64 / layoutScale;

    /** @param {number} px - CSS px. @returns {number} Layout units, to the nearest. */
    const toUnits = (px) => Math.round(px * layoutScale * 64);

    /**
     * Bands' top band spreads its groups with auto margins: the band's first
     * group has one on its right, every other group one on its left, and
     * the browser shares a line's free space among them in whole layout
     * units, one after the other. A group moved through its other margin
     * changes that sharing, and with it where the groups between the ends
     * of the line land. So the line's first and last group are moved
     * through the margin they have (they are held by the line's ends), and
     * each group in between gets its auto margin as a length, what it
     * measures now plus the nudge (--je-band-left): it then sits a fixed
     * distance from the group after it, and the line lies exactly as it
     * did, each group moved by its own fraction. Lengths do not follow a
     * card that changes size, so the size observer takes them off the
     * moment one does (snapAgain).
     * @param {HTMLElement} slot
     * @param {{x: number, y: number}} origin - The corner of the slot's pixel grid.
     * @param {Array<{node: HTMLElement, rect: DOMRect, ux: number, uy: number, dx: number, dy: number, group: boolean}>} items - Every item of the band that has a box, in order: its groups, and anything else laid out with them.
     * @returns {Array<{vx: number, left: number}|null>} For each item its --je-snap-x and --je-band-left (0: none), in CSS px; null for one that stays as it is.
     */
    function bandNudges(slot, origin, items) {
        /** @type {Array<{vx: number, left: number}|null>} */
        const out = new Array(items.length).fill(null);
        let gap = 0;
        let start = 0;
        let end = 0;
        try {
            const style = getComputedStyle(slot);
            const box = slot.getBoundingClientRect();
            const pad = (/** @type {string} */ side) => parseFloat(style.getPropertyValue(`padding-${side}`)) || 0;
            // (A length becomes layout units by dropping what is left over.)
            gap = Math.floor((parseFloat(style.columnGap) || 0) * layoutScale * 64 + 1e-3);
            start = toUnits(box.left + pad('left') - origin.x);
            end = toUnits(box.right - pad('right') - origin.x);
            // What this pass found: a report of another number of lines, of a band that holds the same, is held against it.
            bandRooms.set(slot, { height: box.height - pad('top') - pad('bottom'), held: bandHolds(box.width - pad('left') - pad('right'), style.columnGap, items.map((item) => item.rect)) });
        } catch { return out; }
        /** @type {number[][]} */
        const lines = [];
        items.forEach((item, i) => {
            const line = lines[lines.length - 1];
            if (line && Math.abs(items[line[0]].uy - item.uy) < 1) line.push(i);
            else lines.push([i]);
        });
        /** A CSS pixel, in layout units: the least an auto margin must hold to give some up. */
        const pixel = 64 * layoutScale;
        // Each line: the margins it would get (null: it stays as it is), the free space its auto margins hold
        // between them, and how much of the line the margins would give back.
        const plans = lines.map((line) => {
            const n = line.length;
            const x = line.map((i) => toUnits(items[i].ux));
            const w = line.map((i) => toUnits(items[i].rect.width));
            const d = line.map((i) => toUnits(items[i].dx));
            const free = end - start - w.reduce((sum, width) => sum + width, 0) - gap * (n - 1);
            /** @type {{values: Array<{vx: number, left: number}>|null, free: number, gives: number, head: number, headNudge: number}} */
            const plan = { values: null, free, gives: 0, head: w[0], headNudge: d[0] };
            // Something on the line that is not a group has no auto margin: the line stays as it is.
            if (line.some((i) => !items[i].group)) return plan;
            // The line starts with the band's first group: it is held by the line's start, and two auto margins lie between it and the next.
            const first = items[line[0]].node === slot.firstElementChild;
            /** The auto margin (or two) between a group and the next. */
            const between = (/** @type {number} */ j) => x[j + 1] - (x[j] + w[j]) - gap;
            // Room: every auto margin holds a pixel at least, so none runs out and wraps a group.
            let roomy = first ? n === 1 || between(0) >= 2 * pixel : x[0] - start >= pixel;
            for (let j = first ? 1 : 0; j < n - 1; j++) roomy = roomy && between(j) >= pixel;
            if (!roomy) return plan;
            const lengths = (/** @type {number} */ j) => j >= (first ? 2 : 1);
            // (--je-snap-x is the left margin of the band's first group and minus the right margin of the others.)
            plan.values = line.map((_, j) => ({ vx: unitsToPx(d[j]), left: lengths(j) ? unitsToPx(between(j - 1) + d[j]) : 0 }));
            const taken = d.reduce((sum, nudge, j) => sum + (first && j === 0 ? nudge : -nudge) + (lengths(j) ? between(j - 1) + nudge : 0), 0);
            plan.gives = Math.max(0, -taken);
            return plan;
        });
        // No group may change lines. The first group of a line came down because it is wider than what was left
        // of the line above; pushed from its right it is as much narrower for the line breaking as it moves
        // right, and the margins of the line above can give room back. Where the two together come within an
        // eighth of a pixel of letting it up, both lines stay as they are: a group that came up would change
        // the band's height, the nudges would come off for that, and it would go down again. (The sums are
        // exact in layout units; the slack is for a margin that comes out a unit off what was written.)
        const slack = Math.max(4, Math.round(pixel / 8));
        for (let k = 0; k + 1 < plans.length; k++) {
            const above = plans[k];
            const below = plans[k + 1];
            if (!above.values && !below.values) continue;
            const room = above.free + (above.values ? above.gives : 0);
            const needs = below.head - (below.values ? Math.max(0, below.headNudge) : 0) + gap;
            if (room + slack >= needs) { above.values = null; below.values = null; }
        }
        plans.forEach((plan, k) => { if (plan.values) lines[k].forEach((i, j) => { out[i] = /** @type {Array<{vx: number, left: number}>} */ (plan.values)[j]; }); });
        return out;
    }

    /** A container's nudge as worked out by measureSnap, in CSS px; `band`: the top band it stands in. @typedef {{node: HTMLElement, x: number, y: number, vx: number, left: number, band: Element|null}} SnapPlan */

    /**
     * The whole-pixel pass, reads: for every queued card, how far each of
     * its containers is from the pixel it was painted from when it was
     * contained.
     * @param {CardController[]} [cards] - The cards of this slice, already taken off the queue (default: every queued card).
     * @returns {SnapPlan[]|null} The nudges to write (applySnap); null when nothing could be measured yet.
     */
    function measureSnap(cards) {
        if (!snapReady()) return null;
        if (!cards) { cards = Array.from(pendingSnap); pendingSnap.clear(); }
        const started = performance.now();
        const list = cards.filter((c) => c.host.isConnected && controllers.get(c.host) === c && c.layout);
        /** @type {SnapPlan[]} */
        const plans = [];
        const memo = new Map();
        for (const ctrl of list) {
            // About to be fitted: measured after that pass (flushFit queues it again).
            if (pendingFit.has(ctrl)) continue;
            const host = ctrl.host;
            const hostRect = host.getBoundingClientRect();
            // Not laid out (a hidden page): its size observer queues it when it is.
            if (!(hostRect.width > 0 && hostRect.height > 0)) { noteSnapSize(host, 0, 0); continue; }
            if (scaled(host, hostRect)) { snapLater(ctrl); continue; }
            snapCounters.cards++;
            const flush = ctrl.layout === 'corners' && host.dataset.jeEdge === 'flush';
            let any = false;
            let loading = false;
            for (const slot of host.children) {
                if (!slot.classList.contains('je-tag-slot')) continue;
                const band = ctrl.layout === 'bands' && /** @type {HTMLElement} */ (slot).dataset.jeSlot === 'top';
                /** @type {Array<{node: HTMLElement, rect: DOMRect, ux: number, uy: number, dx: number, dy: number, group: boolean}>} */
                const items = [];
                /** @type {{x: number, y: number}|null} */
                let origin = null;
                for (const child of slot.children) {
                    const node = /** @type {HTMLElement} */ (child);
                    const group = node.dataset.jeGroup;
                    const snapped = !!group && SNAPPED_GROUPS.has(group);
                    // In the band every item takes part: one that is not nudged still has to stay where it is.
                    if (!snapped && !band) continue;
                    const was = nudges.get(node);
                    const rect = node.getBoundingClientRect();
                    // No box (its chips are the slot's own items, it is hidden, its image has not loaded): nothing is
                    // painted from its corner.
                    if (!(rect.width > 0 && rect.height > 0)) {
                        if (was) plans.push({ node, x: 0, y: 0, vx: 0, left: 0, band: null });
                        continue;
                    }
                    origin ??= gridOrigin(slot, memo);
                    // Where it would be without the nudge it has.
                    const ux = rect.left - origin.x - (was ? was.x : 0);
                    const uy = rect.top - origin.y - (was ? was.y : 0);
                    const across = flush ? flushSnapUnits(ux, rect.width, hostRect.right - origin.x) : snapUnits(ux);
                    const down = flush ? flushSnapUnits(uy, rect.height, hostRect.bottom - origin.y) : snapUnits(uy);
                    items.push({ node, rect, ux, uy, dx: snapped ? unitsToPx(across) : 0, dy: snapped ? unitsToPx(down) : 0, group: !!group });
                }
                // An image still loading gives its container another size when it arrives: measured again then.
                if (!loading && imagesLoading(slot)) loading = true;
                if (!items.length) continue;
                any = true;
                if (band) watchBand(/** @type {HTMLElement} */ (slot));
                // (A held band takes no margins across: see onBandSizes.)
                const values = !band || !origin ? null : bandHeld.has(slot) ? items.map(() => null) : bandNudges(/** @type {HTMLElement} */ (slot), origin, items);
                items.forEach((item, i) => {
                    if (!item.group) return;
                    if (!values) { plans.push({ node: item.node, x: item.dx, y: item.dy, vx: item.dx, left: 0, band: null }); return; }
                    // A band line that could not take its nudges keeps its groups where they are across; up and down nothing is shared.
                    const value = values[i];
                    plans.push({ node: item.node, x: value ? item.dx : 0, y: item.dy, vx: value ? value.vx : 0, left: value ? value.left : 0, band: slot });
                });
            }
            if (any) noteSnapSize(host, hostRect.width, hostRect.height);
            if (loading) awaitImages(ctrl);
        }
        snapCounters.passes++;
        snapCounters.passMs += performance.now() - started;
        return plans;
    }

    /**
     * The whole-pixel pass, writes: the nudges that changed.
     * @param {SnapPlan[]} plans
     */
    function applySnap(plans) {
        for (const plan of plans) {
            const { node } = plan;
            const was = nudges.get(node);
            // The shortest text that reads back as the same number: the margin then comes out on the layout unit meant.
            const next = { x: plan.x, y: plan.y, vx: plan.vx ? `${plan.vx}px` : '', vy: plan.y ? `${plan.y}px` : '', left: plan.left ? `${plan.left}px` : '' };
            for (const [key, name] of SNAP_PROPERTIES) {
                if ((was ? was[key] : '') === next[key]) continue;
                if (next[key]) node.style.setProperty(name, next[key]);
                else node.style.removeProperty(name);
                snapCounters.moved++;
                // A band's margins across are what could change its size (onBandSizes).
                if (plan.band && key !== 'vy') bandWrites.set(plan.band, performance.now());
            }
            if (next.vx || next.vy || next.left) nudges.set(node, next);
            else nudges.delete(node);
        }
    }

    /** The whole-pixel pass in one go: reads, then writes. */
    function flushSnap() {
        const plans = measureSnap();
        if (plans) applySnap(plans);
    }

    /**
     * Remove every representation, slot, pill and outlet a card owns.
     * @param {CardController} ctrl
     */
    function teardown(ctrl) {
        for (const group of Array.from(ctrl.nodes.keys())) removeNodes(ctrl, group);
        ctrl.pill?.remove();
        ctrl.pill = null;
        for (const child of Array.from(ctrl.host.children)) {
            if (child.classList.contains('je-tag-slot')) child.remove();
        }
        ctrl.outlet?.remove();
        ctrl.outlet = null;
        describeHidden(ctrl, []);
        ctrl.layout = null;
        ctrl.lookKey = '';
        ctrl.host.style.removeProperty('--je-tag-scale');
        ctrl.host.style.removeProperty('--je-tag-gap');
        delete ctrl.host.dataset.jeLayout;
        delete ctrl.host.dataset.jeLegacy;
        delete ctrl.host.dataset.jeLocked;
        delete ctrl.host.dataset.jeIndicatorGap;
        delete ctrl.host.dataset.jeShape;
        delete ctrl.host.dataset.jeEdge;
        delete ctrl.host.dataset.jeGenreBound;
        delete ctrl.host.dataset.jeFlow;
        // A host left live (a touch leaves its card hovered) goes with the card; the pointer still on it makes the next card live again.
        delete ctrl.host.dataset.jeLive;
        const due = restTimers.get(ctrl.host);
        if (due !== undefined) { clearTimeout(due); restTimers.delete(ctrl.host); }
        if (lingering === ctrl.host) lingering = null;
        ctrl.layered.clear();
        ctrl.kinds = '';
        ctrl.flowKinds = '';
        pendingAlike.delete(ctrl);
        pendingFreed.delete(ctrl);
        pendingSnap.delete(ctrl);
    }

    /**
     * Re-present every group of a card for the current layout settings.
     * @param {CardController} ctrl
     */
    function presentAll(ctrl) {
        ctrl.pendingPresentation = false;
        const declaredShape = shapeOfCard(ctrl.host);
        if (declaredShape) ctrl.shape = declaredShape;
        const conf = resolveLayout(ctrl);
        const shaped = shapesInUse();
        teardown(ctrl);
        ctrl.layout = conf.layout;
        ctrl.lookKey = conf.lookKey;
        ctrl.host.dataset.jeLayout = conf.layout;
        applySize(ctrl.host, conf);
        if (shaped) {
            // A card its markup doesn't classify waits for the fitting pass
            // to measure its image, so its chips don't land in the portrait
            // look first and then move.
            if (ctrl.shape === null) {
                ctrl.lookKey = '';
                scheduleFit(ctrl);
                return;
            }
            ctrl.host.dataset.jeShape = ctrl.shape;
        }
        // Settings saved before layouts keep the original web geometry
        // (tags/tag-layout-styles.js keys its legacy rules off this).
        if (conf.legacy) ctrl.host.dataset.jeLegacy = '1';
        if (reservesCaption(conf, ctrl.host) && !isIgnoredContext(ctrl.host)) {
            const outlet = ensureOutlet(ctrl);
            if (outlet) applySize(outlet, conf);
        }
        if (conf.locked) ctrl.host.dataset.jeLocked = '1';
        // Corners edge spacing (tags/tag-layout-styles.js); the default inset has no marker.
        if (conf.layout === 'corners' && conf.edge && conf.edge !== 'default') ctrl.host.dataset.jeEdge = conf.edge;
        // Waiting for item data: keep the groups, show none yet.
        if (isAwaiting(ctrl.host)) return;
        const groups = Array.from(ctrl.groups.keys()).sort((a, b) => rankOf(ctrl, conf, a) - rankOf(ctrl, conf, b));
        for (const group of groups) presentGroup(ctrl, conf, group);
        refreshPill(ctrl, conf);
        syncIndicatorGap(ctrl, conf);
        syncFlow(ctrl, conf);
        scheduleFit(ctrl);
        scheduleSnap(ctrl);
        // Poster preset: the card's colours follow its artwork (tags/tag-poster-colours.js).
        JE.tagPosterColours?.track(ctrl.host);
    }

    // ── Fitting ────────────────────────────────────────────────────────
    // What fits on a card depends on its rendered size, which only the
    // browser knows. After cards are presented, one pass after the next
    // paint measures every card queued by then — reads and writes batched
    // across the page to avoid a layout per card — and hides what does not
    // fit, never half a chip or fact:
    //   - the summary pill's lowest-priority facts;
    //   - in the caption strip, the bottom band and the hover reveal, chips
    //     past their two rows (fewer when the reveal's share of the card
    //     height has room for less), lowest priority first, behind a "+N"
    //     chip whose title names them;
    //   - centre anchors' whole chips, in at most two rows or one side column,
    //     within budgets measured between occupied corners and Jellyfin
    //     overlays, with omitted chips counted in "+N".
    // It also switches bands on cards narrower than NARROW_CARD_PX to compact
    // labels. The four original corner stacks keep their geometry, except a
    // card saved before layouts with an exact top-right container below
    // another container: the indicator offset depends on the measured height
    // of the containers above it (indicatorGapsToMeasure).

    /**
     * Whether a slot still holds any group representation.
     * @param {Element} slotEl
     * @returns {boolean}
     */
    function holdsGroups(slotEl) {
        return Array.from(slotEl.children).some((c) => !!(/** @type {HTMLElement} */ (c).dataset.jeGroup));
    }

    /**
     * A slot's "+N" overflow chip, or null.
     * @param {Element} slotEl
     * @returns {HTMLElement|null}
     */
    function moreChipOf(slotEl) {
        const last = slotEl.lastElementChild;
        return last && last.classList.contains('je-tag-more') ? /** @type {HTMLElement} */ (last) : null;
    }

    /**
     * The wrapping slots of a card that are limited to FIT_MAX_ROWS rows.
     * @param {CardController} ctrl
     * @returns {HTMLElement[]}
     */
    function rowSlots(ctrl) {
        const slots = [];
        if (ctrl.outlet && ctrl.outlet.isConnected) slots.push(ctrl.outlet);
        const wrapping = ctrl.layout === 'bands' ? 'bottom' : 'hover';
        for (const child of ctrl.host.children) {
            if (child.classList.contains('je-tag-slot') && (/** @type {HTMLElement} */ (child).dataset.jeSlot === wrapping
                || (ctrl.layout === 'corners' && CENTRE_SLOTS.has(/** @type {HTMLElement} */ (child).dataset.jeSlot || '')))) {
                slots.push(/** @type {HTMLElement} */ (child));
            }
        }
        return slots;
    }

    /**
     * Caption's poster stack, which also holds the caption groups on cards with
     * no title block (list rows): fitted to the image's height with a "+N".
     * @param {CardController} ctrl
     * @returns {HTMLElement[]}
     */
    function posterStack(ctrl) {
        const slot = ctrl.layout === 'caption' ? ctrl.host.querySelector(':scope > .je-tag-slot[data-je-slot="poster"]') : null;
        return slot ? [/** @type {HTMLElement} */ (slot)] : [];
    }

    /**
     * The chips of a wrapping slot in display order (its groups flow as one
     * row of chips, in priority order).
     * @param {HTMLElement} slotEl
     * @returns {HTMLElement[]}
     */
    function slotChips(slotEl) {
        const chips = [];
        for (const child of slotEl.children) {
            if (/** @type {HTMLElement} */ (child).dataset.jeGroup) chips.push(.../** @type {HTMLElement[]} */ (Array.from(child.children)));
        }
        return chips;
    }

    /**
     * A chip's name for the "+N" chip's title: its title or alt text (genre
     * icons, flags), its rating number, or its text.
     * @param {HTMLElement} chip
     * @returns {string}
     */
    function chipLabel(chip) {
        return chip.getAttribute('title') || chip.getAttribute('alt')
            || chip.querySelector('.rating-text')?.textContent?.trim()
            || (chip.textContent || '').trim();
    }

    /**
     * Which chips a wrapping row shows within maxRows rows. When they do not
     * all fit, chips are placed in priority order the way flex-wrap lays
     * them out (a chip joins the current row if it fits after the gap, else
     * starts the next row), keeping room for the "+N" chip at the end of the
     * last row. The first chip with no room left ends the row: it and every
     * chip after it are hidden, so what is shown is always a prefix of the
     * priority order and removing a chip (or a whole group) can only let more
     * of the others in, never fewer. A chip that can never be shown (wider
     * than a whole row; in a single row, too wide to sit beside "+N") is
     * skipped on its own and does not end the row.
     * @param {number[]} widths - Chip widths in display order.
     * @param {number} available - Content width of the row.
     * @param {number} gap - Gap between chips.
     * @param {number} maxRows
     * @param {number} moreWidth - Width of the "+N" chip.
     * @param {number[]} [rowsOut] - Filled with each chip's row (1-based; 0 when hidden).
     * @param {{row: number}} [moreOut] - Receives the row the "+N" chip lands on
     *   (0 when every chip is shown): the last row with chips when it has room
     *   after them, else the row below, which flex wraps it onto.
     * @returns {boolean[]} Per chip, whether it is shown.
     */
    function chipsThatFit(widths, available, gap, maxRows, moreWidth, rowsOut, moreOut) {
        // Flex wraps a chip that overflows by any fraction of a pixel.
        const fits = (need, room) => need <= room + 0.01;
        /** @type {number[]} */
        const rowOf = [];
        let rows = 0;
        let x = 0;
        for (const w of widths) {
            if (rows === 0 || !fits(x + gap + w, available)) { rows++; x = w; } else x += gap + w;
            rowOf.push(rows);
        }
        if (rows <= maxRows && widths.every((w) => fits(w, available))) {
            rowsOut?.push(...rowOf);
            if (moreOut) moreOut.row = 0;
            return widths.map(() => true);
        }
        const roomOn = (row) => (row === maxRows ? available - gap - moreWidth : available);
        // A chip that could never be shown (wider than a whole row; in a single row, too wide to sit
        // beside "+N") is skipped on its own and does not end the row.
        const usable = (w) => fits(w, maxRows === 1 ? roomOn(1) : available);
        let row = 1;
        x = 0;
        let ended = false;
        const shown = widths.map((w) => {
            if (maxRows > 0 && !ended && usable(w)) {
                if (fits(x === 0 ? w : x + gap + w, roomOn(row))) {
                    x = x === 0 ? w : x + gap + w;
                    rowsOut?.push(row);
                    return true;
                }
                if (row < maxRows && x > 0 && fits(w, roomOn(row + 1))) {
                    row++;
                    x = w;
                    rowsOut?.push(row);
                    return true;
                }
                ended = true;
            }
            rowsOut?.push(0);
            return false;
        });
        // Room for "+N" is only reserved on the last allowed row; when the shown
        // chips stop on an earlier row it wraps below them unless it fits after them.
        if (moreOut) moreOut.row = x === 0 || fits(x + gap + moreWidth, available) ? Math.max(1, row) : row + 1;
        return shown;
    }

    /**
     * The content width a wrapping slot lays its rows out in (reads only).
     * clientWidth is rounded to whole pixels, but grid cards rarely are, and
     * flex wraps a chip that overflows by any fraction of a pixel: read the
     * used width instead.
     * @param {HTMLElement} slotEl
     * @param {CSSStyleDeclaration} style - The slot's computed style.
     * @returns {number}
     */
    function rowWidth(slotEl, style) {
        const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
        const width = parseFloat(style.width);
        if (!Number.isFinite(width)) return slotEl.clientWidth - pad;
        return style.boxSizing === 'border-box'
            ? width - pad - (parseFloat(style.borderLeftWidth) || 0) - (parseFloat(style.borderRightWidth) || 0)
            : width;
    }

    /**
     * How many rows a wrapping slot has room for: the most rows r whose height still fits even
     * if they are the slot's r tallest chips ("+N" included). It does not depend on which chips
     * end up sharing a row, so removing a chip can only keep or raise it (reads nothing).
     * @param {number[]} heights - Chip heights.
     * @param {number} moreHeight
     * @param {number} limit - Height the rows must fit in.
     * @param {number} rowGap
     * @returns {number} 0..FIT_MAX_ROWS
     */
    function rowBudget(heights, moreHeight, limit, rowGap) {
        const tallest = [moreHeight, ...heights].filter((h) => h > 0).sort((a, b) => b - a);
        if (!tallest.length) return FIT_MAX_ROWS;
        for (let rows = FIT_MAX_ROWS; rows >= 1; rows--) {
            const height = tallest.slice(0, rows).reduce((sum, h) => sum + h, 0) + rowGap * (rows - 1);
            if (height <= limit + 0.01) return rows;
        }
        return 0;
    }

    /** @type {Set<CardController>} cards waiting for the next fitting pass */
    const pendingFit = new Set();
    let fitScheduled = false;
    let fitting = false;

    /** Inline custom property: how far down its slot an exact top-right container sits without its margin. */
    const INDICATOR_BEFORE = '--je-indicator-before';

    /**
     * The top-right slot of a corners card saved before layouts, when it has
     * a container set to exactly top-right whose indicator margin needs a
     * measurement: one right below a container that is not (one below an
     * exact container already clears the indicator: the stylesheet default
     * gives it no margin), or one that kept an earlier measurement (it may
     * have moved since). Null otherwise.
     * @param {CardController} ctrl
     * @returns {HTMLElement|null}
     */
    function indicatorGapsToMeasure(ctrl) {
        if (ctrl.layout !== 'corners' || ctrl.host.dataset.jeLegacy !== '1') return null;
        for (const child of ctrl.host.children) {
            const slot = /** @type {HTMLElement} */ (child);
            if (!slot.classList.contains('je-tag-slot') || slot.dataset.jeSlot !== 'tr') continue;
            const items = /** @type {HTMLElement[]} */ (Array.from(slot.children));
            const needs = items.some((el, i) => !!el.dataset.jeIndicatorGap
                && ((i > 0 && !items[i - 1].dataset.jeIndicatorGap) || !!el.style.getPropertyValue(INDICATOR_BEFORE)));
            return needs ? slot : null;
        }
        return null;
    }

    /**
     * Whether the fitting pass must measure a card's shape: its markup
     * doesn't classify it and some look depends on the shape. Measured
     * shapes are read again on the next fit, since responsive images can
     * change aspect ratio without changing their item identity.
     * @param {CardController} ctrl
     * @returns {boolean}
     */
    function needsShape(ctrl) {
        return shapeOfCard(ctrl.host) === null && shapesInUse();
    }

    /**
     * Queue a card for the next fitting pass (cards that need one only).
     * @param {CardController} ctrl
     */
    function scheduleFit(ctrl) {
        if (fitting || !(FIT_LAYOUTS.has(ctrl.layout || '') || centreSlots(ctrl).length || cornerLanguageGroups(ctrl).length || indicatorGapsToMeasure(ctrl) || needsShape(ctrl) || needsRadius(ctrl))) return;
        watchFonts();
        pendingFit.add(ctrl);
        // The pass measures the layout as it is without the whole-pixel nudges, which are worked out again after it.
        unsnap(ctrl);
        watchSize(ctrl.host);
        if (fitScheduled) return;
        fitScheduled = true;
        if (typeof JE.core.dom?.afterNextPaint === 'function') JE.core.dom.afterNextPaint(flushFit);
        else requestAnimationFrame(flushFit);
    }

    /** @type {ResizeObserver|null} one observer over every card that needed a fit (created on first use) */
    let sizeObserver = null;
    /**
     * host → its content-box size as last observed while laid out (`observed`
     * width, `observedHeight`), and the size its last fit used (`fitted`,
     * `fittedHeight`; -1: not known yet; 0: the fit skipped it because it was
     * not laid out). The height counts as well as the width: a measured card
     * shape and the vertical budgets (centre rows, column limits) follow it.
     * Observations compare with the fitted size, never with the previous
     * observation, so changes below a pixel add up.
     * `measured` is the size a pass read when it was a pixel or more off the
     * last observation (the card changed after the frame observed it): the
     * next observation reports that change, and is the size that pass fitted.
     * `snapWidth` and `snapHeight` are the size the whole-pixel pass last
     * measured the card at (noteSnapSize; undefined: it never did).
     * `boxWidth` and `boxHeight` are the border box as last observed (scaled).
     * @type {WeakMap<HTMLElement, {observed: number, observedHeight: number, fitted: number, fittedHeight: number, measured: {width: number, height: number}|null, snapWidth?: number, snapHeight?: number, boxWidth?: number, boxHeight?: number}>}
     */
    const fittedWidths = new WeakMap();
    /** Observed sizes closer than this are the same size (float noise, below a layout unit). */
    const SAME_WIDTH_PX = 0.01;

    /**
     * Refit a card whenever its own size changes, not only when the window
     * resizes: a cached view shown again (0 → N), a card measured while its
     * view was hidden, a scrollbar appearing. Cards scheduleFit accepted are
     * watched, and cards the whole-pixel pass measured (noteSnapSize); a
     * card that never needed a fit still never starts fitting (scheduleFit
     * turns it away).
     * @param {HTMLElement} host
     */
    function watchSize(host) {
        if (typeof ResizeObserver !== 'function' || fittedWidths.has(host)) return;
        sizeObserver ??= new ResizeObserver(refitOnSizeChange);
        fittedWidths.set(host, { observed: -1, observedHeight: -1, fitted: -1, fittedHeight: -1, measured: null });
        sizeObserver.observe(host);
    }

    /** @param {HTMLElement} host */
    function unwatchSize(host) {
        if (!fittedWidths.has(host)) return;
        fittedWidths.delete(host);
        sizeObserver?.unobserve(host);
    }

    /**
     * ResizeObserver callback. The fit's own writes never change the host's
     * size (it is inset over the card), and the size the last fit used is
     * skipped, so it cannot loop;
     * the refit itself goes through scheduleFit's batched pass. A hidden view
     * (width 0) is not recorded: shown again at the width it was fitted for,
     * its cards need no pass.
     * @param {ResizeObserverEntry[]} entries
     */
    function refitOnSizeChange(entries) {
        for (const entry of entries) {
            const host = /** @type {HTMLElement} */ (entry.target);
            const ctrl = controllers.get(host);
            const sizes = fittedWidths.get(host);
            if (!ctrl || !sizes || !host.isConnected) { unwatchSize(host); continue; }
            const width = entry.contentRect.width;
            const height = entry.contentRect.height;
            if (width <= 0) continue;
            // Its resting layout was left undecided while it had no size (a page drawn hidden).
            if (unmeasured.delete(ctrl)) syncFlow(ctrl, resolveLayout(ctrl));
            sizes.observed = width;
            sizes.observedHeight = height;
            // The whole box as it is laid out (scaled), where the browser says.
            const box = entry.borderBoxSize && entry.borderBoxSize[0];
            sizes.boxWidth = box ? box.inlineSize : undefined;
            sizes.boxHeight = box ? box.blockSize : undefined;
            // Another size than the whole-pixel pass measured at (flushSnap): the card's containers lie elsewhere.
            if (sizes.snapWidth !== undefined && (Math.abs(width - sizes.snapWidth) >= SNAP_SAME_PX || Math.abs(height - /** @type {number} */ (sizes.snapHeight)) >= SNAP_SAME_PX)) {
                sizes.snapWidth = width;
                sizes.snapHeight = height;
                snapAgain(ctrl);
            }
            // The first observation reports the size the queued fit is about to use.
            if (sizes.fitted < 0) { sizes.fitted = width; sizes.fittedHeight = height; continue; }
            // The change the last pass already measured and fitted (in whole pixels).
            const measured = sizes.measured;
            sizes.measured = null;
            if (measured && Math.abs(width - measured.width) < 1 && Math.abs(height - measured.height) < 1) {
                sizes.fitted = width;
                sizes.fittedHeight = height;
                continue;
            }
            if (Math.abs(width - sizes.fitted) < SAME_WIDTH_PX && Math.abs(height - sizes.fittedHeight) < SAME_WIDTH_PX) continue;
            scheduleFit(ctrl);
        }
    }

    /**
     * The inset (CSS px) of a card's corners edge spacing.
     * @param {CardController} ctrl
     * @returns {number}
     */
    function edgeOf(ctrl) {
        const edge = ctrl.layout === 'corners' ? ctrl.host.dataset.jeEdge : undefined;
        return edge && Object.hasOwn(EDGE_SPACINGS, edge) ? EDGE_SPACINGS[edge] : EDGE_SPACINGS.default;
    }

    /**
     * Whether a flush card still needs its artwork's corner radius, which
     * the host clips to so no chip paints outside the card.
     * @param {CardController} ctrl
     * @returns {boolean}
     */
    function needsRadius(ctrl) {
        return ctrl.host.dataset.jeEdge === 'flush' && !ctrl.host.style.getPropertyValue('--je-card-radius');
    }

    /**
     * The corner radius of the artwork a card's tags sit on (reads only):
     * the card's image container, else the element the host sits in (a
     * list row's image, the settings panel's sample cards).
     * @param {CardController} ctrl
     * @returns {string}
     */
    function cardRadiusOf(ctrl) {
        const parent = ctrl.host.parentElement;
        const art = (parent?.classList.contains('cardScalable') && parent.querySelector('.cardImageContainer')) || parent;
        if (!art) return '0px';
        const style = getComputedStyle(art);
        return style.borderTopLeftRadius || style.borderRadius.split(' ')[0] || '0px';
    }

    /** Run the fitting pass for every queued card that is still on the page. */
    function flushFit() {
        fitScheduled = false;
        const list = Array.from(pendingFit).filter((c) => c.host.isConnected && controllers.get(c.host) === c);
        pendingFit.clear();
        if (list.length === 0) return;
        fitting = true;
        try {
            // Reads: cards not laid out (hidden, detached tab) are left as they
            // are. The image's height shapes only cards whose shape is measured.
            const widths = list.map((ctrl) => ctrl.host.clientWidth);
            const hostHeights = list.map((ctrl, i) => (widths[i] > 0 ? ctrl.host.clientHeight : 0));
            // The size this pass fits at, in the observer's units: its latest observation
            // (delivered before this pass's paint), or 0 for a card left unfitted.
            list.forEach((ctrl, i) => {
                const sizes = fittedWidths.get(ctrl.host);
                if (!sizes) return;
                sizes.fitted = widths[i] > 0 ? sizes.observed : 0;
                sizes.fittedHeight = widths[i] > 0 ? sizes.observedHeight : 0;
                // Changed after the frame observed it: the next observation is this pass's size.
                const moved = widths[i] > 0 && sizes.observed >= 0
                    && (Math.abs(widths[i] - sizes.observed) >= 1 || Math.abs(hostHeights[i] - sizes.observedHeight) >= 1);
                sizes.measured = moved ? { width: widths[i], height: hostHeights[i] } : null;
            });
            const heights = list.map((ctrl, i) => (needsShape(ctrl) ? hostHeights[i] : 0));
            const radii = list.map((ctrl, i) => (widths[i] > 0 && needsRadius(ctrl) ? cardRadiusOf(ctrl) : null));
            const shown = list.filter((ctrl, i) => widths[i] > 0);
            // Writes: a card whose shape was measured is presented in its
            // shape's look (one not laid out as a portrait, measured again
            // next time); bands that crossed the narrow-card width re-present
            // with the other labels; then show what an earlier pass hid, and
            // give every wrapping slot its "+N" chip, so both are measured afresh.
            const presented = new Set();
            const narrowed = new Set();
            list.forEach((ctrl, i) => {
                const narrow = widths[i] > 0 && widths[i] < NARROW_CARD_PX;
                if (widths[i] === 0 || narrow === !!ctrl.narrow) return;
                ctrl.narrow = narrow;
                narrowed.add(ctrl);
            });
            list.forEach((ctrl, i) => {
                if (!needsShape(ctrl)) return;
                const shape = widths[i] > 0 ? shapeOfSize(widths[i], heights[i]) : 'portrait';
                const changed = shape !== ctrl.shape;
                ctrl.shape = shape;
                if (changed) { presentAll(ctrl); presented.add(ctrl); }
            });
            for (const ctrl of narrowed) {
                if (ctrl.layout === 'bands' && !presented.has(ctrl)) presentAll(ctrl);
            }
            list.forEach((ctrl, i) => { if (radii[i] !== null) ctrl.host.style.setProperty('--je-card-radius', radii[i]); });
            for (const ctrl of shown) prepareFit(ctrl);
            // Language columns yield whole chips before centre budgets are read,
            // keeping a full rating value or a readable overflow chip beside them.
            const languages = shown.map(measureCornerLanguages);
            languages.forEach(applyChipRows);
            // Read every occupied corner before writing centre-anchor budgets.
            const anchors = shown.map(measureAnchors);
            shown.forEach((ctrl, i) => applyAnchors(anchors[i]));
            // Reads, then writes.
            const plans = shown.map((ctrl, i) => {
                const plan = measureFit(ctrl);
                plan.rows.unshift(...languages[i]);
                return plan;
            });
            shown.forEach((ctrl, i) => applyFit(ctrl, plans[i]));
        } finally {
            fitting = false;
        }
        // What was fitted is laid out by the next frame: its whole-pixel nudges are measured once the page is at rest again.
        for (const ctrl of list) scheduleSnap(ctrl);
        // Genre names asked for while this pass was pending, and those of revealed
        // cards it changed, are bounded against the fitted chips.
        const bound = new Set(genreAfterFit);
        genreAfterFit.clear();
        for (const ctrl of list) if (ctrl.host.dataset.jeGenreBound && isRevealed(ctrl.host)) bound.add(ctrl.host);
        for (const host of bound) if (host.isConnected) fitReveal(host);
    }

    /** @param {CardController} ctrl @returns {HTMLElement[]} Only the five new anchors. */
    function centreSlots(ctrl) {
        return ctrl.layout === 'corners' ? Array.from(ctrl.host.children).filter((el) => CENTRE_SLOTS.has(/** @type {HTMLElement} */ (el).dataset.jeSlot || '')) : [];
    }

    /**
     * Measure corner contents and Jellyfin overlays, never the full-inset slot
     * boxes. Reads for the whole batch precede applyAnchors' writes.
     * @param {CardController} ctrl
     * @returns {Array<{el: HTMLElement, reserve: number, top: number, bottom: number}>}
     */
    function measureAnchors(ctrl) {
        const centres = centreSlots(ctrl);
        if (!centres.length) return [];
        const conf = resolveLayout(ctrl);
        const gap = 4 * TAG_SCALES[conf.tagScale] * TAG_GAPS[conf.tagGap];
        const edge = edgeOf(ctrl);
        const host = ctrl.host.getBoundingClientRect();
        const boxes = {};
        for (const el of ctrl.host.children) {
            const slot = /** @type {HTMLElement} */ (el).dataset.jeSlot;
            if (!['tl', 'tr', 'bl', 'br'].includes(slot || '')) continue;
            boxes[slot] = Array.from(el.children).filter((g) => /** @type {HTMLElement} */ (g).dataset.jeGroup).map((g) => g.getBoundingClientRect());
        }
        /** @param {string[]} slots @returns {number} Symmetric horizontal reserve. */
        const width = (slots) => Math.max(edge, ...slots.flatMap((s) => (boxes[s] || []).map((b) => s.endsWith('l') ? b.right - host.left + gap : host.right - b.left + gap)));
        /** @param {string[]} slots @returns {number} Symmetric vertical reserve. */
        const height = (slots) => Math.max(edge, ...slots.flatMap((s) => (boxes[s] || []).map((b) => s.startsWith('t') ? b.bottom - host.top + gap : host.bottom - b.top + gap)));
        const scalable = ctrl.host.parentElement;
        const progress = scalable?.querySelector('.itemProgressBar, .cardProgressBar, .cardProgress');
        const flush = conf.edge === 'flush';
        const bottom = progress ? Math.max(edge, host.bottom - progress.getBoundingClientRect().top + (flush ? 0 : gap)) : edge;
        let top = edge;
        const cornerReserve = width(['tl', 'tr']);
        let topReserve = cornerReserve;
        let overlayBottom = 0;
        // A flush status chip (Leaving soon, Just added) sits over the count and watched badges, at the top edge,
        // instead of working around them (see the z-index rule in tag-layout-styles.js).
        const statusRow = flush && centres.find((el) => el.dataset.jeSlot === 'tc');
        const overBadges = !!statusRow && !!slotChips(statusRow)[0]?.classList?.contains('status-tag');
        for (const overlay of overBadges ? [] : scalable?.querySelectorAll('.cardIndicators > *, .countIndicator, .playedIndicator') || []) {
            // Jellyfin sometimes wraps a tiny indicator in a full-width box.
            // Its leaf supplies the actual obstruction, rather than that box.
            if (flush && overlay.querySelector('.countIndicator, .playedIndicator')) continue;
            const b = overlay.getBoundingClientRect();
            if (flush && (!b.width || !b.height)) continue;
            if (b.bottom <= host.top || b.top >= host.top + host.height / 3) continue;
            overlayBottom = Math.max(overlayBottom, b.bottom - host.top + gap);
            const middle = host.left + host.width / 2;
            if (b.left < middle && b.right > middle) top = Math.max(top, b.bottom - host.top + gap);
            else topReserve = Math.max(topReserve, b.right <= middle ? b.right - host.left + gap : host.right - b.left + gap);
        }
        if (flush) {
            const row = centres.find(el => el.dataset.jeSlot === 'tc');
            const first = row && slotChips(row)[0];
            const firstWidth = first?.getBoundingClientRect().width || 0;
            // Prefer the gap between corner indicators. Only a first chip that
            // cannot fit there moves below the obstructions and gets full width.
            if (top > 0 || firstWidth > host.width - 2 * topReserve + 0.01) {
                // Below them only while the row stays in the image's top half
                // (a short image has no room there): else it keeps its place.
                const below = Math.max(overlayBottom, height(['tl', 'tr']));
                if (below + (first?.getBoundingClientRect().height || 0) <= host.height / 2 + 0.01) {
                    top = below;
                    topReserve = 0;
                }
            } else top = 0;
        }
        // On a short image a tall column of the other edge (languages
        // bottom-left, a status column top-right) reaches into a centre row's
        // band: the row keeps clear of it too.
        const crossing = (slots, from, to) => Math.max(0, ...slots.flatMap((s) => (boxes[s] || [])
            .filter((b) => b.bottom - host.top > from && b.top - host.top < to)
            .map((b) => s.endsWith('l') ? b.right - host.left + gap : host.right - b.left + gap)));
        const topRow = top + centreRowLimit(host.height, top);
        const bottomRow = host.height - bottom - centreRowLimit(host.height, bottom);
        topReserve = Math.max(topReserve, crossing(['bl', 'br'], top, topRow));
        const bottomReserve = Math.max(width(['bl', 'br']), crossing(['tl', 'tr'], bottomRow, host.height - bottom));
        return centres.map((el) => {
            const slot = el.dataset.jeSlot;
            return { el, top, bottom, reserve: slot === 'tc' ? topReserve : slot === 'bc' ? bottomReserve : slot === 'ml' ? height(['tl', 'bl']) : slot === 'mr' ? height(['tr', 'br']) : edge };
        });
    }

    /** @param {ReturnType<typeof measureAnchors>} anchors Write the measured budgets. */
    function applyAnchors(anchors) {
        for (const { el, reserve, top, bottom } of anchors) {
            el.style.setProperty('--je-anchor-reserve', `${reserve}px`);
            el.style.setProperty('--je-anchor-top', `${top}px`);
            el.style.setProperty('--je-anchor-bottom', `${bottom}px`);
            el.toggleAttribute('data-je-flush-detached', el.dataset.jeSlot === 'tc' && top > 0);
        }
    }

    /**
     * Corner language columns containing boxed chips; plain legacy flags keep
     * their geometry. Other layouts already fit their shared wrapping rows.
     * @param {CardController} ctrl
     * @returns {HTMLElement[]}
     */
    function cornerLanguageGroups(ctrl) {
        return ctrl.layout === 'corners' ? Array.from(ctrl.host.querySelectorAll(':scope > .je-tag-slot:is([data-je-slot="tl"], [data-je-slot="tr"], [data-je-slot="bl"], [data-je-slot="br"]) > [data-je-group="language"]'))
            .filter(group => group.querySelector('.language-chip') && Array.from(ctrl.host.children)
                .some(slot => slot.dataset.jeSlot === (group.parentElement.dataset.jeSlot.startsWith('t') ? 'tc' : 'bc') && slot.querySelector('.rating-tag'))) : [];
    }

    /**
     * Fit boxed language columns around a centred rating row. Its first rating
     * needs its entire intrinsic width; when that cannot coexist with the first
     * language chip, reserve the centre's +N width instead. Caps are applied
     * before this pass, and the first language chip always stays whole.
     * @param {CardController} ctrl
     * @returns {FitPlan['rows']}
     */
    function measureCornerLanguages(ctrl) {
        const rows = [];
        const conf = resolveLayout(ctrl);
        const gap = 4 * TAG_SCALES[conf.tagScale] * TAG_GAPS[conf.tagGap];
        const inner = Math.max(0, ctrl.host.clientWidth - 2 * edgeOf(ctrl));
        for (const group of cornerLanguageGroups(ctrl)) {
            const slot = group.parentElement.dataset.jeSlot;
            const centre = Array.from(ctrl.host.children).find(el => el.dataset.jeSlot === (slot.startsWith('t') ? 'tc' : 'bc'));
            const rating = centre?.querySelector('.rating-tag');
            const centreMore = centre && moreChipOf(centre);
            const more = moreChipOf(group);
            if (!rating || !centreMore || !more) continue;
            const chips = Array.from(group.children).filter(chip => chip !== more);
            if (!chips.length) continue;
            const rects = chips.map(chip => chip.getBoundingClientRect());
            const ratingWidth = rating.getBoundingClientRect().width;
            const moreRect = more.getBoundingClientRect();
            const languageMinimum = Math.max(rects[0].width, chips.length > 1 ? moreRect.width : 0);
            const fullRoom = (inner - ratingWidth) / 2 - gap;
            const minimum = languageMinimum <= fullRoom ? Math.max(ratingWidth, centreMore.getBoundingClientRect().width) : centreMore.getBoundingClientRect().width;
            const available = Math.max(rects[0].width, (inner - minimum) / 2 - gap);
            const height = ctrl.host.clientHeight * 0.9;
            const rowGap = parseFloat(getComputedStyle(group).rowGap) || 0;
            const shown = chipsThatFit(rects.map((rect, i) => i === 0 || rect.width <= available + 0.01 ? rect.height : Infinity), height, rowGap, 1, moreRect.height);
            shown[0] = true;
            rows.push({ slot: group, chips, shown, more: moreRect.width <= available + 0.01 && rects[0].height + rowGap + moreRect.height <= height });
        }
        return rows;
    }

    /**
     * Undo an earlier pass and put a "+N" chip (sized for the worst case)
     * last in every wrapping slot that has chips (writes only).
     * @param {CardController} ctrl
     */
    function prepareFit(ctrl) {
        ctrl.host.querySelector(':scope > .je-tag-slot[data-je-slot="corner"]')?.style.removeProperty(STACK_LIFT);
        for (const root of [ctrl.host, ctrl.outlet]) {
            root?.querySelectorAll('[data-je-overflow]').forEach((el) => el.removeAttribute('data-je-overflow'));
            // Restore the intrinsic markup before any measurements.
            root?.querySelectorAll('.je-tag-fit-text').forEach((text) => text.replaceWith(...text.childNodes));
            root?.querySelectorAll('[data-je-fit-width]').forEach((el) => {
                el.removeAttribute('data-je-fit-width');
                el.style.removeProperty('--je-chip-fit-width');
            });
        }
        const languages = cornerLanguageGroups(ctrl);
        for (const slotEl of [...rowSlots(ctrl), ...languages, ...posterStack(ctrl)]) {
            const count = languages.includes(slotEl) ? Array.from(slotEl.children).filter(el => !el.classList.contains('je-tag-more')).length : slotChips(slotEl).length;
            let more = moreChipOf(slotEl) || slotEl.querySelector(':scope > .je-tag-more');
            if (count === 0) { more?.remove(); continue; }
            if (!more) {
                more = document.createElement('span');
                more.className = 'je-tag-more';
            }
            if (more !== slotEl.lastElementChild) slotEl.appendChild(more);
            const text = `+${count}`;
            if (more.textContent !== text) more.textContent = text;
        }
    }

    /**
     * @typedef {Object} FitPlan
     * @property {number} pillFacts - Pill facts to keep (-1 = no pill).
     * @property {Array<{slot: HTMLElement, chips: HTMLElement[], shown: boolean[], more: boolean, width?: number, firstWidth?: number, fittedRows?: number[], fittedMoreRow?: number}>} rows -
     *   Wrapping slots; `more` is false when not even the "+N" chip has room.
     * @property {Array<{el: HTMLElement, before: number|null}>} indicator - Exact top-right containers
     *   of a corners card saved before layouts, with how far down their slot they sit unmoved
     *   (null: the stylesheet default).
     * @property {Array<{chip: HTMLElement, width: number}>} stacks - Stack chips wider than their slot,
     *   with the width their label is ellipsized to.
     * @property {{slot: HTMLElement, lift: number, hidden: HTMLElement[]}|null} lift - Minimal's corner
     *   stack, how far it rises to clear the quality dots (0: it stays in its corner) and its chips
     *   left for the hover reveal (no room inside the image).
     */

    /**
     * The height a wrapping slot has for its chip rows, or null when it is not
     * limited (reads only). A slot with a max-height is: the hover reveal,
     * held to the bottom 40% of the card. Its rows must fit inside that height
     * less its padding; on a card too short for even one row that way (a small
     * landscape thumbnail), one row may sit in the top padding, which is only
     * the scrim's fade-in, while it still fits above the bottom padding. So are
     * the bottom band (bandRoom) and the caption strip, whose fixed two-row
     * height (no vertical padding) clips anything below it.
     * @param {CardController} ctrl
     * @param {CSSStyleDeclaration} style - The slot's computed style.
     * @param {HTMLElement} slotEl
     * @returns {{inside: number, oneRow: number, gap: number}|null}
     */
    function rowRoom(ctrl, style, slotEl) {
        const raw = style.maxHeight;
        if (slotEl === ctrl.outlet) {
            const height = parseFloat(style.height);
            return height > 0 ? { inside: height, oneRow: height, gap: parseFloat(style.rowGap) || 0 } : null;
        }
        if (!raw || raw === 'none') return ctrl.layout === 'bands' && slotEl.dataset.jeSlot === 'bottom' ? bandRoom(ctrl, style) : null;
        let limit = parseFloat(raw);
        if (raw.endsWith('%')) {
            // The slot is positioned in the host, which covers the image.
            const height = ctrl.host.clientHeight;
            if (!(height > 0)) return null;
            limit = (limit / 100) * height;
        }
        if (!Number.isFinite(limit)) return null;
        const padTop = parseFloat(style.paddingTop) || 0;
        const padBottom = parseFloat(style.paddingBottom) || 0;
        return { inside: limit - padTop - padBottom, oneRow: limit - padBottom, gap: parseFloat(style.rowGap) || 0 };
    }

    /**
     * The bottom band's rows end a gap below the top band's lowest chip; on a
     * short image (an episode still at a larger tag size) that is less than its
     * two rows. Its top padding is only the scrim's fade and may run under the
     * top band. Null when the top band is empty or the card not laid out (reads only).
     * @param {CardController} ctrl
     * @param {CSSStyleDeclaration} style - The bottom band's computed style.
     * @returns {{inside: number, oneRow: number, gap: number}|null}
     */
    function bandRoom(ctrl, style) {
        const height = ctrl.host.clientHeight;
        const top = ctrl.host.querySelector(':scope > .je-tag-slot[data-je-slot="top"]');
        const bottoms = Array.from(top?.querySelectorAll(':scope > [data-je-group] > *') || [])
            .map((chip) => chip.getBoundingClientRect()).filter((r) => r.height > 0).map((r) => r.bottom);
        if (!(height > 0) || !bottoms.length) return null;
        const below = Math.max(...bottoms) - ctrl.host.getBoundingClientRect().top;
        const gap = parseFloat(style.rowGap) || 0;
        const inside = height - (parseFloat(style.paddingBottom) || 0) - below - gap;
        return { inside, oneRow: inside, gap };
    }

    /**
     * Height of the rows a fit lays out: each row as tall as its tallest
     * shown chip, the "+N" chip (when chips are hidden) on the last row.
     * @param {boolean[]} shown
     * @param {number[]} rows - Row per chip (chipsThatFit's rowsOut).
     * @param {number[]} heights - Chip heights.
     * @param {number} moreHeight
     * @param {number} gap - Gap between rows.
     * @param {number} moreRow - Row the "+N" chip lands on (chipsThatFit's moreOut), 0 when none.
     * @returns {number}
     */
    function rowsHeight(shown, rows, heights, moreHeight, gap, moreRow) {
        /** @type {number[]} */
        const tallest = [];
        shown.forEach((on, i) => { if (on) tallest[rows[i] - 1] = Math.max(tallest[rows[i] - 1] || 0, heights[i]); });
        if (shown.includes(false) && moreRow > 0) tallest[moreRow - 1] = Math.max(tallest[moreRow - 1] || 0, moreHeight);
        const used = tallest.filter((h) => h !== undefined);
        return used.reduce((sum, h) => sum + h, 0) + gap * Math.max(0, used.length - 1);
    }

    /**
     * Measure a card (reads only).
     * @param {CardController} ctrl
     * @returns {FitPlan}
     */
    function measureFit(ctrl) {
        const plan = { pillFacts: ctrl.pill ? pillFactsThatFit(ctrl.pill) : -1, rows: measurePosterStack(ctrl), indicator: measureIndicatorGaps(ctrl), stacks: measureStacks(ctrl), lift: measureCornerLift(ctrl) };
        const slots = rowSlots(ctrl);
        const sides = new Map(slots.filter(el => ['ml', 'mr'].includes(el.dataset.jeSlot || ''))
            .map(el => [el.dataset.jeSlot, slotChips(el).map(chip => chip.getBoundingClientRect())]));
        const conf = resolveLayout(ctrl);
        // Only rows sharing the corner-language reservation path require whole
        // ratings. Cards without boxed language columns keep first-chip fitting.
        const mixedRatingSlots = new Set(cornerLanguageGroups(ctrl).map(group =>
            group.parentElement.dataset.jeSlot.startsWith('t') ? 'tc' : 'bc'));
        const innerWidth = sides.size ? Math.max(0, ctrl.host.clientWidth - 2 * edgeOf(ctrl)) : 0;
        const sideGap = 4 * TAG_SCALES[conf.tagScale] * TAG_GAPS[conf.tagGap];
        const half = Math.max(0, (innerWidth - sideGap) / 2);
        for (const slotEl of slots) {
            const chips = slotChips(slotEl);
            const more = moreChipOf(slotEl);
            if (chips.length === 0 || !more) continue;
            const style = getComputedStyle(slotEl);
            const vertical = ctrl.layout === 'corners' && ['ml', 'mr'].includes(slotEl.dataset.jeSlot || '');
            const opposite = sides.get(slotEl.dataset.jeSlot === 'ml' ? 'mr' : 'ml') || [];
            const oppositeWidth = Math.min(half, Math.max(0, ...opposite.map(rect => rect.width)));
            // Side budgets come from the host, never the column's content width:
            // a previous +N chip must not shrink the next measurement's budget.
            const available = vertical ? Math.max(0, Math.min(opposite.length ? half : innerWidth,
                innerWidth - oppositeWidth - sideGap))
                : rowWidth(slotEl, style);
            const gap = parseFloat(style.columnGap) || 0;
            // Centre chips are unconstrained by CSS, so these batched reads
            // measure their intrinsic widths, including padding and borders.
            const rects = chips.map((chip) => chip.getBoundingClientRect());
            const widths = rects.map((r) => r.width);
            const moreRect = more.getBoundingClientRect();
            if (!(available > 0) && ctrl.layout !== 'corners') {
                plan.rows.push({ slot: slotEl, chips, shown: chips.map(() => true), more: true });
                continue;
            }
            if (ctrl.layout === 'corners') {
                const measured = parseFloat(slotEl.style.getPropertyValue('--je-anchor-reserve'));
                const reserve = Number.isFinite(measured) ? measured : edgeOf(ctrl);
                const offset = parseFloat(slotEl.style.getPropertyValue(slotEl.dataset.jeSlot === 'tc' ? '--je-anchor-top' : '--je-anchor-bottom'));
                const limit = Math.max(0, vertical ? ctrl.host.clientHeight - 2 * reserve
                    : ['tc', 'bc'].includes(slotEl.dataset.jeSlot || '') ? centreRowLimit(ctrl.host.clientHeight, Number.isFinite(offset) ? offset : reserve)
                        : ctrl.host.clientHeight / 3);
                if (!vertical && ctrl.host.clientHeight > 0 && available < moreRect.width - 0.01) {
                    // No room between the corner stacks even for "+N" (a short
                    // image crowded with tags): the row is left out, its facts
                    // stay in the card's description.
                    plan.rows.push({ slot: slotEl, chips, shown: chips.map(() => false), more: false });
                    continue;
                }
                const heights = rects.map((r) => r.height);
                const rowGap = parseFloat(style.rowGap) || 0;
                let shown = null;
                let fittedRows = [];
                let fittedMoreRow = 0;
                const ratingFirst = mixedRatingSlots.has(slotEl.dataset.jeSlot) && chips[0].matches('.rating-tag');
                const fitWidths = widths.map((width, i) => i === 0 && !ratingFirst ? Math.min(width, Math.max(0, available)) : width);
                if (vertical) {
                    // Keep the first label (ellipsized if necessary); later chips
                    // still need both height and width to be shown whole.
                    shown = chipsThatFit(heights.map((height, i) => fitWidths[i] <= available + 0.01 ? height : Infinity), limit, rowGap, 1, moreRect.height);
                } else {
                    // The rows the height has room for, then chips in priority order until one no longer fits.
                    const rows = [], moreRow = { row: 0 };
                    const budget = rowBudget(heights, moreRect.height, limit, rowGap);
                    if (budget > 0) { shown = chipsThatFit(fitWidths, available, gap, budget, moreRect.width, rows, moreRow); fittedRows = rows; fittedMoreRow = moreRow.row; }
                }
                if (!shown?.[0] && !ratingFirst) {
                    // An anchor always tells the user at least its first fact.
                    // +N counts only later chips, and is omitted without room.
                    shown = chips.map((_, i) => i === 0);
                    fittedRows = chips.map((_, i) => i === 0 ? 1 : 0);
                    fittedMoreRow = 2;
                }
                if (!shown) shown = chips.map(() => false);
                const moreFits = vertical ? (shown.some(Boolean) ? heights[0] + rowGap : 0) + moreRect.height <= limit
                    : rowsHeight(shown, fittedRows, heights, moreRect.height, rowGap, fittedMoreRow) <= limit;
                plan.rows.push({ slot: slotEl, chips, shown, fittedRows, fittedMoreRow,
                    width: vertical ? available : undefined, firstWidth: !ratingFirst && widths[0] > available ? Math.max(0, available) : undefined,
                    more: moreFits && limit >= moreRect.height && available >= moreRect.width });
                continue;
            }
            const room = rowRoom(ctrl, style, slotEl);
            if (!room) {
                plan.rows.push({ slot: slotEl, chips, shown: chipsThatFit(widths, available, gap, FIT_MAX_ROWS, moreRect.width), more: true });
                continue;
            }
            // As many whole rows as the height has room for, "+N" included, then chips in
            // priority order until one no longer fits. A slot with room for only one row in
            // its padding (a short hover reveal) uses that row.
            const heights = rects.map((r) => r.height);
            let budget = rowBudget(heights, moreRect.height, room.inside, room.gap);
            if (budget === 0 && Math.max(moreRect.height, ...heights) <= room.oneRow + 0.01) budget = 1;
            const shown = chipsThatFit(widths, available, gap, budget, moreRect.width);
            plan.rows.push(budget > 0
                ? { slot: slotEl, chips, shown, more: true }
                : { slot: slotEl, chips, shown: chips.map(() => false), more: false });
        }
        return plan;
    }

    /**
     * Caption's poster stack keeps the chips, in order, whose bottom stays the
     * stack's inset above the image's bottom; once one does not, it and every
     * later chip are left out and the "+N" chip (already last in the column)
     * takes the space below the shown ones. Unlimited while the card has no
     * height (reads only).
     * @param {CardController} ctrl
     * @returns {FitPlan['rows']}
     */
    function measurePosterStack(ctrl) {
        const slot = posterStack(ctrl)[0];
        const more = slot && moreChipOf(slot);
        if (!more) return [];
        const height = ctrl.host.clientHeight;
        const chips = slotChips(slot);
        const top = ctrl.host.getBoundingClientRect().top;
        const bottoms = chips.map((chip) => chip.getBoundingClientRect().bottom - top);
        const limit = height - STACK_INSET;
        if (!(height > 0) || bottoms.every((bottom) => bottom <= limit + 0.01)) return [{ slot, chips, shown: chips.map(() => true), more: true }];
        const room = limit - more.getBoundingClientRect().height - (parseFloat(getComputedStyle(slot).rowGap) || 0);
        let fits = true;
        return [{ slot, chips, shown: bottoms.map((bottom) => (fits = fits && bottom <= room + 0.01)), more: true }];
    }

    /**
     * Chips of the card's column stacks (STACK_SLOTS) wider than the card less
     * the stacks' inset on both sides (reads only).
     * @param {CardController} ctrl
     * @returns {FitPlan['stacks']}
     */
    function measureStacks(ctrl) {
        const slots = STACK_SLOTS[ctrl.layout];
        if (!slots) return [];
        const width = Math.max(0, ctrl.host.clientWidth - 2 * STACK_INSET);
        const out = [];
        for (const slot of ctrl.host.children) {
            if (!slots.includes(/** @type {HTMLElement} */ (slot).dataset.jeSlot || '')) continue;
            for (const group of slot.children) {
                if (!(/** @type {HTMLElement} */ (group).dataset.jeGroup)) continue;
                for (const chip of /** @type {HTMLElement[]} */ (Array.from(group.children))) {
                    if (chip.getBoundingClientRect().width > width + 0.01) out.push({ chip, width });
                }
            }
        }
        return out;
    }

    /**
     * Minimal's quality dots sit bottom-left and its corner stack bottom-right;
     * on a narrow card they meet. Then the stack rises until its bottom is a
     * gap above the dots. On a short image (an episode still) a tall stack,
     * several rating sources, has no room for every chip: from the bottom (its
     * first, highest-priority chip) up it keeps the chips that stay inside the
     * image and a gap below the top stack's chips they would meet; the rest
     * appear in the hover reveal (reads only).
     * @param {CardController} ctrl
     * @returns {FitPlan['lift']}
     */
    function measureCornerLift(ctrl) {
        if (ctrl.layout !== 'minimal') return null;
        const slots = /** @type {HTMLElement[]} */ (Array.from(ctrl.host.children));
        const corner = slots.find((el) => el.dataset.jeSlot === 'corner');
        if (!corner) return null;
        const dots = slots.find((el) => el.dataset.jeSlot === 'dots')?.getBoundingClientRect();
        const chipRects = (slot) => Array.from(slot?.querySelectorAll(':scope > [data-je-group] > *') || [])
            .map((chip) => ({ chip: /** @type {HTMLElement} */ (chip), r: chip.getBoundingClientRect() })).filter(({ r }) => r.width > 0);
        const chips = chipRects(corner);
        const conf = resolveLayout(ctrl);
        const gap = 4 * TAG_SCALES[conf.tagScale] * TAG_GAPS[conf.tagGap];
        const meets = !!dots?.width && chips.some(({ r }) => r.left < dots.right + gap && r.top < dots.bottom && r.bottom > dots.top);
        const lift = meets ? Math.max(0, corner.getBoundingClientRect().bottom - dots.top + gap) : 0;
        const host = ctrl.host.getBoundingClientRect();
        if (!(ctrl.host.clientHeight > 0)) return { slot: corner, lift, hidden: [] };
        const ceiling = host.top + STACK_INSET;
        const above = chipRects(slots.find((el) => el.dataset.jeSlot === 'top')).map(({ r }) => r);
        const hidden = [];
        for (const { chip, r } of chips.sort((a, b) => b.r.bottom - a.r.bottom)) {
            const top = r.top - lift;
            if (hidden.length || top < ceiling - 0.01
                || above.some((t) => r.left < t.right && r.right > t.left && top < t.bottom + gap - 0.01)) hidden.push(chip);
        }
        return { slot: corner, lift, hidden };
    }

    /**
     * Where each exact top-right container of a legacy corners card right
     * below one that is not would sit without its indicator margin: right
     * below that container (the margin never moves the containers above it).
     * The first container and those below an exact one keep the stylesheet
     * default (reads only).
     * @param {CardController} ctrl
     * @returns {Array<{el: HTMLElement, before: number|null}>}
     */
    function measureIndicatorGaps(ctrl) {
        const slot = indicatorGapsToMeasure(ctrl);
        if (!slot) return [];
        const items = /** @type {HTMLElement[]} */ (Array.from(slot.children));
        const top = slot.getBoundingClientRect().top;
        const gap = parseFloat(getComputedStyle(slot).rowGap) || 0;
        const out = [];
        items.forEach((el, i) => {
            if (!el.dataset.jeIndicatorGap) return;
            const prev = items[i - 1];
            out.push({ el, before: !prev || prev.dataset.jeIndicatorGap ? null : Math.max(0, prev.getBoundingClientRect().bottom + gap - top) });
        });
        return out;
    }

    /**
     * How many of a pill's facts fit on one line: the lowest-priority facts
     * (with their separators) are dropped until the rest fits, so a fact is
     * either shown whole or not at all. The first fact always stays (an
     * ellipsis cuts it on a card too narrow for even that).
     * @param {HTMLElement} pill
     * @returns {number}
     */
    function pillFactsThatFit(pill) {
        const facts = Array.from(pill.querySelectorAll('.je-tag-pill-fact'));
        const excess = pill.scrollWidth - pill.clientWidth;
        let keep = facts.length;
        let freed = 0;
        while (keep > 1 && freed < excess - 0.5) {
            const fact = facts[keep - 1];
            const sep = fact.previousElementSibling;
            freed += fact.getBoundingClientRect().width + (sep ? sep.getBoundingClientRect().width : 0);
            keep--;
        }
        return keep;
    }

    /**
     * Give anonymous text a shrinking flex child on fitted display copies.
     * Existing label spans keep their markup; icons and the chip's own flex
     * layout retain exactly the height measured by measureFit. Writes only.
     * @param {HTMLElement} first - The chip, or its transparent poster link.
     */
    function prepareFitText(first) {
        const chip = first.matches('.awards-link, .language-link') ? first.firstElementChild : first;
        if (!chip) return;
        if (chip.matches('.status-tag, .quality-overlay-label, .age-rating-tag, .je-logo-text')) {
            const text = document.createElement('span');
            text.className = 'je-tag-fit-text';
            text.append(...chip.childNodes);
            chip.append(text);
        } else if (chip.matches('.language-chip')) {
            for (const node of Array.from(chip.childNodes)) {
                if (node.nodeType !== 3) continue;
                const text = document.createElement('span');
                text.className = 'je-tag-fit-text';
                node.replaceWith(text); text.append(node);
            }
        }
    }

    /**
     * Apply a card's measurements (writes only).
     * @param {CardController} ctrl
     * @param {FitPlan} plan
     */
    function applyFit(ctrl, plan) {
        for (const row of plan.rows) {
            if (row.width !== undefined) row.slot.style.setProperty('--je-anchor-width', `${row.width}px`);
            if (row.firstWidth !== undefined) {
                prepareFitText(row.chips[0]);
                row.chips[0].setAttribute('data-je-fit-width', '');
                row.chips[0].style.setProperty('--je-chip-fit-width', `${row.firstWidth}px`);
            }
        }
        for (const { chip, width } of plan.stacks) {
            prepareFitText(chip);
            chip.setAttribute('data-je-fit-width', '');
            chip.style.setProperty('--je-chip-fit-width', `${width}px`);
        }
        if (plan.lift?.lift) plan.lift.slot.style.setProperty(STACK_LIFT, `${Math.round(plan.lift.lift * 100) / 100}px`);
        if (plan.lift?.hidden.length) {
            for (const chip of plan.lift.hidden) chip.setAttribute('data-je-overflow', '');
            // A group left without chips takes no gap in the stack either.
            for (const group of plan.lift.slot.children) {
                if (Array.from(group.children).every((chip) => chip.hasAttribute('data-je-overflow'))) group.setAttribute('data-je-overflow', '');
            }
        }
        if (ctrl.layout === 'corners' && resolveLayout(ctrl).edge === 'flush') {
            for (const row of plan.rows) {
                const slot = row.slot.dataset.jeSlot;
                if (!['tc', 'bc'].includes(slot)) continue;
                const last = Math.max(0, ...row.chips.map((chip, i) => row.shown[i] ? row.fittedRows?.[i] || 0 : 0), row.shown.includes(false) && row.more ? row.fittedMoreRow || 0 : 0);
                row.chips.forEach((chip, i) => {
                    chip.toggleAttribute('data-je-flush-top', slot === 'tc' && !row.slot.hasAttribute('data-je-flush-detached') && row.shown[i] && row.fittedRows?.[i] === 1);
                    chip.toggleAttribute('data-je-flush-bottom', slot === 'bc' && row.shown[i] && row.fittedRows?.[i] === last);
                });
                const more = moreChipOf(row.slot);
                const visible = row.more && row.shown.includes(false);
                more?.toggleAttribute('data-je-flush-top', visible && slot === 'tc' && !row.slot.hasAttribute('data-je-flush-detached') && row.fittedMoreRow === 1);
                more?.toggleAttribute('data-je-flush-bottom', visible && slot === 'bc' && row.fittedMoreRow === last);
            }
        }
        if (plan.pillFacts >= 0 && ctrl.pill) {
            Array.from(ctrl.pill.querySelectorAll('.je-tag-pill-fact')).slice(plan.pillFacts).forEach((fact) => {
                fact.setAttribute('data-je-overflow', '');
                fact.previousElementSibling?.setAttribute('data-je-overflow', '');
            });
        }
        const names = applyChipRows(plan.rows);
        describeHidden(ctrl, names);
        // A poster-stack group left with no chip takes no gap in the column either.
        for (const slot of posterStack(ctrl)) {
            for (const group of slot.children) {
                const chips = Array.from(group.children);
                if (/** @type {HTMLElement} */ (group).dataset.jeGroup && chips.length && chips.every((chip) => chip.hasAttribute('data-je-overflow'))) group.setAttribute('data-je-overflow', '');
            }
        }
        for (const { el, before } of plan.indicator) {
            const value = before === null ? '' : `${Math.round(before * 100) / 100}px`;
            if (el.style.getPropertyValue(INDICATOR_BEFORE) === value) continue;
            if (value) el.style.setProperty(INDICATOR_BEFORE, value);
            else el.style.removeProperty(INDICATOR_BEFORE);
        }
    }

    /**
     * Write whole-chip visibility and accessible overflow labels (no measurements).
     * Used before anchor measurement for language columns and in the final pass.
     * @param {FitPlan['rows']} rows
     * @returns {string[]} Names hidden behind this card's overflow chips.
     */
    function applyChipRows(rows) {
        /** @type {string[]} */
        const names = [];
        for (const { slot, chips, shown, more: room } of rows) {
            const more = moreChipOf(slot);
            if (!more) continue;
            const hidden = chips.filter((chip, i) => !shown[i]);
            for (const chip of hidden) chip.setAttribute('data-je-overflow', '');
            names.push(...hidden.map(chipLabel).filter(Boolean));
            // Not a single row fits: no empty scrim either.
            if (!room && !shown.some(Boolean)) slot.setAttribute('data-je-overflow', '');
            if (hidden.length === 0 || !room) {
                more.setAttribute('data-je-overflow', '');
                more.removeAttribute('title');
                continue;
            }
            more.textContent = `+${hidden.length}`;
            more.title = hidden.map(chipLabel).filter(Boolean).join(', ');
        }
        return names;
    }

    // ── Genre names ────────────────────────────────────────────────────
    // A genre icon's name floats out beside it while the card is hovered,
    // focused or revealed. Each name is bounded to the free room on its own
    // line: from its icon (plus a gap) to the nearest other chip on that line
    // or the card's inner edge, ellipsized past it, and hidden (the icon keeps
    // its title) when that leaves less than GENRE_NAME_MIN. Icons side by side
    // (a centre row, a band) would push their names into each other: there
    // the names become one list, a line each, below a top row or above a
    // bottom one, inside the card. The "+N" names tip then takes the first band
    // across the card that no chip or shown name touches (from the top down),
    // or is left out (it stays the card link's description). Measured for one
    // card when it is revealed (pointer, focus, a preview's Hover view), never
    // for every card at load.

    /**
     * Gap between a name and its icon or another chip, and the room below which a name is not shown: at least
     * GENRE_NAME_MIN px and GENRE_NAME_SHARE of the name (a name cut to a few letters says nothing).
     */
    const GENRE_NAME_GAP = 4;
    const GENRE_NAME_MIN = 24;
    const GENRE_NAME_SHARE = 0.6;
    /** @type {Set<HTMLElement>} hosts to bound once the pending fitting pass has run */
    const genreAfterFit = new Set();

    /**
     * Whether a card host's tags are revealed now (hovered, focused, or a preview's Hover view).
     * @param {HTMLElement} host
     * @returns {boolean}
     */
    function isRevealed(host) {
        const card = host.closest('.card, .je-mtp-card, .je-tie-card');
        if (!card) return false;
        try { return card.classList.contains('je-tag-reveal') || card.matches(':hover, :focus-within'); } catch { return false; }
    }

    /**
     * Bound the floating genre names of one card (reads, then writes).
     * @param {HTMLElement|null|undefined} host
     */
    function fitReveal(host) {
        if (!host) return;
        const ctrl = controllers.get(host);
        if (ctrl && fitScheduled && pendingFit.has(ctrl)) { genreAfterFit.add(host); return; }
        // A card resting in flow does not render its genre names (focus alone never showed them): there is
        // nothing to bound until the pointer makes it live, and boxes read now would all be empty.
        const resting = host.dataset.jeFlow === '1' && !host.dataset.jeLive;
        const names = /** @type {HTMLElement[]} */ (resting ? [] : Array.from(host.querySelectorAll(':scope > .je-tag-slot:not([data-je-slot="hover"]) .genre-tag > .genre-text')));
        const tip = /** @type {HTMLElement|null} */ (host.querySelector(':scope > .je-tag-more-tip'));
        if (names.length === 0 && !tip) return;
        if (tip) {
            delete tip.dataset.jeTipFit;
            tip.style.removeProperty('top');
        }
        // Undo an earlier bound, so the names are read where the stylesheet puts them (one card, on demand).
        for (const name of names) {
            delete name.dataset.jeGenreFit;
            for (const prop of ['max-width', 'left', 'right', 'top', 'transform']) name.style.removeProperty(prop);
        }
        // Reads.
        const card = host.getBoundingClientRect();
        if (!(card.width > 0) || !(card.height > 0)) return;
        const left = card.left + STACK_INSET;
        const right = card.right - STACK_INSET;
        const obstacles = /** @type {HTMLElement[]} */ (Array.from(host.querySelectorAll(':scope > .je-tag-slot:not([data-je-slot="hover"]) > [data-je-group] > *')))
            .map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && r.height > 0);
        const items = names.map((name) => {
            const tag = /** @type {HTMLElement} */ (name.parentElement);
            const icon = tag.getBoundingClientRect();
            const box = name.getBoundingClientRect();
            // A name custom CSS shows inline (position: static) is not a floating name: left alone.
            const floating = getComputedStyle(name).position === 'absolute';
            return { tag, name, icon, floating, height: box.height, natural: box.width, floatsLeft: box.right <= icon.left + 0.5, borderLeft: tag.clientLeft, borderTop: tag.clientTop };
        }).filter((m) => m.icon.width > 0 && m.floating);
        // Icons side by side in one group: the names list under (or over) the row.
        const groups = new Map();
        for (const item of items) {
            const group = item.tag.parentElement;
            if (!groups.has(group)) groups.set(group, []);
            groups.get(group).push(item);
        }
        /** @type {Array<{name: HTMLElement, mode: string, room: number, x?: number, y?: number}>} */
        const writes = [];
        for (const members of groups.values()) {
            const row = members.length > 1 && members.every((m) => Math.abs(m.icon.top - members[0].icon.top) < 1);
            if (!row) {
                for (const m of members) {
                    // The name's line: centred on its icon.
                    const top = m.icon.top + (m.icon.height - m.height) / 2;
                    const bottom = top + m.height;
                    // The line must lie inside the card (a short image can push an icon past its edge).
                    let blocked = top < card.top - 0.5 || bottom > card.bottom + 0.5;
                    // The side the name floats to: from its icon (plus the gap) to the card's inner edge.
                    const near = m.floatsLeft ? m.icon.left - GENRE_NAME_GAP : m.icon.right + GENRE_NAME_GAP;
                    let limit = m.floatsLeft ? left : right;
                    for (const { el, r } of obstacles) {
                        if (el === m.tag || r.bottom <= top + 0.5 || r.top >= bottom - 0.5) continue;
                        if (m.floatsLeft && r.left < m.icon.left - 0.5) {
                            // A chip on the name's line: the room ends a gap before it; one reaching the icon leaves none.
                            if (r.right <= near + 0.5) limit = Math.max(limit, r.right + GENRE_NAME_GAP); else blocked = true;
                        }
                        if (!m.floatsLeft && r.right > m.icon.right + 0.5) {
                            if (r.left >= near - 0.5) limit = Math.min(limit, r.left - GENRE_NAME_GAP); else blocked = true;
                        }
                    }
                    const room = blocked ? 0 : Math.floor(m.floatsLeft ? near - limit : limit - near);
                    const needed = Math.min(m.natural, Math.max(GENRE_NAME_MIN, GENRE_NAME_SHARE * m.natural));
                    writes.push({ name: m.name, mode: room < needed - 0.5 ? 'hidden' : 'side', room: Math.max(0, room) });
                }
                continue;
            }
            const rowLeft = Math.min(...members.map((m) => m.icon.left));
            const rowTop = Math.min(...members.map((m) => m.icon.top));
            const rowBottom = Math.max(...members.map((m) => m.icon.bottom));
            const below = (rowTop + rowBottom) / 2 < card.top + card.height / 2;
            const room = Math.floor(right - left);
            members.forEach((m, i) => {
                const width = Math.min(m.natural, room);
                const x = Math.min(Math.max(rowLeft, left), right - width);
                const line = m.height + 2;
                const y = below ? rowBottom + GENRE_NAME_GAP + i * line : rowTop - GENRE_NAME_GAP - (members.length - i) * line + 2;
                const inside = y >= card.top + STACK_INSET - 0.5 && y + m.height <= card.bottom - STACK_INSET + 0.5;
                // Offsets from the icon's padding box (the name's containing block).
                writes.push({ name: m.name, mode: inside ? 'list' : 'hidden', room, x: x - m.icon.left - m.borderLeft, y: y - m.icon.top - m.borderTop });
            });
        }
        // Writes.
        for (const w of writes) {
            w.name.dataset.jeGenreFit = w.mode;
            w.name.style.maxWidth = `${w.room}px`;
            if (w.mode !== 'list') continue;
            w.name.style.left = `${Math.round(/** @type {number} */ (w.x) * 100) / 100}px`;
            w.name.style.right = 'auto';
            w.name.style.top = `${Math.round(/** @type {number} */ (w.y) * 100) / 100}px`;
            w.name.style.transform = 'none';
        }
        if (tip) placeMoreTip(host, tip, card);
        host.dataset.jeGenreBound = '1';
    }

    /**
     * Put the "+N" names tip in the first band across the card, from the top down, that no chip or shown genre
     * name touches (a gap clear of them), centred as the stylesheet centres it; hidden when none fits (reads,
     * then writes; the genre names are already placed).
     * @param {HTMLElement} host
     * @param {HTMLElement} tip
     * @param {DOMRect} card - The host's box.
     */
    function placeMoreTip(host, tip, card) {
        const box = tip.getBoundingClientRect();
        const busy = /** @type {HTMLElement[]} */ (Array.from(host.querySelectorAll(':scope > .je-tag-slot:not([data-je-slot="hover"]) > [data-je-group] > *, :scope > .je-tag-slot:not([data-je-slot="hover"]) .genre-tag > .genre-text')))
            .filter((el) => !el.matches('.genre-text') || (el.dataset.jeGenreFit !== 'hidden' && getComputedStyle(el).display !== 'none'))
            .map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
        const left = card.left + (card.width - box.width) / 2;
        const right = left + box.width;
        const free = (top) => busy.every((r) => r.right <= left - GENRE_NAME_GAP + 0.5 || r.left >= right + GENRE_NAME_GAP - 0.5
            || r.bottom <= top - GENRE_NAME_GAP + 0.5 || r.top >= top + box.height + GENRE_NAME_GAP - 0.5);
        // Candidate tops: the card's own inset, then a gap below every chip, nearest the top first.
        const tops = [card.top + STACK_INSET, ...busy.map((r) => r.bottom + GENRE_NAME_GAP)].sort((a, b) => a - b);
        const top = tops.find((y) => y >= card.top + STACK_INSET - 0.5 && y + box.height <= card.bottom - STACK_INSET + 0.5 && free(y));
        if (top === undefined) {
            tip.dataset.jeTipFit = 'hidden';
            return;
        }
        tip.dataset.jeTipFit = 'placed';
        tip.style.top = `${Math.round((top - card.top) * 100) / 100}px`;
    }

    /** The card the pointer or focus last revealed (one bound per arrival, not per element moved over). */
    let revealedCard = null;
    /**
     * Bound a card's genre names as it is revealed: the pointer arriving on it,
     * or focus moving into it.
     * @param {Event} event
     */
    function onReveal(event) {
        const target = /** @type {Element|null} */ (event.target instanceof Element ? event.target : null);
        const pointer = event.type === 'pointerover';
        const card = target?.closest('.card, .listItem');
        // A host found still under the pointer when it was due back in flow (a touch leaves its card
        // hovered and sends no pointerout later): looked at again now that the pointer is elsewhere.
        if (pointer && lingering && !(card && card.contains(lingering))) {
            const left = lingering.closest('.card, .listItem');
            lingering = null;
            if (left) restLater(left);
        }
        if (!card) return;
        const host = /** @type {HTMLElement|null} */ (card.querySelector('.je-tag-host'));
        // The pointer on a card whose tags hide on hover reveals nothing (the
        // host is transparent while it is there): no bound to place, and no
        // layout to force for it on every card a scroll moves under the
        // pointer. The card is not recorded, so focus moving into it (which
        // does show its names once the pointer leaves) still bounds it.
        if (pointer && hidesOnHover(host)) return;
        // A card the pointer is on or that holds focus is laid out positioned,
        // as it always was: its genre names can float from their icons, and
        // CSS written for a hovered or focused card finds what it was written
        // against. Flow is for cards at rest.
        const live = goLive(host);
        if (card === revealedCard && !live) return;
        revealedCard = card;
        try {
            fitReveal(host);
        } finally {
            // Whatever the bound did, the names must not stay held at their starting opacity.
            if (live) showNames(/** @type {HTMLElement} */ (host));
        }
    }

    /** How long after the pointer leaves a card its host goes back to flow: past the names' 0.12s fade. */
    const REST_AFTER_MS = 200;
    /** @type {HTMLElement|null} a live host whose card was still hovered when it was due back in flow (see onReveal) */
    let lingering = null;
    /** @type {WeakMap<HTMLElement, ReturnType<typeof setTimeout>>} hosts due back in flow */
    const restTimers = new WeakMap();

    /**
     * Whether a card is not at rest: it holds focus, or the pointer is on it
     * and reveals rather than hides its tags.
     * @param {HTMLElement} host
     * @returns {boolean}
     */
    function notAtRest(host) {
        try {
            const card = host.closest('.card, .listItem');
            return !!card && (card.matches(':focus-within') || (!hidesOnHover(host) && card.matches(':hover')));
        } catch {
            return false;
        }
    }

    /**
     * Lay a flow card out positioned while the pointer is on it or it holds
     * focus (data-je-live; the stylesheet's flow rules skip a live host). It
     * starts as "in", which holds genre names at opacity 0 for one style
     * pass: an element that was not rendered has nothing to fade in from.
     * showNames() then lets them fade.
     * @param {HTMLElement|null} host
     * @returns {boolean} True when the host went live now.
     */
    function goLive(host) {
        if (!host || host.dataset.jeFlow !== '1') return false;
        const due = restTimers.get(host);
        if (due !== undefined) { clearTimeout(due); restTimers.delete(host); }
        if (host.dataset.jeLive) return false;
        host.dataset.jeLive = 'in';
        return true;
    }

    /**
     * Let a host that just went live fade its genre names in (the styles
     * are read once first, so the browser has their starting opacity).
     * @param {HTMLElement} host
     */
    function showNames(host) {
        if (host.dataset.jeLive !== 'in') return;
        const name = host.querySelector('.genre-tag > .genre-text');
        try { if (name) void getComputedStyle(name).opacity; } catch { /* no styles to read: nothing to fade from */ }
        host.dataset.jeLive = '1';
    }

    /**
     * Put a live host back in flow once the pointer has left its card and the
     * names have faded (unless the pointer came back meanwhile).
     * @param {Element} card
     */
    function restLater(card) {
        const host = /** @type {HTMLElement|null} */ (card.querySelector('.je-tag-host[data-je-live]'));
        if (!host || restTimers.has(host)) return;
        restTimers.set(host, setTimeout(() => {
            restTimers.delete(host);
            // Still focused: its focusout comes. Still hovered: a pointer that leaves says so, a touch does not (lingering).
            if (notAtRest(host)) {
                let over = false;
                try { over = card.matches(':hover'); } catch { over = false; }
                if (over) lingering = host;
                return;
            }
            delete host.dataset.jeLive;
            // What was placed while the card was live has not been asked about or inspected.
            const ctrl = controllers.get(host);
            if (ctrl && host.isConnected) syncFlow(ctrl, resolveLayout(ctrl));
        }, REST_AFTER_MS));
    }

    /**
     * Whether the pointer hides this card's tags instead of revealing them:
     * "Hide tags on hover" is on and the card's layout has no hover reveal of
     * its own (the stylesheet rules keyed off body.je-tags-hide-on-hover).
     * @param {HTMLElement|null} host
     * @returns {boolean}
     */
    function hidesOnHover(host) {
        if (!host || !document.body?.classList.contains('je-tags-hide-on-hover')) return false;
        const layout = host.dataset.jeLayout;
        return layout !== 'summary' && layout !== 'minimal';
    }
    if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('pointerover', onReveal, { passive: true });
        document.addEventListener('focusin', onReveal);
        document.addEventListener('pointerout', (event) => {
            const to = event.relatedTarget instanceof Node ? event.relatedTarget : null;
            if (revealedCard && !(to && revealedCard.contains(to))) revealedCard = null;
            // A card the pointer leaves (it may have gone live as its tags arrived, never "revealed").
            const card = event.target instanceof Element ? event.target.closest('.card, .listItem') : null;
            if (!card || (to && card.contains(to))) return;
            restLater(card);
            // Its slots were fading under the pointer when they were to be inspected: once they are back.
            const host = /** @type {HTMLElement|null} */ (card.querySelector('.je-tag-host'));
            lastLeft.host = host;
            lastLeft.at = performance.now();
            const ctrl = host && uninspected.delete(host) ? controllers.get(host) : null;
            if (ctrl) inspectLater(ctrl, false);
        }, { passive: true });
        document.addEventListener('focusout', (event) => {
            const to = event.relatedTarget instanceof Node ? event.relatedTarget : null;
            const card = event.target instanceof Element ? event.target.closest('.card, .listItem') : null;
            if (card && !(to && card.contains(to))) restLater(card);
        });
    }

    // ── Hidden chip names ──────────────────────────────────────────────
    // A "+N" chip takes no pointer events and no focus (on the poster it
    // would take clicks from the card and Jellyfin's buttons). The names it
    // stands for are given to the card's own link instead: an accessible
    // description, and a small tooltip while the card is hovered or focused.

    const FOCUSABLE = 'a[href], button, [tabindex]:not([tabindex="-1"])';
    let moreTipSeq = 0;

    /**
     * The focusable element that stands for a card: its image link, else the
     * focusable row or card around the host (list rows), else its first
     * focusable element.
     * @param {HTMLElement} host
     * @returns {HTMLElement|null}
     */
    function cardLinkOf(host) {
        const card = host.closest('.card, .listItem');
        const image = card?.querySelector(`.cardImageContainer:is(${FOCUSABLE})`);
        if (image) return /** @type {HTMLElement} */ (image);
        const around = host.parentElement?.closest(FOCUSABLE);
        if (around) return /** @type {HTMLElement} */ (around);
        return /** @type {HTMLElement|null} */ (card?.querySelector(FOCUSABLE) || null);
    }

    /**
     * Add or remove one id in an element's aria-describedby list.
     * @param {HTMLElement} el
     * @param {string} id
     * @param {boolean} on
     */
    function toggleDescribedBy(el, id, on) {
        const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter((t) => t && t !== id);
        if (on) ids.push(id);
        if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
        else el.removeAttribute('aria-describedby');
    }

    /**
     * Name the chips a card's "+N" chips stand for (none: remove the names).
     * One element in the host holds them: the card link's aria-describedby
     * points at it, and the layout stylesheet shows it as a tooltip while the
     * card is hovered or focused. It is aria-hidden so it is not read a
     * second time as page content.
     * @param {CardController} ctrl
     * @param {string[]} names
     */
    function describeHidden(ctrl, names) {
        const link = names.length ? cardLinkOf(ctrl.host) : null;
        if (ctrl.described && (ctrl.described !== link || !names.length) && ctrl.moreTip) {
            toggleDescribedBy(ctrl.described, ctrl.moreTip.id, false);
            ctrl.described = null;
        }
        if (!names.length) {
            ctrl.moreTip?.remove();
            ctrl.moreTip = null;
            return;
        }
        let tip = ctrl.moreTip;
        if (!tip || tip.parentElement !== ctrl.host) {
            tip?.remove();
            tip = document.createElement('span');
            tip.className = 'je-tag-more-tip';
            tip.id = `je-tag-more-${++moreTipSeq}`;
            tip.setAttribute('aria-hidden', 'true');
            ctrl.host.appendChild(tip);
            ctrl.moreTip = tip;
        }
        const list = names.join(', ');
        const label = typeof JE.t === 'function' ? JE.t('tag_layout_more_tags', { tags: list }) : '';
        const text = label && label !== 'tag_layout_more_tags' ? label : list;
        if (tip.textContent !== text) tip.textContent = text;
        if (link && link !== ctrl.described) {
            toggleDescribedBy(link, tip.id, true);
            ctrl.described = link;
        }
    }

    // ── Public operations ──────────────────────────────────────────────

    /**
     * Commit a group's wrapper for a card and present it. The wrapper becomes
     * the group's master copy; the previous one (if any) is replaced.
     * @param {HTMLElement} target - Render target (or its .je-tag-host).
     * @param {string} groupId - Group id or renderer name.
     * @param {HTMLElement} overlay - Group wrapper with its chips.
     * @returns {boolean} True when the group has chips to show.
     */
    function commitGroup(target, groupId, overlay) {
        const group = normalizeGroup(groupId);
        if (!group || !target) return false;
        if (!overlay || overlay.children.length === 0) {
            removeGroup(target, group);
            return false;
        }
        const ctrl = controllerFor(target, true);
        if (!ctrl) return false;
        const conf = resolveLayout(ctrl);
        const previous = ctrl.groups.get(group);
        // A group keeps the place it first arrived at on this card, even after being removed and
        // drawn again (legacy documents order a slot by arrival).
        if (!ctrl.arrived) ctrl.arrived = new Map();
        if (!ctrl.arrived.has(group)) ctrl.arrived.set(group, previous ? previous.seq : ++ctrl.seq);
        ctrl.groups.set(group, { master: overlay, seq: ctrl.arrived.get(group) });
        if (ctrl.layout !== conf.layout || ctrl.lookKey !== conf.lookKey) {
            presentAll(ctrl);
        } else if (!isAwaiting(ctrl.host)) {
            presentGroup(ctrl, conf, group);
            if (conf.layout === 'summary') refreshPill(ctrl, conf);
            syncIndicatorGap(ctrl, conf);
            syncFlow(ctrl, conf);
            scheduleFit(ctrl);
            scheduleSnap(ctrl);
        }
        return true;
    }

    /**
     * Remove one group from a card.
     * @param {HTMLElement} target
     * @param {string} groupId
     */
    function removeGroup(target, groupId) {
        const group = normalizeGroup(groupId);
        const ctrl = target ? controllerFor(target, false) : null;
        if (!group || !ctrl || !ctrl.groups.has(group)) return;
        ctrl.groups.delete(group);
        removeNodes(ctrl, group);
        if (isAwaiting(ctrl.host)) return;
        const conf = resolveLayout(ctrl);
        if (conf.layout === 'summary') refreshPill(ctrl, conf);
        syncIndicatorGap(ctrl, conf);
        syncFlow(ctrl, conf);
        scheduleFit(ctrl);
        scheduleSnap(ctrl);
    }

    /**
     * Whether a card currently holds a group (the layout-aware "tagged" check).
     * @param {HTMLElement} target
     * @param {string} groupId
     * @returns {boolean}
     */
    function hasGroup(target, groupId) {
        const group = normalizeGroup(groupId);
        const ctrl = target ? controllerFor(target, false) : null;
        return !!(group && ctrl && ctrl.groups.has(group));
    }

    /**
     * A card's master wrapper for a group (to extend it, e.g. the review
     * chip), or null. Recommit it with commitGroup() after changing it.
     * @param {HTMLElement} target
     * @param {string} groupId
     * @returns {HTMLElement|null}
     */
    function getGroup(target, groupId) {
        const group = normalizeGroup(groupId);
        const ctrl = target ? controllerFor(target, false) : null;
        return (group && ctrl?.groups.get(group)?.master) || null;
    }

    /**
     * Re-present cards from the facts they already hold: the given render
     * targets, or every card on the page.
     * @param {HTMLElement|HTMLElement[]} [targets]
     */
    function refreshPresentation(targets) {
        const list = targets === undefined
            ? Array.from(document.querySelectorAll('.je-tag-host'))
            : (Array.isArray(targets) ? targets : [targets]);
        for (const target of list) {
            const ctrl = controllerFor(/** @type {HTMLElement} */ (target), false);
            if (ctrl && ctrl.host.isConnected) presentAll(ctrl);
        }
    }

    /**
     * What a card holds, in arrival order: each group with the slot it is
     * shown in and its first placed representation (tests and the poster
     * parity harness read the layout through this).
     * @param {HTMLElement} target
     * @returns {Array<{group: string, slot: string, seq: number, element: HTMLElement|null}>}
     */
    function describe(target) {
        const ctrl = target ? controllerFor(target, false) : null;
        if (!ctrl) return [];
        const conf = resolveLayout(ctrl);
        return Array.from(ctrl.groups.entries())
            .sort((a, b) => a[1].seq - b[1].seq)
            .map(([group, rec]) => ({
                group,
                slot: conf.slots[group] === 'caption' && !ctrl.outlet ? 'poster' : (conf.slots[group] || 'off'),
                seq: rec.seq,
                element: ctrl.nodes.get(group)?.[0] || null,
            }));
    }

    /**
     * Drop everything a card shows, knows and holds. Explicit cleanup also
     * clears facts recorded before its host existed; automatic controller
     * retirement in forget() must leave replacement context intact.
     * @param {HTMLElement} target
     */
    function clearCard(target) {
        // The user review key lives on the render target (the host, or the
        // image of a card without one): a lookup still out for the old item
        // checks it before adding its chip.
        if (target?.dataset) delete target.dataset.jeReviewKey;
        if (target) cardData.delete(target);
        const host = findHost(target);
        if (!host) return;
        cardData.delete(host);
        if (host.parentElement) cardData.delete(host.parentElement);
        delete host.dataset.jeReviewKey;
        endAwait(host);
        const ctrl = host ? controllers.get(host) : null;
        if (!ctrl) return;
        forget(ctrl);
    }

    /**
     * Tear a card's controller down and drop it.
     * @param {CardController} ctrl
     */
    function forget(ctrl) {
        // A reused host may already be waiting for the replacement item.
        // Retiring its old controller must cancel only the old item's hold.
        if (contextOf(awaitingData, ctrl.host)?.cardId === ctrl.itemId) endAwait(ctrl.host);
        teardown(ctrl);
        controllers.delete(ctrl.host);
        unwatchSize(ctrl.host);
        // Its artwork watch (tags/tag-poster-colours.js) goes with it.
        JE.tagPosterColours?.release(ctrl.host);
    }

    /**
     * Remove one group from every card on the page (its tag type was turned
     * off or is about to be re-rendered).
     * @param {string} groupId
     */
    function removeGroupEverywhere(groupId) {
        for (const host of document.querySelectorAll('.je-tag-host')) {
            const reserve = reservesCaption(resolveLayout(controllers.get(host) || host), host);
            removeGroup(/** @type {HTMLElement} */ (host), groupId);
            // The group was the last one switched on that could fill the
            // caption strip: give the reserved space back.
            const ctrl = reserve ? null : controllers.get(/** @type {HTMLElement} */ (host));
            if (ctrl?.outlet && !holdsGroups(ctrl.outlet)) {
                ctrl.outlet.remove();
                ctrl.outlet = null;
            }
        }
    }

    /**
     * Drop every card's groups and representations, plus outlets no card
     * owns any more (the pipeline is about to re-render everything).
     */
    function clearAll() {
        for (const host of document.querySelectorAll('.je-tag-host')) clearCard(/** @type {HTMLElement} */ (host));
        document.querySelectorAll('.je-tag-caption').forEach((el) => el.remove());
        document.querySelectorAll('[data-je-review-key]').forEach((el) => { delete /** @type {HTMLElement} */ (el).dataset.jeReviewKey; });
    }

    /**
     * Reserve a card's caption space as soon as the pipeline discovers it,
     * before its tag data arrives, so the title block does not jump when the
     * chips land. No-op for other layouts and ignored contexts.
     * @param {HTMLElement} target - Render target.
     */
    function prepareCard(target) {
        if (!target || !reservesCaption(resolveLayout(findHost(target) || target), target)) return;
        const host = ensureHost(target);
        if (!host || isIgnoredContext(host)) return;
        const ctrl = controllerFor(host, true);
        // A card presented while nothing could fill the strip has no outlet yet.
        if (ctrl && (ctrl.layout !== 'caption' || (!ctrl.outlet?.isConnected && captionAnchor(ctrl.host)))) presentAll(ctrl);
    }

    /** Toggle the body classes the layout CSS keys off (hide on hover). */
    function syncBodyClasses() {
        if (!document.body) return;
        document.body.classList.toggle('je-tags-hide-on-hover', !!JE.currentSettings?.tagsHideOnHover);
    }

    /** @type {Promise<void>|null} the pending coalesced re-present */
    let reinitPending = null;

    /**
     * Apply changed layout settings (or another user's) to every card on the
     * page, once per burst of calls: re-presents each card from the facts it
     * holds, clears cards whose item changed, removes orphaned outlets and
     * reserves caption space on cards that have none yet. Emits
     * je:tag-layout-changed once per burst so settings summaries can refresh.
     * @returns {Promise<void>} Settles once the re-present ran.
     */
    function reinitialize() {
        invalidateSettings();
        syncBodyClasses();
        if (reinitPending) return reinitPending;
        reinitPending = Promise.resolve().then(() => {
            reinitPending = null;
            invalidateSettings();
            const owned = new Set();
            for (const host of document.querySelectorAll('.je-tag-host')) {
                const el = /** @type {HTMLElement} */ (host);
                const reserve = reservesCaption(resolveLayout(controllers.get(el) || el), el);
                const ctrl = controllerFor(el, reserve && !isIgnoredContext(el));
                if (!ctrl) continue;
                presentAll(ctrl);
                if (ctrl.outlet) owned.add(ctrl.outlet);
            }
            document.querySelectorAll('.je-tag-caption').forEach((el) => { if (!owned.has(el)) el.remove(); });
            document.dispatchEvent(new CustomEvent('je:tag-layout-changed'));
        });
        return reinitPending;
    }

    // A user switch: forget the outgoing user's settings and every fact their
    // cards hold (they may be spoiler-stripped differently for the incoming
    // user), including the item data kept for hosts without a controller and
    // the waits for it; the pipeline re-renders the cards, and
    // je:user-data-loaded re-applies the incoming user's layout.
    JE.session?.onUserChange?.('tag-layout', () => {
        invalidateSettings();
        // Clear first so every hold's timer is cancelled through clearCard,
        // then forget whatever a host without a controller still kept.
        clearAll();
        cardData = new WeakMap();
        awaitingData = new WeakMap();
    });

    // Explicit translatable vocabularies keep callers independent of locale key names.
    const VOCABULARY_KEYS = {
        "type": {
            "movie": "jellyseerr_card_badge_movie",
            "series": "tag_looks_type_series",
            "season": "jellyseerr_report_issue_season",
            "episode": "jellyseerr_report_issue_episode",
            "boxset": "jellyseerr_card_badge_collection",
            "video": "jellyseerr_report_issue_type_video"
        },
        "layout": {
            "corners": "tag_looks_layout_corners",
            "bands": "tag_looks_layout_bands",
            "caption": "panel_settings_ui_tag_slot_caption_caption",
            "summary": "tag_layout_summary",
            "minimal": "tag_looks_layout_minimal"
        },
        "edge": {
            "default": "common_default",
            "tight": "panel_settings_ui_tag_edge_tight",
            "flush": "panel_settings_ui_tag_edge_flush"
        },
        "gap": {
            "tight": "panel_settings_ui_tag_edge_tight",
            "default": "common_default",
            "roomy": "tag_gap_roomy"
        },
        "preset": {
            "default": "common_default",
            "glass": "panel_settings_ui_tag_style_preset_glass",
            "outline": "panel_settings_ui_tag_style_preset_outline",
            "dark": "panel_settings_ui_tag_style_preset_dark",
            "light": "panel_settings_ui_tag_style_preset_light",
            "mono": "panel_settings_ui_tag_style_preset_mono",
            "poster": "panel_settings_ui_tag_style_preset_poster"
        }
    };

    VOCABULARY_KEYS.group = {
        "status": "panel_settings_ui_tag_group_status",
        "quality": "panel_settings_ui_tag_group_quality",
        "rating": "panel_settings_ui_tag_group_rating",
        "age_rating": "panel_settings_ui_tag_group_age_rating",
        "logos": "common_logos",
        "language": "panel_settings_ui_tag_group_language",
        "genre": "common_genre",
        "custom": "common_custom",
        "awards": "awards_label"
    };
    VOCABULARY_KEYS.slot = {
        "off": "panel_settings_ui_tag_slot_off",
        "corners_tl": "panel_settings_ui_tag_slot_corners_tl",
        "corners_tc": "panel_settings_ui_tag_slot_corners_tc",
        "corners_bc": "panel_settings_ui_tag_slot_corners_bc",
        "corners_ml": "panel_settings_ui_tag_slot_corners_ml",
        "corners_mr": "panel_settings_ui_tag_slot_corners_mr",
        "corners_c": "panel_settings_ui_tag_slot_corners_c",
        "corners_tr": "panel_settings_ui_tag_slot_corners_tr",
        "corners_bl": "panel_settings_ui_tag_slot_corners_bl",
        "corners_br": "panel_settings_ui_tag_slot_corners_br",
        "bands_top": "panel_settings_ui_tag_slot_bands_top",
        "bands_bottom": "panel_settings_ui_tag_slot_bands_bottom",
        "caption_poster": "panel_settings_ui_tag_slot_caption_poster",
        "caption_caption": "panel_settings_ui_tag_slot_caption_caption",
        "summary_pill": "panel_settings_ui_tag_slot_summary_pill",
        "summary_hover": "panel_settings_ui_tag_slot_summary_hover",
        "minimal_top": "panel_settings_ui_tag_slot_minimal_top",
        "minimal_dots": "panel_settings_ui_tag_slot_minimal_dots",
        "minimal_corner": "panel_settings_ui_tag_slot_minimal_corner",
        "minimal_hover": "panel_settings_ui_tag_slot_summary_hover"
    };
    VOCABULARY_KEYS.language = {
        "partial_tooltip": "language_tags_partial_tooltip",
        "audio": "jellyseerr_report_issue_type_audio",
        "subtitles": "jellyseerr_report_issue_type_subtitles",
        "style": "panel_settings_subtitles_style",
        "flags": "language_tags_flags",
        "codes": "language_tags_codes",
        "count_badge": "language_tags_count_badge",
        "badge_off": "track_off",
        "badge_only": "language_tags_badge_only",
        "badge_both": "language_tags_badge_both",
        "dual": "language_tags_dual",
        "multi": "language_tags_multi",
        "count_tooltip": "language_tags_count_tooltip",
        "subtitles_sdh": "language_tags_subtitles_sdh"
    };

    VOCABULARY_KEYS.tab = {
        "layout": "common_layout",
        "groups": "common_groups",
        "badges": "panel_media_tags_tab_badges",
        "badges_short": "common_badges",
        "rules": "panel_media_tags_tab_rules",
        "rules_short": "common_rules",
        "colours": "common_colours",
        "server": "common_server",
        "server_name": "panel_media_tags_tab_server_name"
    };
    VOCABULARY_KEYS.adminTab = {
        "overview": "admin_tags_tab_overview",
        "layout": "admin_tags_tab_layout",
        "groups": "common_groups",
        "rules": "common_rules",
        "colours": "common_colours",
        "badges": "panel_media_tags_tab_badges",
        "server": "common_server",
    };
    VOCABULARY_KEYS.field = {
        "library": "tag_looks_field_library",
        "type": "tag_looks_field_type",
        "genre": "common_genre",
        "agerating": "tag_looks_field_agerating"
    };
    VOCABULARY_KEYS.builtin = {
        "cinephile": "tag_presets_builtin_cinephile",
        "cinephile_desc": "tag_presets_builtin_cinephile_desc",
        "minimal": "tag_looks_layout_minimal",
        "minimal_desc": "tag_presets_builtin_minimal_desc",
        "kids": "tag_presets_builtin_kids",
        "kids_desc": "tag_presets_builtin_kids_desc"
    };

    /** Labels for the numeric size table and the translatable gap vocabulary. */
    function sizeLabel(kind, value) {
        return kind === 'scale' ? `${Math.round(TAG_SCALES[value] * 100)}%` : JE.t(VOCABULARY_KEYS.gap[value]);
    }

    const api = {
        sizeLabel,
        VOCABULARY_KEYS,
        isLegacySettings,
        GROUPS: DEFAULT_ORDER.slice(),
        LAYOUT_SLOTS,
        DEFAULT_ORDER: DEFAULT_ORDER.slice(),
        DEFAULT_CAPS: { ...DEFAULT_CAPS },
        MAX_CAP,
        preserveLegacySizing,
        TAG_SCALES,
        TAG_GAPS,
        readScale,
        readGap,
        EDGE_SPACINGS: { ...EDGE_SPACINGS },
        DEFAULT_PROFILES,
        SHAPES: SHAPES.slice(),
        RECOMMENDED_SHAPES,
        CONTAINER_CLASS,
        SLOT_TO_POSITION,
        POSITION_TO_SLOT,
        POSITION_SETTINGS,
        /** @type {Function|null} set by tags/tag-layout-styles.js */
        buildStyles: null,
        /**
         * Whether resting cards may be laid out in flow (flowFor). Off, every
         * card keeps the positioned layout; refreshPresentation() applies a change
         * to cards already on the page (the pixel-comparison harness flips it).
         */
        restingFlow: true,
        /**
         * Decide a card's resting layout again: something outside this module changed what it may be
         * (a status tag gained or lost its live backdrop filter, tags/status-tag-backdrop.js).
         * @param {HTMLElement} host
         */
        syncFlowOf(host) {
            const ctrl = host ? controllers.get(host) : null;
            if (ctrl && ctrl.layout) syncFlow(ctrl, resolveLayout(ctrl));
        },
        /** @returns {{alike: number, verdicts: number, probes: number, inspections: number}} What is remembered of the page's CSS, and how often it was asked (performance checks). */
        flowStats: () => ({ alike: flowAlike.size, verdicts: flowVerdicts.size, ...flowCounters }),
        /**
         * Whether group containers are nudged to the whole pixel they were painted from when they
         * were contained (flushSnap). Off, they stay where the layout puts them;
         * refreshPresentation() applies a change to cards already on the page (the
         * pixel-comparison harness flips it).
         */
        wholePixels: true,
        /** Run the pending whole-pixel pass now (tests; the page runs it in idle time). */
        flushSnap,
        /** @returns {{passes: number, cards: number, moved: number, deferred: number, passMs: number, scale: number, waiting: number}} Counts of the whole-pixel pass and the time its reads took (performance checks). */
        snapStats: () => ({ ...snapCounters, scale: layoutScale, waiting: pendingSnap.size }),
        /** @returns {{waiting: number, msPerCard: number}} What the idle pass still has to do, and what a card costs a slice (performance checks). */
        idleStats: () => ({ waiting: pendingAlike.size + pendingFreed.size + pendingSnap.size, msPerCard: idleMsPerCard }),
        normalizeGroup,
        readEdge,
        normalizeSettings,
        promoteLegacySettings,
        invalidateSettings,
        resolveLayout,
        lookSource,
        setPreviewLook,
        shapeOf,
        shapeOfCard,
        readShapeOverrides,
        shapesToWire,
        setCardContext,
        cardIdentity,
        awaitCardContext,
        releaseCardContext,
        resumePresentation,
        resumeDue,
        ensureHost,
        commitGroup,
        removeGroup,
        hasGroup,
        getGroup,
        refreshPresentation,
        describe,
        clearCard,
        clearAll,
        removeGroupEverywhere,
        prepareCard,
        compactQualityLabel,
        singleChipGroup,
        reinitialize,
        /** Run the pending fitting pass now (tests; the page runs it after the next paint). */
        flushFit,
        fitReveal,
        chipsThatFit,
        rowsHeight,
        rowBudget,
        isGroup: (name) => GROUPS.has(/** @type {string} */ (normalizeGroup(name))),
    };
    JE.core.tagLayout = api;
    JE.reinitializeTagLayout = reinitialize;

})(window.JellyfinEnhanced);
