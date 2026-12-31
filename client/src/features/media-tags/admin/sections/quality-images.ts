/**
 * @file Media Tags admin tab, Colours tab: quality tag images (#958). One slot
 * per quality tag the server knows (4K, 1080p, ATMOS, HEVC ...): upload a PNG
 * or WebP to show it instead of that tag's text, for every user, on the web and
 * in native posters. An empty slot keeps the text chip. Uploads go straight to
 * the server (POST/DELETE JellyfinEnhanced/quality-tag-images/{slug},
 * administrator only); nothing here is a configuration field. Replacing or
 * removing an image can be undone from the bar at the bottom. The tags are
 * grouped by the category the server gives them (resolution, dynamic range,
 * video codec ...), each group closed until it is opened or a search finds
 * something in it; until the administrator asks for all of them, only the
 * common tags and those with an image show. The filter always searches every tag. An empty slot shows the tag's chip
 * as the editor above has it: its colours, its text, and dimmed when it is hidden for everyone. Upstream ships it as sections/quality-images.js;
 * here colours.ts installs it, so it loads with the Colours tab's own module.
 */
import { createTagHidden, type TagHidden } from '../../pipeline/tag-hidden';
import { createTagText, type TagText } from '../../pipeline/tag-text';
import { apiClient } from '../host';
import type { Colours } from '../tag-styles-model';
import type { AdminTagsApi, PageContext } from '../types';
import { installSection } from './install';

const API = 'JellyfinEnhanced/quality-tag-images';

/** Category keys from the server (QualityTagRules.CategoryOfLabel), in display order, with their names. */
const GROUPS: ReadonlyArray<readonly [string, string]> = [
    ['resolution', 'Resolution'], ['dynamicRange', 'Dynamic range'], ['videoCodec', 'Video codec'], ['audioInfo', 'Audio'],
    ['source', 'Source'], ['specialFormat', 'Special format'], ['edition', 'Edition'], ['other', 'Other'],
];

const GROUP_KEYS = new Set(GROUPS.map(([key]) => key));

/** Tags shown before the administrator asks for every tag (any tag with an image shows as well). */
const COMMON = new Set([
    '4K', '1080p', '720p', 'SD',
    'Dolby Vision', 'HDR10+', 'HDR10', 'HDR', 'SDR',
    'AV1', 'HEVC', 'H264',
    'TRUEHD ATMOS', 'DTS-X', 'ATMOS', 'DD+ ATMOS', 'TRUEHD', 'DTS-HD MA', 'Dolby Digital+', 'DTS', 'Dolby Digital',
    'REMUX', 'BluRay', 'WEB',
    'IMAX', '3D',
    'Director\'s Cut', 'Extended',
]);

/** One quality tag as GET quality-tag-images lists it. */
interface Slot {
    Label: string;
    Slug: string;
    Category: string | null;
    Rank: number | null;
    Version: string | null;
    Width: number | null;
    Height: number | null;
}

/** What a slot holds after a change: the stored image, or nothing. */
type Stored = Pick<Slot, 'Version' | 'Width' | 'Height'>;

/** Each page view's state: the labels the server listed (null until it answers), a filter, Show all and opened groups. */
interface State {
    labels: Slot[] | null;
    failed: boolean;
    filter: string;
    maxFileBytes: number | null;
    busy: Set<string>;
    showAll: boolean;
    opened: Set<string>;
    /** The groups that were open before every tag was asked for. */
    openedBefore: Set<string>;
    /** Where the focus was when the list was drawn anew (no slug: on the group's line); it goes back there once it can. */
    focus: { group: string; slug: string; remove: boolean } | null;
    hidden: TagHidden;
    texts: TagText;
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** A slot from the server's answer, or null when it is not one. */
function slotOf(value: unknown): Slot | null {
    if (!isObject(value)) return null;
    const label = text(value.Label);
    const slug = text(value.Slug);
    if (!label || !slug) return null;
    return { Label: label, Slug: slug, Category: text(value.Category), Rank: count(value.Rank), Version: text(value.Version), Width: count(value.Width), Height: count(value.Height) };
}

/** The stored state an upload answered with. */
function storedOf(value: unknown): Stored {
    const slot = isObject(value) ? value : {};
    return { Version: text(slot.Version), Width: count(slot.Width), Height: count(slot.Height) };
}

/** A refused change: another administrator's image is there by now (`stored`). */
class Superseded extends Error {
    constructor(message: string, readonly stored: Stored) { super(message); }
}

/** The group a label is listed in. */
const groupOf = (entry: Slot): string => (entry.Category && GROUP_KEYS.has(entry.Category) ? entry.Category : 'other');

const states = new WeakMap<PageContext, State>();

function stateOf(ctx: PageContext): State {
    let state = states.get(ctx);
    if (!state) states.set(ctx, state = {
        labels: null, failed: false, filter: '', maxFileBytes: null, busy: new Set(), showAll: false, opened: new Set(), openedBefore: new Set(), focus: null,
        hidden: createTagHidden(() => ctx.config), texts: createTagText(() => ctx.config),
    });
    return state;
}

/** Jellyfin's auth header for a raw fetch (multipart cannot go through ApiClient.ajax). */
const authHeaders = (): Record<string, string> => ({ Authorization: `MediaBrowser Token="${apiClient().accessToken?.() ?? ''}"` });

/** The address of a stored image, the same one the posters load. */
const imageUrl = (entry: Pick<Slot, 'Slug' | 'Version'>): string => apiClient().getUrl(`JellyfinEnhanced/quality-tag-image/${entry.Slug}`, { v: entry.Version || '' });

/** @param coloursOf The colours a quality tag's chip has now, as the editor above this card shows them. */
export function installQualityImages(coloursOf: (label: string) => Colours): void {
    installSection((A: AdminTagsApi, JE) => {
        /** Why a request was refused. */
        async function errorOf(response: Response): Promise<Error> {
            try {
                const body: unknown = await response.json();
                if (response.status === 409 && isObject(body)) return new Superseded(A.fmt('Changed elsewhere: {fields}', { fields: String(body.Label) }), storedOf(body));
                if (isObject(body) && typeof body.Error === 'string') return new Error(body.Error);
            } catch { /* not JSON */ }
            return new Error(A.fmt('The server refused the image ({status}).', { status: response.status }));
        }

        /** Where a slug's image is stored and removed; `expected`: only while the slot holds that version ('none': no image). */
        const slotUrl = (slug: string, expected?: string): string => apiClient().getUrl(`${API}/${slug}`, expected ? { expected } : undefined);

        /** Upload a file or blob for a slug; resolves the stored entry. */
        async function upload(slug: string, file: Blob, expected?: string): Promise<Stored> {
            const form = new FormData();
            form.append('file', file, 'image');
            const response = await fetch(slotUrl(slug, expected), { method: 'POST', body: form, headers: authHeaders() });
            if (!response.ok) throw await errorOf(response);
            return storedOf(await response.json());
        }

        /** Remove a slug's image. */
        async function remove(slug: string, expected?: string): Promise<null> {
            const response = await fetch(slotUrl(slug, expected), { method: 'DELETE', headers: authHeaders() });
            if (!response.ok && response.status !== 404) throw await errorOf(response);
            return null;
        }

        /** The stored image's bytes, kept for Undo before it is replaced or removed. */
        async function snapshot(entry: Slot): Promise<Blob | null> {
            if (!entry.Version) return null;
            try {
                const response = await fetch(imageUrl(entry), { cache: 'no-store' });
                return response.ok ? await response.blob() : null;
            } catch {
                return null;
            }
        }

        /** Put a label's new state into the list, the public configuration this page's posters read, and redraw them. */
        function apply(ctx: PageContext, slug: string, stored: Stored): void {
            const state = stateOf(ctx);
            const entry = state.labels?.find((l) => l.Slug === slug);
            if (!entry) return;
            Object.assign(entry, { Version: stored.Version || null, Width: stored.Width || null, Height: stored.Height || null });
            const map: Record<string, { Slug: string; Version: string; Width: number | null; Height: number | null }> = {};
            for (const l of state.labels || []) if (l.Version) map[l.Label] = { Slug: l.Slug, Version: l.Version, Width: l.Width, Height: l.Height };
            if (JE.pluginConfig) JE.pluginConfig.QualityTagImages = Object.keys(map).length ? map : null;
            JE.core?.tagRenderer?.reinitialize?.('quality');
            ctx.refresh({ controls: false });
        }

        /** Run a change for one slot: the slot is busy meanwhile, the result goes into the page, failures show. */
        async function change(ctx: PageContext, slug: string, work: () => Promise<Stored | null>): Promise<boolean> {
            const state = stateOf(ctx);
            state.busy.add(slug);
            draw(ctx);
            try {
                const stored = await work();
                if (!ctx.isCurrent()) return false;
                apply(ctx, slug, stored || { Version: null, Width: null, Height: null });
                return true;
            } catch (err) {
                if (ctx.isCurrent() && err instanceof Superseded) apply(ctx, slug, err.stored);
                if (ctx.isCurrent()) ctx.snack(err instanceof Error && err.message ? err.message : A.fmt('The image could not be saved.'));
                return false;
            } finally {
                state.busy.delete(slug);
                if (ctx.isCurrent()) draw(ctx);
            }
        }

        /** Put back what a slot held before a change (Undo), while it holds what that change left there. */
        function restore(ctx: PageContext, slug: string, before: Blob | null, left: string): void {
            void change(ctx, slug, () => (before ? upload(slug, before, left) : remove(slug, left)));
        }

        /** Upload a picked file to a slot, with Undo. */
        async function pick(ctx: PageContext, entry: Slot, file: File): Promise<void> {
            const max = stateOf(ctx).maxFileBytes;
            if (!/^image\/(png|webp)$/.test(file.type)) {
                ctx.snack(A.fmt('Only PNG or WebP images are accepted.'));
                return;
            }
            if (max && file.size > max) {
                ctx.snack(A.fmt('The file is larger than {size} KB.', { size: Math.round(max / 1024) }));
                return;
            }
            const replaces = !!entry.Version;
            const before = await snapshot(entry);
            if (!ctx.isCurrent()) return;
            let left = '';
            const ok = await change(ctx, entry.Slug, async () => {
                const stored = await upload(entry.Slug, file);
                left = stored.Version || '';
                return stored;
            });
            // (An old image that could not be read cannot be put back: Undo would take the slot's image away.)
            if (ok) ctx.snack(A.fmt(replaces ? '{name} image replaced' : '{name} now shows an image', { name: entry.Label }), replaces && !before ? null : () => restore(ctx, entry.Slug, before, left));
        }

        /** Remove a slot's image, with Undo. */
        async function clear(ctx: PageContext, entry: Slot): Promise<void> {
            const before = await snapshot(entry);
            if (!ctx.isCurrent()) return;
            const ok = await change(ctx, entry.Slug, () => remove(entry.Slug));
            if (ok) ctx.snack(A.fmt('{name} shows its text again', { name: entry.Label }), before ? () => restore(ctx, entry.Slug, before, 'none') : null);
        }

        /** The tag as the editor above has it: its colours, the words an administrator gave it, dimmed when it is hidden. */
        function paintChip(ctx: PageContext, chip: HTMLElement, label: string): void {
            const { background = '', text = '', border = '' } = coloursOf(label);
            Object.assign(chip.style, { background, color: text, borderColor: border });
            const { hidden: tagHidden, texts } = stateOf(ctx);
            chip.textContent = texts.of('quality', label) ?? label;
            const hidden = tagHidden.hides('quality', label);
            chip.classList.toggle('je-qti-text--hidden', hidden);
            chip.title = hidden ? A.fmt('Hidden for everyone') : '';
        }

        /** A tag's colours, words or visibility changed: the slots without an image follow, and nothing else is drawn. */
        function repaint(ctx: PageContext): void {
            const labels = new Map(stateOf(ctx).labels?.map((entry) => [entry.Slug, entry.Label]));
            for (const chip of ctx.root.querySelectorAll<HTMLElement>('[data-section="quality-images"] .je-qti-text')) {
                const label = labels.get(chip.closest<HTMLElement>('.je-qti-slot')?.dataset.slug ?? '');
                if (label) paintChip(ctx, chip, label);
            }
        }

        /** One slot: the preview, the tag's name, its size and the Upload / Replace / Remove buttons. */
        function tileOf(ctx: PageContext, entry: Slot, busy: boolean): HTMLElement {
            const doc = ctx.root.ownerDocument;
            const tile = doc.createElement('div');
            tile.className = 'je-qti-slot';
            tile.dataset.slug = entry.Slug;
            tile.toggleAttribute('data-has-image', !!entry.Version);
            tile.setAttribute('aria-busy', String(busy));

            const preview = doc.createElement('div');
            preview.className = 'je-qti-preview';
            if (entry.Version) {
                const img = doc.createElement('img');
                img.src = imageUrl(entry);
                img.alt = A.fmt('{name} image', { name: entry.Label });
                if (entry.Width && entry.Height) { img.width = entry.Width; img.height = entry.Height; }
                preview.appendChild(img);
            } else {
                const chip = doc.createElement('span');
                chip.className = 'je-qti-text';
                paintChip(ctx, chip, entry.Label);
                preview.appendChild(chip);
            }

            const name = doc.createElement('div');
            name.className = 'je-qti-name';
            name.textContent = entry.Label;
            const size = doc.createElement('div');
            size.className = 'je-qti-size';
            size.textContent = entry.Version && entry.Width ? `${entry.Width} × ${entry.Height}` : A.fmt('Text');

            const input = doc.createElement('input');
            input.type = 'file';
            input.accept = 'image/png,image/webp';
            input.hidden = true;
            input.id = `jeQti-${entry.Slug}`;
            input.addEventListener('change', () => {
                const file = input.files?.[0];
                input.value = '';
                if (file) void pick(ctx, entry, file);
            });

            const actions = doc.createElement('div');
            actions.className = 'je-qti-actions';
            const choose = doc.createElement('button');
            choose.type = 'button';
            choose.className = 'je-ta-button je-qti-button';
            choose.disabled = busy;
            choose.textContent = A.fmt(entry.Version ? 'Replace' : 'Upload');
            choose.setAttribute('aria-label', A.fmt(entry.Version ? 'Replace the {name} image' : 'Upload an image for {name}', { name: entry.Label }));
            choose.addEventListener('click', () => input.click());
            actions.appendChild(choose);
            if (entry.Version) {
                const drop = doc.createElement('button');
                drop.type = 'button';
                drop.className = 'je-ta-button je-ta-button--danger je-qti-button';
                drop.disabled = busy;
                drop.textContent = A.fmt('Remove');
                drop.setAttribute('aria-label', A.fmt('Remove the {name} image', { name: entry.Label }));
                drop.addEventListener('click', () => { void clear(ctx, entry); });
                actions.appendChild(drop);
            }
            tile.append(preview, name, size, actions, input);
            return tile;
        }

        /** The labels of each category, in the order their chips stack (editions alphabetically). */
        function groupsOf(labels: readonly Slot[]): Array<{ key: string; name: string; labels: Slot[] }> {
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
         */
        function draw(ctx: PageContext): void {
            const section = ctx.root.querySelector('[data-section="quality-images"]');
            const body = section?.querySelector('[data-qti-grid]');
            if (!section || !body) return;
            const doc = ctx.root.ownerDocument;
            const state = stateOf(ctx);
            const status = section.querySelector<HTMLElement>('[data-qti-status]');
            const more = section.querySelector<HTMLButtonElement>('[data-qti-all]');
            if (!state.labels) {
                body.replaceChildren();
                if (more) more.hidden = true;
                if (status) status.textContent = A.fmt(state.failed ? 'The quality tags could not be loaded. Reload the page to try again.' : 'Loading…');
                return;
            }
            const labels = state.labels;
            const filter = state.filter.trim().toLowerCase();
            const total = labels.length;
            const used = labels.filter((l) => l.Version).length;
            const fewer = !filter && !state.showAll;
            const shown = labels.filter((l) => (filter ? l.Label.toLowerCase().includes(filter) : !fewer || !!l.Version || COMMON.has(l.Label)));
            if (status) {
                status.textContent = !shown.length
                    ? A.fmt('No quality tag matches "{text}".', { text: state.filter.trim() })
                    : A.fmt('{used} of {total} tags show an image.', { used, total });
            }
            if (more) {
                // Searching always covers every tag, so the switch only matters without a filter.
                more.hidden = !!filter || (shown.length === total && !state.showAll);
                more.textContent = state.showAll
                    ? A.fmt('Show only common tags')
                    : A.fmt('Show all {total} tags ({hidden} more)', { total, hidden: total - shown.length });
                more.setAttribute('aria-expanded', String(state.showAll));
            }
            const pressed = doc.activeElement;
            const slot = pressed?.closest<HTMLElement>('.je-qti-slot');
            const within = pressed?.closest<HTMLElement>('.je-qti-group')?.dataset.qtiGroup;
            if (within) state.focus = { group: within, slug: slot?.dataset.slug ?? '', remove: !!slot && pressed !== slot.querySelector('button') };
            // The administrator has gone on to something else.
            else if (pressed && pressed !== doc.body) state.focus = null;
            body.replaceChildren(...groupsOf(shown).map((group) => {
                const all = labels.filter((l) => groupOf(l) === group.key);
                const withImage = all.filter((l) => l.Version).length;
                const details = doc.createElement('details');
                details.className = 'je-qti-group';
                details.dataset.qtiGroup = group.key;
                // A search opens every group it found something in.
                details.open = !!filter || state.opened.has(group.key);
                details.addEventListener('toggle', () => {
                    if (filter || !details.isConnected) return;
                    if (details.open) state.opened.add(group.key);
                    else state.opened.delete(group.key);
                });
                const summary = doc.createElement('summary');
                summary.className = 'je-qti-group-toggle';
                const icon = doc.createElement('span');
                icon.className = 'material-icons';
                icon.setAttribute('aria-hidden', 'true');
                icon.textContent = 'expand_more';
                const title = doc.createElement('span');
                title.className = 'je-qti-group-name';
                title.textContent = A.fmt(group.name);
                const counted = doc.createElement('span');
                counted.className = 'je-qti-group-count';
                counted.textContent = A.fmt('{count} {count|tag|tags}', { count: all.length })
                    + (withImage ? A.fmt(', {used} with an image', { used: withImage }) : '')
                    + (group.labels.length < all.length ? A.fmt(', {shown} shown', { shown: group.labels.length }) : '');
                summary.append(icon, title, counted);
                const grid = doc.createElement('div');
                grid.className = 'je-qti-slots';
                grid.append(...group.labels.map((entry) => tileOf(ctx, entry, state.busy.has(entry.Slug))));
                details.append(summary, grid);
                return details;
            }));
            if (!state.focus) return;
            const { group, slug, remove: dropped } = state.focus;
            const buttons = body.querySelectorAll<HTMLButtonElement>(`.je-qti-slot[data-slug="${slug}"] button`);
            const button = (dropped && buttons[1]) || buttons[0];
            if (button?.disabled) return;
            // A rare tag leaves the short list with its image, and an unknown group with its last tag.
            const place = button ?? body.querySelector<HTMLElement>(`[data-qti-group="${group}"] summary`) ?? more;
            place?.focus({ preventScroll: true });
            state.focus = null;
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
                const filter = body.querySelector<HTMLInputElement>('[data-qti-filter]');
                if (filter) {
                    filter.value = state.filter;
                    filter.addEventListener('input', () => {
                        state.filter = filter.value;
                        draw(ctx);
                    });
                }
                body.querySelector('[data-qti-all]')?.addEventListener('click', () => {
                    state.showAll = !state.showAll;
                    // All of them are to be seen, so every group opens; afterwards the groups are as they were.
                    if (state.showAll) state.openedBefore = state.opened;
                    state.opened = state.showAll ? new Set(GROUP_KEYS) : state.openedBefore;
                    draw(ctx);
                });
                ctx.root.addEventListener('je-tag-colours', () => { if (ctx.isCurrent()) repaint(ctx); }, { signal: ctx.signal });
                draw(ctx);
                apiClient().ajax({ type: 'GET', url: apiClient().getUrl(API), dataType: 'json' }).then((list) => {
                    if (!ctx.isCurrent()) return;
                    const answer = isObject(list) ? list : {};
                    state.labels = Array.isArray(answer.Labels) ? answer.Labels.map(slotOf).filter((s): s is Slot => s !== null) : [];
                    state.maxFileBytes = count(answer.MaxFileBytes);
                    state.failed = false;
                    draw(ctx);
                }).catch((err: unknown) => {
                    console.warn('🪼 Jellyfin Enhanced: could not load the quality tag images', err);
                    if (!ctx.isCurrent()) return;
                    state.failed = true;
                    draw(ctx);
                });
            },
            refresh: repaint,
        });
    });
}
