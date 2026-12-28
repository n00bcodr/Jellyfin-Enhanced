/**
 * @file Per-kind opacity and size controls (layout/kind-looks.ts): "All tags" on top, and under it only the tags that
 * look different from it, each with an opacity, a size and a way back to "All tags"; a menu adds another one. Every
 * kind's values are stored as before (one entry per kind): "All tags" is what the kinds not listed have in common. The
 * settings panel's Media Tags hub draws it on its Layout tab for the user's own values (bindKindLooksHub); the
 * administrator's Media Tags tab draws the same list for the defaults (admin/sections/layout.ts). The kinds come from the
 * layout's list, so a new one is in the menu by itself.
 */
import type { KindLook, KindLookField, TagKind } from '../layout/kind-looks';
import type { PanelBridge } from './host';

/** The layout members the table reads (core/tag-layout.js). */
export interface KindLooksLayout {
    TAG_KINDS: readonly TagKind[];
    KIND_LOOK_LIMITS: Readonly<Record<KindLookField, Readonly<{ min: number; max: number; step: number; fallback: number }>>>;
    readKindLooks(raw: unknown): Record<string, KindLook>;
}

/** The list's words, already in the reader's language; `name` names a kind. */
export interface KindLooksText {
    caption: string; opacity: string; size: string; all: string; add: string; resetAll: string;
    name(kind: TagKind): string;
    field(name: string, field: KindLookField): string;
    reset(name: string): string;
}

type Look = Readonly<Record<KindLookField, number>>;

/** Where the list's values come from and go to. */
export interface KindLooksSource {
    /** Reads the settings once: a kind's values as drawn now (its own over the defaults). */
    shown(): (kind: string) => Look;
    /** What a kind has without a value of its own. */
    inherited(kind: string): Look;
    /** Applies a change to the own values; `final` says whether to store it (a drag or typing is not over yet). */
    update(change: (own: Record<string, KindLook>) => Record<string, KindLook>, final: boolean): void;
}

const FIELDS: readonly KindLookField[] = ['opacity', 'scale'];
const FIELD_ATTR = 'data-je-kind-field';
const isField = (value: string | null | undefined): value is KindLookField => value === 'opacity' || value === 'scale';
const same = (a: Look, b: Look): boolean => FIELDS.every((field) => a[field] === b[field]);

/** Layout of the list (shared by the hub and the admin page; colours come from the page around it). */
export const KIND_LOOKS_CSS = `
    .je-kind-looks { container: je-kind-looks / inline-size; font-size: 0.9em; }
    .je-kind-looks-caption { margin: 0 0 6px; opacity: 0.8; }
    .je-kind-looks-row { display: grid; grid-template-columns: minmax(0, 1fr) 32px; gap: 6px 16px; align-items: center; padding: 8px 0; border-top: 1px solid rgba(128, 128, 128, 0.25); }
    .je-kind-looks-row[data-je-kind=""] { border-top: 0; font-weight: 600; }
    .je-kind-looks-value { grid-column: 1 / -1; display: grid; grid-template-columns: 4em minmax(0, 1fr) auto; gap: 8px; align-items: center; font-weight: normal; }
    .je-kind-looks-value input[type="range"] { width: 100%; min-width: 0; margin: 0; accent-color: var(--je-ta-accent, var(--je-mth-accent, var(--primary-accent-color, #00a4dc))); }
    .je-kind-looks-percent { display: flex; align-items: center; gap: 3px; }
    .je-kind-looks .je-kind-looks-percent input[type="number"] { width: 4.2em; min-height: 32px; padding: 2px 4px; box-sizing: border-box; font: inherit; color: inherit; background: rgba(128, 128, 128, 0.15); border: 1px solid rgba(128, 128, 128, 0.5); border-radius: 4px; }
    .je-kind-looks-reset { grid-row: 1; grid-column: 2; width: 32px; height: 32px; padding: 0; background: none; border: 0; color: inherit; cursor: pointer; opacity: 0.7; line-height: 1; }
    .je-kind-looks-reset:hover, .je-kind-looks-reset:focus-visible { opacity: 1; }
    .je-kind-looks-reset .material-icons { font-size: 18px; }
    .je-kind-looks-actions { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; padding-top: 8px; border-top: 1px solid rgba(128, 128, 128, 0.25); }
    .je-kind-looks-actions :is(button, select) { font: inherit; color: inherit; cursor: pointer; padding: 4px 10px; border-radius: 6px; border: 1px solid rgba(128, 128, 128, 0.5); background: rgba(128, 128, 128, 0.12); }
    .je-kind-looks .je-kind-looks-actions select { flex: 0 1 220px; width: 220px; min-width: 0; }
    .je-kind-looks-actions option { background: Canvas; color: CanvasText; }
    @container je-kind-looks (min-width: 640px) {
        .je-kind-looks-row { grid-template-columns: minmax(0, 0.7fr) minmax(0, 1fr) minmax(0, 1fr) 32px; padding: 4px 0; }
        .je-kind-looks-value { grid-column: auto; }
        .je-kind-looks-reset { grid-row: auto; grid-column: 4; }
    }
`;

/** A slider and a number for one value: a whole percent in its range. */
function valueHtml(L: KindLooksLayout, text: KindLooksText, field: KindLookField, value: number, name: string, esc: (s: string) => string): string {
    const { min, max, step } = L.KIND_LOOK_LIMITS[field];
    const attrs = `min="${Number(min)}" max="${Number(max)}" step="${Number(step)}" value="${Math.round(value)}" ${FIELD_ATTR}="${field}" aria-label="${esc(text.field(name, field))}"`;
    return `<span class="je-kind-looks-value"><span aria-hidden="true">${esc(field === 'opacity' ? text.opacity : text.size)}</span><input type="range" ${attrs}><span class="je-kind-looks-percent"><input type="number" inputmode="numeric" ${attrs}><span aria-hidden="true">%</span></span></span>`;
}

/** The value most kinds have; 100 when several are as common. */
function commonest(values: readonly number[], fallback: number): number {
    const count = (value: number) => values.filter((v) => v === value).length;
    return values.reduce((best, value) => (count(value) > count(best) ? value : best), fallback);
}

/**
 * Draw the list into an element and keep it.
 * @returns `sync` shows values changed elsewhere (presets, imports, undo); `dispose` removes the list and its listeners.
 */
export function mountKindLooks(mount: HTMLElement, L: KindLooksLayout, text: KindLooksText, esc: (s: string) => string, source: KindLooksSource): { sync(): void; dispose(): void } {
    const ids = L.TAG_KINDS.map((kind) => kind.id);
    const names = new Map(L.TAG_KINDS.map((kind) => [kind.id, text.name(kind)]));
    /** The kinds with a row of their own. One stays when its values come to equal "All tags", so no row goes while it is used. */
    let listed = new Set<string>();
    let all: Look = { opacity: L.KIND_LOOK_LIMITS.opacity.fallback, scale: L.KIND_LOOK_LIMITS.scale.fallback };
    let drawn = '';
    let busy = false;
    const valuesNow = () => JSON.stringify(ids.map(source.shown()).map((look) => FIELDS.map((field) => look[field])));

    /** Read "All tags" and the kinds that differ from it. */
    function read(): void {
        const shown = source.shown();
        const looks = ids.map((id) => shown(id));
        all = {
            opacity: commonest(looks.map((look) => look.opacity), L.KIND_LOOK_LIMITS.opacity.fallback),
            scale: commonest(looks.map((look) => look.scale), L.KIND_LOOK_LIMITS.scale.fallback),
        };
        listed = new Set(ids.filter((id) => !same(shown(id), all)));
    }

    function rowHtml(id: string, look: Look): string {
        const name = names.get(id) ?? text.all;
        const reset = id ? `<button type="button" class="je-kind-looks-reset" data-je-kind-act="reset" aria-label="${esc(text.reset(name))}" title="${esc(text.reset(name))}"><span class="material-icons" aria-hidden="true">close</span></button>` : '';
        return `<div class="je-kind-looks-row" role="group" aria-label="${esc(name)}" data-je-kind="${esc(id)}"><span>${esc(name)}</span>${FIELDS.map((field) => valueHtml(L, text, field, look[field], name, esc)).join('')}${reset}</div>`;
    }

    function draw(): void {
        const others = ids.filter((id) => !listed.has(id));
        const shown = source.shown();
        mount.innerHTML = `<div class="je-kind-looks" data-je-kind-looks><p class="je-kind-looks-caption">${esc(text.caption)}</p>
            ${rowHtml('', all)}${ids.filter((id) => listed.has(id)).map((id) => rowHtml(id, shown(id))).join('')}
            <div class="je-kind-looks-actions"><select id="jeKindLooksAdd" aria-label="${esc(text.add)}"${others.length ? '' : ' disabled'}><option value="">${esc(text.add)}</option>${others.map((id) => `<option value="${esc(id)}">${esc(names.get(id) ?? id)}</option>`).join('')}</select>
            <button type="button" data-je-kind-act="reset-all">${esc(text.resetAll)}</button></div></div>`;
        drawn = valuesNow();
    }

    /** Put the values into the fields there are (the one in use keeps its own). */
    function fill(): void {
        const shown = source.shown();
        mount.querySelectorAll<HTMLInputElement>(`input[${FIELD_ATTR}]`).forEach((input) => {
            const field = input.getAttribute(FIELD_ATTR);
            const id = input.closest('[data-je-kind]')?.getAttribute('data-je-kind');
            if (isField(field) && input !== document.activeElement) input.value = String((id ? shown(id) : all)[field]);
        });
    }

    /** The page tells of every change, of this list's own too: those are drawn here already. */
    function update(change: (own: Record<string, KindLook>) => Record<string, KindLook>, final: boolean): void {
        busy = true;
        try { source.update(change, final); } finally { busy = false; }
        drawn = valuesNow();
    }

    const edit = (e: Event) => {
        const input = e.target;
        if (!(input instanceof HTMLInputElement)) return;
        const field = input.getAttribute(FIELD_ATTR);
        const id = input.closest('[data-je-kind]')?.getAttribute('data-je-kind');
        if (!isField(field) || id === null || id === undefined || !Number.isFinite(input.valueAsNumber)) return;
        const { min, max } = L.KIND_LOOK_LIMITS[field];
        const value = Math.min(max, Math.max(min, Math.round(input.valueAsNumber)));
        const final = e.type === 'change';
        if (final && String(value) !== input.value) input.value = String(value);
        // The slider and the number of one value move together, also before it is stored.
        input.closest('.je-kind-looks-value')?.querySelectorAll<HTMLInputElement>(`input[${FIELD_ATTR}]`).forEach((other) => { if (other !== input) other.value = String(value); });
        const changed = id ? [id] : ids.filter((kind) => !listed.has(kind));
        if (!id) all = { ...all, [field]: value };
        update((own) => ({ ...own, ...Object.fromEntries(changed.map((kind) => [kind, { ...own[kind], [field]: value }])) }), final);
        if (final) fill();
    };
    const add = (e: Event) => {
        const select = e.target;
        if (!(select instanceof HTMLSelectElement) || !names.has(select.value)) return;
        const id = select.value;
        listed.add(id);
        draw();
        mount.querySelector<HTMLElement>(`[data-je-kind="${id}"] input`)?.focus();
    };
    const click = (e: Event) => {
        const button = e.target instanceof Element ? e.target.closest('button[data-je-kind-act]') : null;
        if (!button) return;
        if (button.getAttribute('data-je-kind-act') === 'reset-all') {
            update(() => ({}), true);
            read();
            draw();
            mount.querySelector<HTMLElement>('[data-je-kind-act="reset-all"]')?.focus();
            return;
        }
        const id = button.closest('[data-je-kind]')?.getAttribute('data-je-kind');
        if (!id) return;
        // Back to "All tags": without a value of its own where that comes to the same.
        update((own) => {
            const rest = Object.fromEntries(Object.entries(own).filter(([kind]) => kind !== id));
            return same(source.inherited(id), all) ? rest : { ...rest, [id]: { ...all } };
        }, true);
        listed.delete(id);
        draw();
        mount.querySelector<HTMLElement>('#jeKindLooksAdd')?.focus();
    };
    mount.addEventListener('input', edit);
    mount.addEventListener('change', edit);
    mount.addEventListener('change', add);
    mount.addEventListener('click', click);
    read();
    draw();
    return {
        sync() {
            if (busy || valuesNow() === drawn) return;
            read();
            draw();
        },
        dispose() {
            mount.removeEventListener('input', edit);
            mount.removeEventListener('change', edit);
            mount.removeEventListener('change', add);
            mount.removeEventListener('click', click);
            mount.replaceChildren();
        },
    };
}

// ── The settings panel's Media Tags hub ───────────────────────────────

type HubDeps = Pick<PanelBridge, 'core' | 'currentSettings' | 'escapeHtml' | 't' | 'saveUserSettings' | 'reinitializeTagLayout'>;

/** The hub's layout controller, with the kind members (core/tag-layout.js). */
function hubLayout(JE: HubDeps) {
    const L = JE.core?.tagLayout;
    if (!L) throw new TypeError('core/tag-layout.js must load before the Media Tags hub');
    return L;
}

/** The user's words for the list: group names and the quality category names the group editor shows. */
function hubText(JE: HubDeps): KindLooksText {
    const L = hubLayout(JE);
    const say = (key: string, params?: Record<string, string>) => JE.t(key, params);
    const readable = (id: string) => id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
    return {
        caption: say('tag_kind_looks_desc'), opacity: say('tag_kind_looks_opacity'), size: say('tag_kind_looks_size'),
        all: say('tag_kind_looks_all'), add: say('tag_kind_looks_add'), resetAll: say('tag_kind_looks_reset_all'),
        name(kind) {
            // showAudioInfoTag → panel_settings_ui_quality_tags_audio_info; a group → its vocabulary name.
            const key = kind.setting
                ? `panel_settings_ui_quality_tags_${kind.setting.replace(/^show|Tag$/g, '').replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()}`
                : L.VOCABULARY_KEYS.group[kind.group === 'ageRating' ? 'age_rating' : kind.group];
            const name = key ? say(key) : '';
            return name && name !== key ? name : readable(kind.id);
        },
        field: (name, field) => say(field === 'opacity' ? 'tag_kind_looks_opacity_for' : 'tag_kind_looks_size_for', { kind: name }),
        reset: (name) => say('tag_kind_looks_reset', { kind: name }),
    };
}

/**
 * The Layout tab's card and its edits: the user's own values (a document saved before layouts becomes a layout document
 * first, like the size control), every card and the preview redrawn as they change, stored when a field is left or a
 * button used.
 * @returns The listeners' removal.
 */
export function bindKindLooksHub(hub: HTMLElement, JE: HubDeps): () => void {
    const L = hubLayout(JE);
    // The Layout tab holds the card's place (data-je-kind-looks-mount); the card is drawn here.
    const place = hub.querySelector('[data-je-kind-looks-mount]');
    if (!place) return () => {};
    const esc = (s: string) => JE.escapeHtml(s);
    JE.core?.ui?.injectCss?.('je-kind-looks', KIND_LOOKS_CSS);
    place.innerHTML = `<section class="je-mth-card je-mth-kind-looks" aria-labelledby="jeMthKindLooksTitle">
        <h4 class="je-mth-card-title" id="jeMthKindLooksTitle">${esc(JE.t('tag_kind_looks_title'))}</h4><div></div></section>`;
    const mount = place.querySelector('div');
    if (!mount) return () => {};
    const usual = { opacity: L.KIND_LOOK_LIMITS.opacity.fallback, scale: L.KIND_LOOK_LIMITS.scale.fallback };
    const list = mountKindLooks(mount, L, hubText(JE), esc, {
        shown() {
            L.invalidateSettings();
            const looks = L.normalizeSettings().kindLooks;
            return (kind) => looks[kind] ?? usual;
        },
        // The administrator's.
        inherited: (kind) => L.normalizeSettings({ tagLayoutSettingsVersion: 1 }).kindLooks[kind] ?? usual,
        update(change, final) {
            L.promoteLegacySettings(JE.currentSettings);
            JE.currentSettings.tagKindLooks = L.kindLooksToWire(change(L.readKindLooks(JE.currentSettings.tagKindLooks)));
            JE.currentSettings.tagLayoutSettingsVersion = 1;
            L.invalidateSettings();
            void JE.reinitializeTagLayout?.();
            if (final) JE.saveUserSettings('settings.json', JE.currentSettings);
        },
    });
    // Presets, imports and resets elsewhere in the hub change the values: show them.
    document.addEventListener('je:tag-layout-changed', list.sync);
    return () => {
        document.removeEventListener('je:tag-layout-changed', list.sync);
        list.dispose();
    };
}
