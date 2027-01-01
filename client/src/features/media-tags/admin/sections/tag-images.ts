/**
 * @file Media Tags admin tab, Look and feel tab: tag images (#958). One slot
 * per quality tag the server knows (4K, 1080p, ATMOS, HEVC ...) and per award:
 * upload a PNG or WebP to show it instead of that tag's own chip, for every
 * user, on the web and in native posters. An empty slot keeps the chip. Uploads
 * go straight to the server (POST/DELETE
 * JellyfinEnhanced/{quality,awards}-tag-images/{slug}, administrator only). Replacing or
 * removing an image can be undone from the bar at the bottom. The tags are
 * grouped by the category the server gives them (resolution, dynamic range,
 * video codec ...), then the awards, each group closed until it is opened or a search finds
 * something in it; until the administrator asks for all of them, only the
 * common tags, the awards and those with an image show. The filter always searches every tag. An empty slot shows the tag's chip
 * as the editor above has it: its colours, its text, and dimmed when it is hidden for everyone. Upstream ships it as sections/quality-images.js;
 * here colours.ts installs it, so it loads with the Colours tab's own module.
 * The awards are a list instead of tiles: each has its image, the image's size and its place in the order, and below
 * it stands how several share a poster (AwardsTagImageSizes, AwardsTagsOrder, AwardsTagImageArrangement).
 */
import { awardImageSizes, type TagImageGroup } from '../../pipeline/tag-images';
import { createTagHidden, type TagHidden } from '../../pipeline/tag-hidden';
import { createTagText, type TagText } from '../../pipeline/tag-text';
import { awardOrder, DEFAULT_ORDER } from '../../types/awards/awards-data';
import { all, allAs, closest, find, focus, isDisabled } from '../dom';
import { numberRows } from '../fields';
import { apiClient } from '../host';
import type { Colours } from '../tag-styles-model';
import type { AdminTagsApi, PageContext } from '../types';
import { installSection } from './install';

/** Each tag group's routes (list, and a slot's upload and removal; the stored image) and public setting. */
const SOURCES = {
    quality: { api: 'JellyfinEnhanced/quality-tag-images', image: 'JellyfinEnhanced/quality-tag-image', setting: 'QualityTagImages' },
    awards: { api: 'JellyfinEnhanced/awards-tag-images', image: 'JellyfinEnhanced/awards-tag-image', setting: 'AwardsTagImages' },
} as const;

const TAG_GROUPS: readonly TagImageGroup[] = ['quality', 'awards'];

/** Category keys from the server (TagImageStore.PlaceOf), in display order, with their names. */
const GROUPS: ReadonlyArray<readonly [string, string]> = [
    ['resolution', 'Resolution'], ['dynamicRange', 'Dynamic range'], ['videoCodec', 'Video codec'], ['audioInfo', 'Audio'],
    ['source', 'Source'], ['specialFormat', 'Special format'], ['edition', 'Edition'], ['awards', 'Awards'], ['other', 'Other'],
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

/** Where the Groups tab's link goes: the awards, or the whole list while they are not drawn. */
const AWARDS_ANCHOR = 'tag-images-awards';

/** An award image's size, in percent of the poster's width (Configuration/AwardImageSettings.cs); 0: as tall as the tags. */
const SIZE = { min: 10, max: 50 } as const;

/** A size the server takes: a whole percent in the range; less than half the smallest goes back to the tags' size. */
const sizeOf = (value: number): number => (value >= SIZE.min / 2 ? Math.min(SIZE.max, Math.max(SIZE.min, Math.round(value))) : 0);

/** The three ways several award images share a poster: a small picture of each says what it does. */
const ARRANGEMENTS = [
    { id: 'stack', name: 'Stacked', says: 'Every award image is large, one above the other.' },
    { id: 'row', name: 'Side by side', says: 'Award images are large, next to each other, as many as the poster is wide. They can reach under the tags in the opposite corner.' },
    { id: 'single', name: 'Only the first', says: 'The first award of the list that has an image and a size is large. The others stay small text tags.' },
] as const;

/** One tag as GET quality-tag-images or awards-tag-images lists it. */
interface Slot {
    /** The tag group it belongs to, and its place on this page: two groups may use the same slug. */
    group: TagImageGroup;
    id: string;
    Label: string;
    Name: string;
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
    focus: { group: string; slug: string; remove: boolean; control: string } | null;
    /** The Groups tab's link asked for the awards: they come into view once they are drawn. */
    goTo: boolean;
    hidden: TagHidden;
    texts: TagText;
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** A slot from the server's answer, or null when it is not one. */
function slotOf(group: TagImageGroup, value: unknown): Slot | null {
    if (!isObject(value)) return null;
    const label = text(value.Label);
    const slug = text(value.Slug);
    if (!label || !slug) return null;
    return { group, id: group === 'quality' ? slug : `${group}-${slug}`, Label: label, Name: text(value.Name) ?? label, Slug: slug, Category: text(value.Category), Rank: count(value.Rank), Version: text(value.Version), Width: count(value.Width), Height: count(value.Height) };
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
        labels: null, failed: false, filter: '', maxFileBytes: null, busy: new Set(), showAll: false, opened: new Set(), openedBefore: new Set(), focus: null, goTo: false,
        hidden: createTagHidden(() => ctx.config), texts: createTagText(() => ctx.config),
    });
    return state;
}

/** Jellyfin's auth header for a raw fetch (multipart cannot go through ApiClient.ajax). */
const authHeaders = (): Record<string, string> => ({ Authorization: `MediaBrowser Token="${apiClient().accessToken?.() ?? ''}"` });

/** The address of a stored image, the same one the posters load. */
const imageUrl = (entry: Pick<Slot, 'group' | 'Slug' | 'Version'>): string => apiClient().getUrl(`${SOURCES[entry.group].image}/${entry.Slug}`, { v: entry.Version || '' });

/** Whether a tag is on the short list, before the administrator asks for every tag. */
const isCommon = (entry: Slot): boolean => entry.group !== 'quality' || COMMON.has(entry.Label);

/** @param coloursOf The colours a tag's chip has now, as the editor above this card shows them. */
export function installTagImages(coloursOf: (group: TagImageGroup, label: string) => Colours): void {
    installSection((A: AdminTagsApi, JE) => {
        /** Why a request was refused. */
        async function errorOf(response: Response): Promise<Error> {
            try {
                const body: unknown = await response.json();
                if (response.status === 409 && isObject(body)) return new Superseded(A.fmt('Changed elsewhere: {fields}', { fields: String(body.Name ?? body.Label) }), storedOf(body));
                if (isObject(body) && typeof body.Error === 'string') return new Error(body.Error);
            } catch { /* not JSON */ }
            return new Error(A.fmt('The server refused the image ({status}).', { status: response.status }));
        }

        /** Where a slot's image is stored and removed; `expected`: only while the slot holds that version ('none': no image). */
        const slotUrl = (slot: Slot, expected?: string): string => apiClient().getUrl(`${SOURCES[slot.group].api}/${slot.Slug}`, expected ? { expected } : undefined);

        /** Upload a file or blob for a slot; resolves the stored entry. */
        async function upload(slot: Slot, file: Blob, expected?: string): Promise<Stored> {
            const form = new FormData();
            form.append('file', file, 'image');
            const response = await fetch(slotUrl(slot, expected), { method: 'POST', body: form, headers: authHeaders() });
            if (!response.ok) throw await errorOf(response);
            return storedOf(await response.json());
        }

        /** Remove a slot's image. */
        async function remove(slot: Slot, expected?: string): Promise<null> {
            const response = await fetch(slotUrl(slot, expected), { method: 'DELETE', headers: authHeaders() });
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
        function apply(ctx: PageContext, slot: Slot, stored: Stored): void {
            const state = stateOf(ctx);
            const entry = state.labels?.find((l) => l.id === slot.id);
            if (!entry) return;
            Object.assign(entry, { Version: stored.Version || null, Width: stored.Width || null, Height: stored.Height || null });
            const map: Record<string, { Slug: string; Version: string; Width: number | null; Height: number | null }> = {};
            for (const l of state.labels || []) if (l.group === slot.group && l.Version) map[l.Label] = { Slug: l.Slug, Version: l.Version, Width: l.Width, Height: l.Height };
            if (JE.pluginConfig) JE.pluginConfig[SOURCES[slot.group].setting] = Object.keys(map).length ? map : null;
            JE.core?.tagRenderer?.reinitialize?.(slot.group);
            ctx.refresh({ controls: false });
        }

        /** Run a change for one slot: the slot is busy meanwhile, the result goes into the page, failures show. */
        async function change(ctx: PageContext, slot: Slot, work: () => Promise<Stored | null>): Promise<boolean> {
            const state = stateOf(ctx);
            state.busy.add(slot.id);
            draw(ctx);
            try {
                const stored = await work();
                if (!ctx.isCurrent()) return false;
                apply(ctx, slot, stored || { Version: null, Width: null, Height: null });
                return true;
            } catch (err) {
                if (ctx.isCurrent() && err instanceof Superseded) apply(ctx, slot, err.stored);
                if (ctx.isCurrent()) ctx.snack(err instanceof Error && err.message ? err.message : A.fmt('The image could not be saved.'));
                return false;
            } finally {
                state.busy.delete(slot.id);
                if (ctx.isCurrent()) draw(ctx);
            }
        }

        /** Put back what a slot held before a change (Undo), while it holds what that change left there. */
        function restore(ctx: PageContext, slot: Slot, before: Blob | null, left: string): void {
            void change(ctx, slot, () => (before ? upload(slot, before, left) : remove(slot, left)));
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
            const ok = await change(ctx, entry, async () => {
                const stored = await upload(entry, file);
                left = stored.Version || '';
                return stored;
            });
            // (An old image that could not be read cannot be put back: Undo would take the slot's image away.)
            if (ok) ctx.snack(A.fmt(replaces ? '{name} image replaced' : '{name} now shows an image', { name: entry.Name }), replaces && !before ? null : () => restore(ctx, entry, before, left));
        }

        /** Remove a slot's image, with Undo. */
        async function clear(ctx: PageContext, entry: Slot): Promise<void> {
            const before = await snapshot(entry);
            if (!ctx.isCurrent()) return;
            const ok = await change(ctx, entry, () => remove(entry));
            if (ok) ctx.snack(A.fmt('{name} shows its own chip again', { name: entry.Name }), before ? () => restore(ctx, entry, before, 'none') : null);
        }

        /** The tag as the editor above has it: its colours, the words an administrator gave it, dimmed when it is hidden. */
        function paintChip(ctx: PageContext, chip: HTMLElement, { group, Label: label, Name }: Slot): void {
            const { background = '', text = '', border = '' } = coloursOf(group, label);
            Object.assign(chip.style, { background, color: text, borderColor: border });
            const { hidden: tagHidden, texts } = stateOf(ctx);
            chip.textContent = texts.of(group, label) ?? Name;
            const hidden = tagHidden.hides(group, label);
            chip.classList.toggle('je-qti-text--hidden', hidden);
            chip.title = hidden ? A.fmt('Hidden for everyone') : '';
        }

        /** A tag's colours, words or visibility changed: the slots without an image follow, and nothing else is drawn. */
        function repaint(ctx: PageContext): void {
            const slots = new Map(stateOf(ctx).labels?.map((entry) => [entry.id, entry]));
            for (const chip of ctx.root.querySelectorAll<HTMLElement>('[data-section="tag-images"] .je-qti-text')) {
                const slot = slots.get(chip.closest<HTMLElement>('.je-qti-slot')?.dataset.slug ?? '');
                if (slot) paintChip(ctx, chip, slot);
            }
        }

        /** One slot: the preview, the tag's name, its size and the Upload / Replace / Remove buttons. */
        function tileOf(ctx: PageContext, entry: Slot, busy: boolean, tag: 'div' | 'li' = 'div'): HTMLElement {
            const doc = ctx.root.ownerDocument;
            const tile = doc.createElement(tag);
            tile.className = 'je-qti-slot';
            tile.dataset.slug = entry.id;
            tile.toggleAttribute('data-has-image', !!entry.Version);
            tile.setAttribute('aria-busy', String(busy));

            const preview = doc.createElement('div');
            preview.className = 'je-qti-preview';
            if (entry.Version) {
                const img = doc.createElement('img');
                img.src = imageUrl(entry);
                img.alt = A.fmt('{name} image', { name: entry.Name });
                if (entry.Width && entry.Height) { img.width = entry.Width; img.height = entry.Height; }
                preview.appendChild(img);
            } else {
                const chip = doc.createElement('span');
                chip.className = 'je-qti-text';
                paintChip(ctx, chip, entry);
                preview.appendChild(chip);
            }

            const name = doc.createElement('div');
            name.className = 'je-qti-name';
            name.textContent = entry.Name;
            const size = doc.createElement('div');
            size.className = 'je-qti-size';
            size.textContent = entry.Version && entry.Width ? `${entry.Width} × ${entry.Height}` : A.fmt('Text');

            const input = doc.createElement('input');
            input.type = 'file';
            input.accept = 'image/png,image/webp';
            input.hidden = true;
            input.id = `jeQti-${entry.id}`;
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
            choose.setAttribute('aria-label', A.fmt(entry.Version ? 'Replace the {name} image' : 'Upload an image for {name}', { name: entry.Name }));
            choose.addEventListener('click', () => input.click());
            actions.appendChild(choose);
            if (entry.Version) {
                const drop = doc.createElement('button');
                drop.type = 'button';
                drop.className = 'je-ta-button je-ta-button--danger je-qti-button';
                drop.disabled = busy;
                drop.textContent = A.fmt('Remove');
                drop.setAttribute('aria-label', A.fmt('Remove the {name} image', { name: entry.Name }));
                drop.addEventListener('click', () => { void clear(ctx, entry); });
                actions.appendChild(drop);
            }
            tile.append(preview, name, size, actions, input);
            return tile;
        }

        /** One award: its image as on the other tags' tiles, then the image's size and the arrows that move it. */
        function awardRow(ctx: PageContext, entry: Slot, busy: boolean, movable: boolean): HTMLElement {
            const row = tileOf(ctx, entry, busy, 'li');
            row.classList.add('je-qti-award');
            row.dataset.award = entry.Label;
            const attrs = `max="${SIZE.max}" step="1" aria-label="${ctx.esc(A.fmt('{name} image size (%)', { name: entry.Name }))}"${entry.Version ? '' : ' disabled'}`;
            const move = (step: number, words: string, icon: string): string => `<button type="button" class="je-ta-icon-btn" data-move="${step}" aria-label="${ctx.esc(A.fmt(words, { name: entry.Name }))}"><span class="material-icons" aria-hidden="true">${icon}</span></button>`;
            row.insertAdjacentHTML('afterbegin', '<span class="je-ta-rank" aria-hidden="true"></span>');
            row.insertAdjacentHTML('beforeend', `<div class="je-qti-award-size"><span aria-hidden="true">${ctx.tx('Size')}</span><input type="range" min="0" ${attrs} data-size="range"><span class="je-qti-percent"><input type="number" inputmode="numeric" min="0" ${attrs} data-size="number"><span aria-hidden="true">%</span></span><span class="je-ta-hint" data-size-says></span></div>`
                + (movable ? `<span class="je-qti-moves">${move(-1, 'Move {name} up', 'arrow_upward')}${move(1, 'Move {name} down', 'arrow_downward')}</span>` : ''));
            return row;
        }

        /** Put a size into an award's slider and number (not the one in use), and say what it comes to. */
        function showSize(row: Element, size: number, used?: Element | null): void {
            for (const input of allAs(row, 'input[data-size]', HTMLInputElement)) if (input !== used) input.value = String(size);
            const says = find(row, '[data-size-says]');
            if (says) says.textContent = !row.hasAttribute('data-has-image') ? A.fmt('Upload an image to set its size') : size ? A.fmt('{size}% of the poster\'s width', { size }) : A.fmt('As tall as the tags');
        }

        /** The awards as the configuration has them: each image's size, and how several share a poster. */
        function syncAwards(ctx: PageContext): void {
            const section = find(ctx.root, '[data-section="tag-images"]');
            if (!section) return;
            const sizes = awardImageSizes(ctx.config.AwardsTagImageSizes);
            for (const row of all(section, '[data-award]')) showSize(row, sizes[row.dataset.award ?? ''] ?? 0, row.contains(ctx.root.ownerDocument.activeElement) ? ctx.root.ownerDocument.activeElement : null);
            const chosen = ARRANGEMENTS.find((a) => a.id === ctx.config.AwardsTagImageArrangement) ?? ARRANGEMENTS[0];
            allAs(section, 'input[name="jeTaAwardArrangement"]', HTMLInputElement).forEach((r) => { r.checked = r.value === chosen.id; });
            const says = find(section, '#awardsTagImageArrangementDesc');
            const large = stateOf(ctx).labels?.some((l) => l.group === 'awards' && l.Version && sizes[l.Label]);
            if (says) says.textContent = A.fmt(chosen.says) + (large ? '' : ` ${A.fmt('Takes effect once an award above has an image and a size.')}`);
        }

        /** Store one award's size; the awards at the tags' size are left out. */
        function setSize(ctx: PageContext, award: string, size: number): void {
            const sizes: Record<string, number> = { ...awardImageSizes(ctx.config.AwardsTagImageSizes), [award]: size };
            const chosen = DEFAULT_ORDER.filter((id) => sizes[id]);
            ctx.set('AwardsTagImageSizes', chosen.length ? JSON.stringify(Object.fromEntries(chosen.map((id) => [id, sizes[id]]))) : null);
        }

        /** The awards: one list with every image, size and place in the order, then how several share a poster. A search shows only the awards it found. */
        function awardsPanel(ctx: PageContext, entries: readonly Slot[], searching: boolean): HTMLElement[] {
            const doc = ctx.root.ownerDocument;
            const order: readonly string[] = awardOrder(ctx.config.AwardsTagsOrder);
            const busy = stateOf(ctx).busy;
            const panel = doc.createElement('div');
            panel.className = 'je-qti-awards';
            panel.innerHTML = `<p class="je-ta-hint">${ctx.tx('The first award is nearest to the corner. When a poster has no room for every award, the last ones are left out. The order counts for awards without an image too.')}</p>
                <div id="awardsTagImageSizes" data-je-setting-id="awardsTagImageSizes"><ol class="je-qti-award-list" id="awardsTagsOrder" data-je-setting-id="awardsTagsOrder" aria-label="${ctx.tx('Which award comes first')}"></ol></div>
                <p class="je-ta-hint">${ctx.tx('0% keeps an image as tall as the tags. From {min}% to {max}% it sits right in the corner your awards are in, and the tags there move out of its way. Lists, and the layouts other than Corners, keep it as tall as the tags.', SIZE)}</p>
                <h4 class="je-ta-sub" id="awardsTagImageArrangementLabel">${ctx.tx('When a title has several awards')}</h4>
                <div class="je-ta-tiles je-ta-tiles--three" role="radiogroup" id="awardsTagImageArrangement" data-je-setting-id="awardsTagImageArrangement" aria-labelledby="awardsTagImageArrangementLabel" aria-describedby="awardsTagImageArrangementDesc">${ARRANGEMENTS.map(({ id, name }) => `
                    <label class="je-ta-tile"><input type="radio" name="jeTaAwardArrangement" value="${id}"><span class="je-ta-award-art" data-arrangement="${id}" aria-hidden="true"><i></i><i></i></span><span class="je-ta-tile-name">${ctx.tx(name)}</span></label>`).join('')}</div>
                <p class="je-ta-hint" id="awardsTagImageArrangementDesc" aria-live="polite"></p>`;
            const list = find(panel, '#awardsTagsOrder');
            if (!list) return [];
            list.append(...[...entries].sort((a, b) => order.indexOf(a.Label) - order.indexOf(b.Label)).map((entry) => awardRow(ctx, entry, busy.has(entry.id), !searching)));
            if (searching) { list.classList.add('je-qti-award-list--found'); return [list]; }
            numberRows(list);
            return [panel];
        }

        /** The award controls' edits, for every list drawn into the card. */
        function bindAwards(ctx: PageContext, body: HTMLElement): void {
            const edit = (e: Event): void => {
                const input = e.target;
                const row = input instanceof HTMLInputElement && input.dataset.size ? input.closest<HTMLElement>('[data-award]') : null;
                if (!(input instanceof HTMLInputElement) || !row) return;
                const size = sizeOf(input.valueAsNumber);
                // A drag or typing waits for the field to be left; the slider and the number move together meanwhile.
                const done = e.type === 'change';
                showSize(row, size, done ? null : input);
                if (done) setSize(ctx, row.dataset.award ?? '', size);
            };
            body.addEventListener('input', edit);
            body.addEventListener('change', edit);
            body.addEventListener('change', (e) => {
                if (e.target instanceof HTMLInputElement && e.target.name === 'jeTaAwardArrangement') ctx.set('AwardsTagImageArrangement', e.target.value);
            });
            body.addEventListener('click', (e) => {
                const button = closest(e, '[data-move]');
                const row = button?.closest('[data-award]');
                const list = row?.parentElement;
                if (!button || !row || !list || isDisabled(button)) return;
                if (button.dataset.move === '-1') row.previousElementSibling?.before(row);
                else row.nextElementSibling?.after(row);
                numberRows(list);
                ctx.set('AwardsTagsOrder', all(list, '[data-award]').map((li) => li.dataset.award || ''));
                focus(isDisabled(button) ? row.querySelector('[data-move]:not([disabled])') : button);
            });
        }

        /** The labels of each category, in the order their chips stack (editions alphabetically). */
        function groupsOf(labels: readonly Slot[]): Array<{ key: string; name: string; labels: Slot[] }> {
            return GROUPS.map(([key, name]) => ({
                key,
                name,
                labels: labels
                    .filter((l) => groupOf(l) === key)
                    .sort((a, b) => (a.Rank ?? Infinity) - (b.Rank ?? Infinity) || a.Name.localeCompare(b.Name)),
            })).filter((g) => g.labels.length);
        }

        /**
         * Draw the groups and their slots: every tag matching the filter, else the common tags and those with an
         * image, or every tag once the administrator asked for them.
         */
        function draw(ctx: PageContext): void {
            const section = ctx.root.querySelector('[data-section="tag-images"]');
            const body = find(section, '[data-qti-grid]');
            if (!section || !body) return;
            const doc = ctx.root.ownerDocument;
            const state = stateOf(ctx);
            const status = section.querySelector<HTMLElement>('[data-qti-status]');
            const more = section.querySelector<HTMLButtonElement>('[data-qti-all]');
            if (!state.labels) {
                body.replaceChildren();
                body.dataset.jeAnchor = AWARDS_ANCHOR;
                if (more) more.hidden = true;
                if (status) status.textContent = A.fmt(state.failed ? 'The tags could not be loaded. Reload the page to try again.' : 'Loading…');
                return;
            }
            const labels = state.labels;
            const filter = state.filter.trim().toLowerCase();
            const total = labels.length;
            const used = labels.filter((l) => l.Version).length;
            const fewer = !filter && !state.showAll;
            const shown = labels.filter((l) => (filter ? l.Name.toLowerCase().includes(filter) : !fewer || !!l.Version || isCommon(l)));
            if (status) {
                status.textContent = !shown.length
                    ? A.fmt('No tag matches "{text}".', { text: state.filter.trim() })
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
            if (within && pressed instanceof HTMLElement) {
                const { move, size } = pressed.dataset;
                const control = move ? `[data-move="${move}"]` : size ? `[data-size="${size}"]` : pressed instanceof HTMLInputElement && pressed.type === 'radio' ? `[value="${pressed.value}"]` : '';
                state.focus = { group: within, slug: slot?.dataset.slug ?? '', remove: !control && !!slot && pressed !== slot.querySelector('button'), control };
            }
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
                if (group.key === 'awards') {
                    details.dataset.jeAnchor = AWARDS_ANCHOR;
                    details.append(summary, ...awardsPanel(ctx, group.labels, !!filter));
                    return details;
                }
                const grid = doc.createElement('div');
                grid.className = 'je-qti-slots';
                grid.append(...group.labels.map((entry) => tileOf(ctx, entry, state.busy.has(entry.id))));
                details.append(summary, grid);
                return details;
            }));
            if (shown.some((l) => l.group === 'awards')) delete body.dataset.jeAnchor;
            else body.dataset.jeAnchor = AWARDS_ANCHOR;
            syncAwards(ctx);
            if (state.goTo) {
                state.goTo = false;
                state.focus = null;
                const awards = find(body, '[data-qti-group="awards"]');
                awards?.scrollIntoView?.({ block: 'start' });
                find(awards, 'summary')?.focus({ preventScroll: true });
                return;
            }
            if (!state.focus) return;
            const { group, slug, remove: dropped, control } = state.focus;
            const held = control ? body.querySelector<HTMLInputElement | HTMLButtonElement>(`${slug ? `.je-qti-slot[data-slug="${slug}"] ` : `[data-qti-group="${group}"] `}${control}:not([disabled])`) : null;
            if (held) { held.focus({ preventScroll: true }); state.focus = null; return; }
            const buttons = body.querySelectorAll<HTMLButtonElement>(`.je-qti-slot[data-slug="${slug}"] .je-qti-actions button`);
            const button = (dropped && buttons[1]) || buttons[0];
            if (button?.disabled) return;
            // A rare tag leaves the short list with its image, and an unknown group with its last tag.
            const place = button ?? body.querySelector<HTMLElement>(`[data-qti-group="${group}"] summary`) ?? more;
            place?.focus({ preventScroll: true });
            state.focus = null;
        }

        A.registerSection({
            id: 'tag-images',
            tab: 'colours',
            order: 20,
            title: 'Tag images',
            hint: 'Show your own image instead of a quality or awards tag, for every user, on the web and in native posters. Tags without an image stay as they are.',
            fields: [
                { id: 'awardsTagsOrder', key: 'AwardsTagsOrder', type: 'custom', label: 'Which award comes first' },
                { id: 'awardsTagImageSizes', key: 'AwardsTagImageSizes', type: 'custom', label: 'Size of each award image' },
                { id: 'awardsTagImageArrangement', key: 'AwardsTagImageArrangement', type: 'custom', label: 'When a title has several awards' },
            ],
            render(ctx, body) {
                const state = stateOf(ctx);
                body.innerHTML = `<p class="je-ta-hint">${ctx.tx('PNG or WebP, up to 1 MB and 1024 × 512 pixels. Images are drawn as tall as the tag they replace and at most five times as wide. Hidden tags stay hidden. Award images can be larger: Awards below has their size and order.')}</p>
                    <div class="je-qti-toolbar">
                        <input type="search" class="je-qti-filter" data-qti-filter placeholder="${ctx.tx('Find a tag')}" aria-label="${ctx.tx('Find a tag')}">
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
                bindAwards(ctx, body);
                body.addEventListener('je-goto', (e) => {
                    e.preventDefault();
                    state.filter = '';
                    if (filter) filter.value = '';
                    state.opened.add('awards');
                    state.goTo = true;
                    draw(ctx);
                });
                ctx.root.addEventListener('je-tag-colours', () => { if (ctx.isCurrent()) repaint(ctx); }, { signal: ctx.signal });
                draw(ctx);
                Promise.all(TAG_GROUPS.map((group) => apiClient().ajax({ type: 'GET', url: apiClient().getUrl(SOURCES[group].api), dataType: 'json' }))).then((lists) => {
                    if (!ctx.isCurrent()) return;
                    const answers = lists.map((list) => (isObject(list) ? list : {}));
                    state.labels = answers.flatMap((answer, i) => {
                        const group = TAG_GROUPS[i];
                        return group && Array.isArray(answer.Labels) ? answer.Labels.map((label) => slotOf(group, label)).filter((s): s is Slot => s !== null) : [];
                    });
                    state.maxFileBytes = count(answers[0]?.MaxFileBytes);
                    state.failed = false;
                    draw(ctx);
                }).catch((err: unknown) => {
                    console.warn('🪼 Jellyfin Enhanced: could not load the tag images', err);
                    if (!ctx.isCurrent()) return;
                    state.failed = true;
                    draw(ctx);
                });
            },
            // Edited elsewhere (an import, an undo, another administrator).
            load: (ctx) => draw(ctx),
            refresh(ctx) { repaint(ctx); syncAwards(ctx); },
        });
    });
}
