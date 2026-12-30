/**
 * @file Media Tags admin tab, Colours tab: quality tag images (#958). One slot
 * per quality tag the server knows (4K, 1080p, ATMOS, HEVC ...): upload a PNG
 * or WebP to show it instead of that tag's text, for every user, on the web and
 * in native posters. An empty slot keeps the text chip. Uploads go straight to
 * the server (POST/DELETE JellyfinEnhanced/quality-tag-images/{slug},
 * administrator only); nothing here is a configuration field. Replacing or
 * removing an image can be undone from the bar at the bottom. The tags are
 * grouped by the category the server gives them (resolution, dynamic range,
 * video codec ...), each group
 * collapsed until it is opened or a search finds something in it; until the administrator asks for
 * all of them, only the common tags and those with an image show. The filter
 * always searches every tag.
 */
(function(JE) {
    'use strict';

    const A = JE.adminTags;
    if (!A) return;

    const API = 'JellyfinEnhanced/quality-tag-images';

    /** Category keys from the server (QualityTagRules.CategoryOfLabel), in display order, with their names. */
    const GROUPS = [
        ['resolution', 'Resolution'], ['dynamicRange', 'Dynamic range'], ['videoCodec', 'Video codec'], ['audioInfo', 'Audio'],
        ['source', 'Source'], ['specialFormat', 'Special format'], ['edition', 'Edition'], ['other', 'Other'],
    ];

    const GROUP_KEYS = new Set(GROUPS.map(([key]) => key));

    /** @param {{Category?: string}} entry @returns {string} The group a label is listed in. */
    const groupOf = (entry) => (entry.Category && GROUP_KEYS.has(entry.Category) ? entry.Category : 'other');

    /** Tags shown before the administrator asks for every tag (any tag with an image shows as well). */
    const COMMON = new Set([
        '4K', '1080p', '720p', 'SD',
        'Dolby Vision', 'HDR10+', 'HDR10', 'HDR', 'SDR',
        'AV1', 'HEVC', 'H264',
        'TRUEHD ATMOS', 'DTS-X', 'ATMOS', 'DD+ ATMOS', 'TRUEHD', 'DTS-HD MA', 'Dolby Digital+', 'DTS', 'Dolby Digital',
        'REMUX', 'BluRay', 'WEB',
        'IMAX', '3D',
        "Director's Cut", 'Extended',
    ]);

    /**
     * Each page view's state: the labels the server listed (null until it answers), a filter, whether every tag
     * shows and which groups were opened.
     * @type {WeakMap<Object, {labels: Array<{Label: string, Slug: string, Category?: string, Rank?: number|null, Version: string|null, Width: number|null, Height: number|null}>|null, failed: boolean, filter: string, limits: Object|null, busy: Set<string>, showAll: boolean, opened: Set<string>}>}
     */
    const states = new WeakMap();

    /** @param {Object} ctx @returns {ReturnType<typeof states.get> & {}} */
    const stateOf = (ctx) => {
        let state = states.get(ctx);
        if (!state) states.set(ctx, state = { labels: null, failed: false, filter: '', limits: null, busy: new Set(), showAll: false, opened: new Set() });
        return state;
    };

    /** @returns {Record<string, string>} Jellyfin's auth header for a raw fetch (multipart cannot go through ApiClient.ajax). */
    const authHeaders = () => {
        const token = ApiClient.accessToken ? ApiClient.accessToken() : '';
        return { 'Authorization': `MediaBrowser Token="${token}"`, 'X-Emby-Token': token };
    };

    /**
     * The address of a stored image, the same one the posters load.
     * @param {{Slug: string, Version: string|null}} entry
     * @returns {string}
     */
    const imageUrl = (entry) => ApiClient.getUrl(`JellyfinEnhanced/quality-tag-image/${entry.Slug}`, { v: entry.Version || '' });

    /**
     * Reads the error text of a refused request.
     * @param {Response} response
     * @returns {Promise<string>}
     */
    async function errorOf(response) {
        try {
            const body = await response.json();
            if (body && typeof body.Error === 'string') return body.Error;
        } catch { /* not JSON */ }
        return A.fmt('The server refused the image ({status}).', { status: response.status });
    }

    /**
     * Upload a file or blob for a slug.
     * @param {string} slug
     * @param {Blob} file
     * @returns {Promise<Object>} The stored entry.
     */
    async function upload(slug, file) {
        const form = new FormData();
        form.append('file', file, 'image');
        const response = await fetch(ApiClient.getUrl(`${API}/${slug}`), { method: 'POST', body: form, headers: authHeaders() });
        if (!response.ok) throw new Error(await errorOf(response));
        return response.json();
    }

    /**
     * Remove a slug's image.
     * @param {string} slug
     * @returns {Promise<void>}
     */
    async function remove(slug) {
        const response = await fetch(ApiClient.getUrl(`${API}/${slug}`), { method: 'DELETE', headers: authHeaders() });
        if (!response.ok && response.status !== 404) throw new Error(await errorOf(response));
    }

    /**
     * The stored image's bytes, kept for Undo before it is replaced or removed.
     * @param {Object} entry
     * @returns {Promise<Blob|null>}
     */
    async function snapshot(entry) {
        if (!entry?.Version) return null;
        try {
            const response = await fetch(imageUrl(entry), { cache: 'no-store' });
            return response.ok ? await response.blob() : null;
        } catch {
            return null;
        }
    }

    /**
     * Put a label's new state into the list, the public configuration this page's posters read, and redraw them.
     * @param {Object} ctx
     * @param {string} slug
     * @param {{Version: string|null, Width: number|null, Height: number|null}} stored
     */
    function apply(ctx, slug, stored) {
        const state = stateOf(ctx);
        const entry = state.labels?.find((l) => l.Slug === slug);
        if (!entry) return;
        Object.assign(entry, { Version: stored.Version || null, Width: stored.Width || null, Height: stored.Height || null });
        const map = {};
        for (const l of state.labels || []) if (l.Version) map[l.Label] = { Slug: l.Slug, Version: l.Version, Width: l.Width, Height: l.Height };
        if (JE.pluginConfig) JE.pluginConfig.QualityTagImages = Object.keys(map).length ? map : null;
        JE.core?.tagRenderer?.reinitialize?.('quality');
        ctx.refresh({ controls: false });
    }

    /**
     * Run a change for one slot: the slot is busy meanwhile, the result goes into the page, failures show.
     * @param {Object} ctx
     * @param {string} slug
     * @param {() => Promise<Object|null>} work - Resolves the stored entry, or null when removed.
     * @returns {Promise<boolean>} Whether it worked.
     */
    async function change(ctx, slug, work) {
        const state = stateOf(ctx);
        state.busy.add(slug);
        draw(ctx);
        try {
            const stored = await work();
            if (!ctx.isCurrent()) return false;
            apply(ctx, slug, stored || { Version: null, Width: null, Height: null });
            return true;
        } catch (err) {
            if (ctx.isCurrent()) ctx.snack(err instanceof Error && err.message ? err.message : A.fmt('The image could not be saved.'));
            return false;
        } finally {
            state.busy.delete(slug);
            if (ctx.isCurrent()) draw(ctx);
        }
    }

    /**
     * Put back what a slot held before a change (Undo).
     * @param {Object} ctx
     * @param {string} slug
     * @param {Blob|null} before
     */
    function restore(ctx, slug, before) {
        change(ctx, slug, () => (before ? upload(slug, before) : remove(slug).then(() => null)));
    }

    /**
     * Upload a picked file to a slot, with Undo.
     * @param {Object} ctx
     * @param {Object} entry
     * @param {File} file
     */
    async function pick(ctx, entry, file) {
        const limits = stateOf(ctx).limits;
        if (!/^image\/(png|webp)$/.test(file.type)) {
            ctx.snack(A.fmt('Only PNG or WebP images are accepted.'));
            return;
        }
        if (limits?.MaxFileBytes && file.size > limits.MaxFileBytes) {
            ctx.snack(A.fmt('The file is larger than {size} KB.', { size: Math.round(limits.MaxFileBytes / 1024) }));
            return;
        }
        const before = await snapshot(entry);
        if (!ctx.isCurrent()) return;
        const ok = await change(ctx, entry.Slug, () => upload(entry.Slug, file));
        if (ok) ctx.snack(A.fmt(before ? '{name} image replaced' : '{name} now shows an image', { name: entry.Label }), () => restore(ctx, entry.Slug, before));
    }

    /**
     * Remove a slot's image, with Undo.
     * @param {Object} ctx
     * @param {Object} entry
     */
    async function clear(ctx, entry) {
        const before = await snapshot(entry);
        if (!ctx.isCurrent()) return;
        const ok = await change(ctx, entry.Slug, () => remove(entry.Slug).then(() => null));
        if (ok) ctx.snack(A.fmt('{name} shows its text again', { name: entry.Label }), before ? () => restore(ctx, entry.Slug, before) : null);
    }

    /**
     * One slot: the preview, the tag's name, its size and the Upload / Replace / Remove buttons.
     * @param {Object} ctx
     * @param {Object} entry
     * @param {boolean} busy
     * @returns {HTMLElement}
     */
    function slotOf(ctx, entry, busy) {
        const tile = document.createElement('div');
        tile.className = 'je-qti-slot';
        tile.dataset.slug = entry.Slug;
        tile.toggleAttribute('data-has-image', !!entry.Version);
        tile.setAttribute('aria-busy', String(busy));

        const preview = document.createElement('div');
        preview.className = 'je-qti-preview';
        if (entry.Version) {
            const img = document.createElement('img');
            img.src = imageUrl(entry);
            img.alt = A.fmt('{name} image', { name: entry.Label });
            if (entry.Width && entry.Height) { img.width = entry.Width; img.height = entry.Height; }
            preview.appendChild(img);
        } else {
            // The chip as it looks now: the colours the editor above shows, the text an administrator set, dimmed when hidden.
            const chip = document.createElement('span');
            chip.className = 'je-qti-text';
            chip.textContent = (typeof JE.core?.tagText?.of === 'function' && JE.core.tagText.of('quality', entry.Label)) || entry.Label;
            const colours = A.chipColour?.(entry.Label);
            if (colours) {
                chip.classList.add('je-qti-text--coloured');
                if (colours.background) chip.style.background = colours.background;
                if (colours.text) chip.style.color = colours.text;
                if (colours.border) chip.style.borderColor = colours.border;
            }
            if (JE.core?.tagHidden?.hides?.('quality', entry.Label)) {
                chip.classList.add('je-qti-text--hidden');
                chip.title = A.fmt('Hidden for everyone');
            }
            preview.appendChild(chip);
        }

        const name = document.createElement('div');
        name.className = 'je-qti-name';
        name.textContent = entry.Label;
        const size = document.createElement('div');
        size.className = 'je-qti-size';
        size.textContent = entry.Version && entry.Width ? `${entry.Width} × ${entry.Height}` : A.fmt('Text');

        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/png,image/webp';
        input.hidden = true;
        input.id = `jeQti-${entry.Slug}`;
        input.addEventListener('change', () => {
            const file = input.files?.[0];
            input.value = '';
            if (file) pick(ctx, entry, file);
        });

        const actions = document.createElement('div');
        actions.className = 'je-qti-actions';
        const choose = document.createElement('button');
        choose.type = 'button';
        choose.className = 'je-ta-button je-qti-button';
        choose.disabled = busy;
        choose.textContent = A.fmt(entry.Version ? 'Replace' : 'Upload');
        choose.setAttribute('aria-label', A.fmt(entry.Version ? 'Replace the {name} image' : 'Upload an image for {name}', { name: entry.Label }));
        choose.addEventListener('click', () => input.click());
        actions.appendChild(choose);
        if (entry.Version) {
            const drop = document.createElement('button');
            drop.type = 'button';
            drop.className = 'je-ta-button je-ta-button--danger je-qti-button';
            drop.disabled = busy;
            drop.textContent = A.fmt('Remove');
            drop.setAttribute('aria-label', A.fmt('Remove the {name} image', { name: entry.Label }));
            drop.addEventListener('click', () => clear(ctx, entry));
            actions.appendChild(drop);
        }
        tile.append(preview, name, size, actions, input);
        return tile;
    }

    /**
     * The labels of each category, in the order their chips stack (editions alphabetically).
     * @param {Array<Object>} labels
     * @returns {Array<{key: string, name: string, labels: Array<Object>}>}
     */
    function groupsOf(labels) {
        return GROUPS.map(([key, name]) => ({
            key,
            name,
            labels: labels
                .filter((l) => groupOf(l) === key)
                .sort((a, b) => (a.Rank ?? Infinity) - (b.Rank ?? Infinity) || a.Label.localeCompare(b.Label)),
        })).filter((g) => g.labels.length);
    }

    /**
     * Draw the groups and their slots: every tag matching the filter, else the common tags and those with an
     * image, or every tag once the administrator asked for them.
     * @param {Object} ctx
     */
    function draw(ctx) {
        const section = ctx.root.querySelector('[data-section="quality-images"]');
        const body = section?.querySelector('[data-qti-grid]');
        if (!section || !body) return;
        const state = stateOf(ctx);
        const status = /** @type {HTMLElement|null} */ (section.querySelector('[data-qti-status]'));
        const more = /** @type {HTMLButtonElement|null} */ (section.querySelector('[data-qti-all]'));
        if (!state.labels) {
            body.replaceChildren();
            if (more) more.hidden = true;
            if (status) status.textContent = A.fmt(state.failed ? 'The quality tags could not be loaded. Reload the page to try again.' : 'Loading…');
            return;
        }
        const filter = state.filter.trim().toLowerCase();
        const total = state.labels.length;
        const used = state.labels.filter((l) => l.Version).length;
        const fewer = !filter && !state.showAll;
        const shown = state.labels.filter((l) => (filter ? l.Label.toLowerCase().includes(filter) : !fewer || !!l.Version || COMMON.has(l.Label)));
        if (status) {
            status.textContent = !shown.length
                ? A.fmt('No quality tag matches "{text}".', { text: state.filter.trim() })
                : A.fmt('{used} of {total} tags show an image.', { used, total });
        }
        if (more) {
            // Searching always covers every tag, so the switch only matters without a filter.
            more.hidden = !!filter || shown.length === total && !state.showAll;
            more.textContent = state.showAll
                ? A.fmt('Show only common tags')
                : A.fmt('Show all {total} tags ({hidden} more)', { total, hidden: total - shown.length });
            more.setAttribute('aria-expanded', String(state.showAll));
        }
        body.replaceChildren(...groupsOf(shown).map((group) => {
            const all = state.labels.filter((l) => groupOf(l) === group.key);
            const withImage = all.filter((l) => l.Version).length;
            const details = document.createElement('details');
            details.className = 'je-qti-group';
            details.dataset.qtiGroup = group.key;
            // A search opens every group it found something in.
            details.open = !!filter || state.opened.has(group.key);
            details.addEventListener('toggle', () => {
                if (filter) return;
                if (details.open) state.opened.add(group.key);
                else state.opened.delete(group.key);
            });
            const summary = document.createElement('summary');
            summary.className = 'je-qti-group-toggle';
            const icon = document.createElement('span');
            icon.className = 'material-icons';
            icon.setAttribute('aria-hidden', 'true');
            icon.textContent = 'expand_more';
            const title = document.createElement('span');
            title.className = 'je-qti-group-name';
            title.textContent = A.fmt(group.name);
            const count = document.createElement('span');
            count.className = 'je-qti-group-count';
            count.textContent = A.fmt('{count} {count|tag|tags}', { count: all.length })
                + (withImage ? A.fmt(', {used} with an image', { used: withImage }) : '')
                + (group.labels.length < all.length ? A.fmt(', {shown} shown', { shown: group.labels.length }) : '');
            summary.append(icon, title, count);
            const grid = document.createElement('div');
            grid.className = 'je-qti-slots';
            grid.append(...group.labels.map((entry) => slotOf(ctx, entry, state.busy.has(entry.Slug))));
            details.append(summary, grid);
            return details;
        }));
    }

    A.registerSection({
        id: 'quality-images',
        tab: 'colours',
        order: 20,
        title: 'Quality tag images',
        hint: 'Show your own image instead of a quality tag\'s text, for every user, on the web and in native posters. Tags without an image keep their text.',
        render(ctx, body) {
            const state = stateOf(ctx);
            body.innerHTML = `<p class="je-ta-hint">${ctx.tx('PNG or WebP, up to 1 MB and 1024 × 512 pixels. Images are drawn as tall as a text tag and at most five times as wide. Hidden tags stay hidden.')}</p>
                <div class="je-qti-toolbar">
                    <input type="search" class="je-qti-filter" data-qti-filter placeholder="${ctx.tx('Find a quality tag')}" aria-label="${ctx.tx('Find a quality tag')}">
                    <span class="je-ta-hint je-qti-status" data-qti-status role="status"></span>
                </div>
                <div class="je-qti-grid" data-qti-grid id="jeQtiGroups"></div>
                <button type="button" class="je-ta-button je-qti-all" data-qti-all aria-controls="jeQtiGroups" hidden></button>`;
            const filter = /** @type {HTMLInputElement} */ (body.querySelector('[data-qti-filter]'));
            filter.value = state.filter;
            filter.addEventListener('input', () => {
                state.filter = filter.value;
                draw(ctx);
            });
            body.querySelector('[data-qti-all]')?.addEventListener('click', () => {
                state.showAll = !state.showAll;
                draw(ctx);
            });
            // A colour edit above redraws the chips of the slots without an image.
            ctx.root.addEventListener('je-tag-colours', () => { if (ctx.isCurrent()) draw(ctx); }, { signal: ctx.signal });
            draw(ctx);
            ApiClient.ajax({ type: 'GET', url: ApiClient.getUrl(API), dataType: 'json' }).then((list) => {
                if (!ctx.isCurrent()) return;
                state.labels = Array.isArray(list?.Labels) ? list.Labels : [];
                state.limits = list || null;
                state.failed = false;
                draw(ctx);
            }).catch((err) => {
                console.warn('🪼 Jellyfin Enhanced: could not load the quality tag images', err);
                if (!ctx.isCurrent()) return;
                state.failed = true;
                draw(ctx);
            });
        },
    });
})(window.JellyfinEnhanced);
