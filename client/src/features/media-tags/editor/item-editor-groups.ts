import type { TagRuntimeBridge } from '../host';
import type { Layout } from '../layout/layout-rules';
import { own as tableEntry } from '../pipeline/dto';
import { GROUP_RULES, stepCap } from '../settings/tag-caps';
import { drawParsed, type Drawn } from '../../shared/patch-html';

/** The look being edited. */
export interface Draft {
    layout: Layout;
    density: string;
    /** layout → group → slot (each layout remembered while switching). */
    slots: Record<string, Record<string, string>>;
    /** Only the groups given their own "Show up to". */
    caps: Record<string, number>;
    tagScale: string | null;
    tagGap: string | null;
    edge: string | null;
}
export interface EditorWords {
    esc(value: unknown): string;
    /** The layout vocabulary's translation key for one option. */
    vocabularyKey(section: 'type' | 'layout' | 'gap' | 'edge' | 'slot', id: string): string;
}
interface GroupListOptions {
    readonly list: HTMLElement;
    readonly dialog: HTMLElement;
    readonly uid: string;
    readonly draft: Draft;
    /** The look everyone gets: its rows describe the draft, the administrator's own switches are not the point there. */
    readonly serverMode: boolean;
    readonly order: readonly string[];
    baseCap(group: string): number;
    singleChip(group: string): boolean;
    /** The draft was changed here. */
    changed(): void;
}

/** Corners anchors in reading order (the 3 × 3 grid). */
const ANCHORS = ['tl', 'tc', 'tr', 'ml', 'c', 'mr', 'bl', 'bc', 'br'];
const parse = (html: string): DocumentFragment => {
    const template = document.createElement('template');
    template.innerHTML = html;
    return template.content;
};
const groupOf = (element: Element): string => element.closest<HTMLElement>('[data-group]')?.dataset.group || '';
const canFocus = (el: HTMLElement | null | undefined): el is HTMLElement => !!el && !el.matches(':disabled') && !el.closest('[hidden]');

/**
 * The editor's list of groups: whether each is shown, where, and how many tags of it. One row at a time is open. A change
 * draws only the rows it changes, and in them only what is different.
 * @returns Draws the list for what the draft says now.
 */
export function editorGroups(JE: TagRuntimeBridge, { esc, vocabularyKey }: EditorWords, options: GroupListOptions): () => void {
    const { list, dialog, uid, draft, serverMode, baseCap, singleChip, changed } = options;
    /** The row whose position and limit are open. */
    let openGroup: string | null = null;
    /** "layout:group" → the position a group had before it was switched off. */
    const lastSlot: Record<string, string> = {};
    /** group → its row, as it was drawn last. */
    const rows = new Map<string, Drawn>();
    /** A translated text, escaped. */
    const say = (key: string, params?: Readonly<Record<string, unknown>>): string => esc(JE.t(key, params));

    /** Label of a slot in a layout ("Bottom row"), or "Hidden" for off. */
    const slotLabel = (slot: string): string => (slot === 'off' ? JE.t('panel_settings_ui_tag_slot_off') : JE.t(vocabularyKey('slot', `${draft.layout}_${slot}`)));
    /** The positions a group can take in the layout (no "off": the switch hides it). */
    const positionsFor = (group: string): string[] => (tableEntry<readonly string[]>(JE.core.tagLayout?.LAYOUT_SLOTS ?? {}, draft.layout) || [])
        .filter((slot) => slot !== 'off' && (slot !== 'dots' || group === 'quality'));
    /** Whether a group can draw for this user (its switch, and Awards also the administrator's). */
    const groupOn = (group: string): boolean => {
        if (group === 'awards' && JE.pluginConfig?.AwardsTagsEnabled === false) return false;
        const meta = tableEntry(GROUP_RULES, group);
        return !!meta && JE.currentSettings?.[meta.settingKey] === true;
    };
    /** Personal editor: groups the user's settings hide go in their own closed list. */
    const tucked = (group: string): boolean => !serverMode && !groupOn(group);
    const slots = (): Record<string, string> => (draft.slots[draft.layout] ??= {});

    const rowHtml = (group: string): string => {
        const meta = tableEntry(GROUP_RULES, group);
        if (!meta) return '';
        const key = esc(group), row = `${esc(uid)}-${key}`;
        const slot = slots()[group] || 'off';
        const on = slot !== 'off';
        const name = JE.t(meta.nameKey);
        const positions = positionsFor(group);
        const current = on ? slot : (lastSlot[`${draft.layout}:${group}`] || positions[0] || '');
        // An off group's controls are shown dimmed and are not operable (the keyboard skips them too).
        const off = on ? '' : 'disabled';
        const corners = draft.layout === 'corners';
        const choice = (value: string): string => `<label class="${corners ? 'je-tie-anchor' : 'je-tie-pill'}"><input type="radio" name="${row}" value="${esc(value)}" data-tie-key="${key}-${esc(value)}" ${value === current ? 'checked' : ''} ${off}>${esc(slotLabel(value))}</label>`;
        const where = `<div class="${corners ? 'je-tie-anchors' : 'je-tie-pills'}" role="radiogroup" aria-label="${say('tag_item_editor_position', { group: name })}">${(corners ? ANCHORS : positions).map(choice).join('')}</div>`;
        const fixed = singleChip(group);
        const cap = fixed ? 1 : (draft.caps[group] ?? baseCap(group));
        const capText = cap === 0 ? JE.t('panel_settings_ui_tag_editor_cap_all') : String(cap);
        const stepper = fixed ? `<p class="je-tie-hint" data-je-limit-na="${key}">${say('tag_limit_single')}</p>` : `<div class="je-tie-cap" role="group" aria-label="${say('tag_item_editor_cap_named', { group: name })}">
                    <span>${say('panel_settings_ui_tag_editor_show_up_to')}</span>
                    <button type="button" data-tie-step="-1" data-tie-key="${key}-down" aria-label="${say('tag_item_editor_cap_fewer', { group: name })}" ${!on || stepCap(cap, -1, meta) === null ? 'disabled' : ''}>−</button>
                    <output aria-live="polite">${esc(capText)}</output>
                    <button type="button" data-tie-step="1" data-tie-key="${key}-up" aria-label="${say('tag_item_editor_cap_more', { group: name })}" ${!on || stepCap(cap, 1, meta) === null ? 'disabled' : ''}>+</button></div>`;
        // Collapsed, a row says where the group goes and how many it shows.
        const open = openGroup === group;
        const summary = on ? (fixed ? slotLabel(slot)
            : JE.t(cap === 0 ? 'tag_item_editor_group_summary_all' : 'tag_item_editor_group_summary', { where: slotLabel(slot), cap: capText }))
            : JE.t('panel_settings_ui_tag_slot_off');
        return `<li class="je-tie-group" data-group="${key}" data-on="${on ? 1 : 0}" data-open="${open ? 1 : 0}">
                    <div class="je-tie-gname"><label class="je-tie-switch"><input type="checkbox" data-tie-on data-tie-key="${key}-on" ${on ? 'checked' : ''} aria-label="${say('tag_item_editor_include_group', { group: name })}"${tucked(group) ? ` aria-describedby="${esc(uid)}HiddenHint"` : ''}>${esc(name)}</label></div>
                    <span class="je-tie-gsum">${esc(summary)}</span>
                    <button type="button" class="je-tie-gopen" data-tie-open data-tie-key="${key}-open" aria-expanded="${open}" aria-controls="${row}-detail" aria-label="${say('tag_item_editor_group_edit', { group: name })}" ${on ? '' : 'disabled'}>${say('tag_shapes_edit')}<span class="material-icons" aria-hidden="true">expand_more</span></button>
                    <div class="je-tie-detail" id="${row}-detail" ${open && on ? '' : 'hidden'}><div class="je-tie-where">${where}</div>${stepper}</div></li>`;
    };

    /** A row as it is now, in place of the one it was. */
    const drawRow = (group: string): Drawn => {
        const html = rowHtml(group), was = rows.get(group);
        if (was?.html === html) return was;
        const row = drawParsed(html, parse(html), was);
        rows.set(group, row);
        // A control somebody has used no longer follows its attribute.
        if (was) for (const input of row.live.querySelectorAll('input')) if (input.checked !== input.defaultChecked) input.checked = input.defaultChecked;
        return row;
    };
    /** The whole list, once: the groups that draw for this user first, the ones switched off in their settings after. */
    const build = (): void => {
        const known = options.order.filter((group) => tableEntry(GROUP_RULES, group));
        const shown = known.filter((group) => !tucked(group)), hidden = known.filter(tucked);
        // "Where to show" is a group-wide choice (item types, home rows): the editor says where it is set.
        const scopeNote = JE.core.tagSettingsMatrix?.offers('itemEditor', 'quality', 'scopes');
        list.innerHTML = '<ul class="je-tie-groups"></ul>'
            + (typeof scopeNote === 'string' ? `<p class="je-tie-hint" data-je-scope-na="itemEditor">${say(scopeNote)}</p>` : '')
            + (hidden.length ? `<details class="je-tie-hidden" data-tie-hidden><summary class="je-tie-hidden-toggle"><span class="material-icons" aria-hidden="true">expand_more</span>${say('tag_item_editor_hidden_groups', { n: hidden.length })}</summary>`
                + `<p class="je-tie-hint" id="${esc(uid)}HiddenHint">${say('tag_item_editor_hidden_groups_hint')}</p><ul class="je-tie-groups"></ul></details>` : '');
        const [first, second] = list.querySelectorAll('.je-tie-groups');
        first?.append(...[...shown.filter(groupOn), ...shown.filter((group) => !groupOn(group))].map((group) => drawRow(group).live));
        second?.append(...hidden.map((group) => drawRow(group).live));
    };

    const draw = (): void => {
        if (!rows.size) { build(); return; }
        const focused = document.activeElement;
        const held = focused instanceof HTMLElement && list.contains(focused) ? focused : null;
        for (const group of rows.keys()) drawRow(group);
        if (!held || (held.isConnected && canFocus(held))) return;
        // A button at the end of its range is disabled: the row's other step button, else its Edit button, else its switch.
        const row = rows.get(groupOf(held))?.live;
        const next = ['[data-tie-step]', '[data-tie-open]', '[data-tie-on]']
            .map((selector) => Array.from(row?.querySelectorAll<HTMLElement>(selector) || []).find(canFocus)).find(Boolean);
        (next ?? dialog).focus({ preventScroll: true });
    };

    list.addEventListener('change', (e) => {
        const input = e.target, group = input instanceof HTMLInputElement ? groupOf(input) : '';
        if (!(input instanceof HTMLInputElement) || !group) return;
        const now = slots(), key = `${draft.layout}:${group}`, held = now[group];
        if (input.type === 'radio') now[group] = input.value;
        else if (input.checked) now[group] = lastSlot[key] || positionsFor(group)[0] || 'off';
        else { if (held && held !== 'off') lastSlot[key] = held; now[group] = 'off'; }
        draw();
        changed();
    });
    list.addEventListener('click', (e) => {
        const button = e.target instanceof Element ? e.target.closest<HTMLButtonElement>('[data-tie-open], [data-tie-step]') : null;
        if (!button || button.disabled) return;
        const group = groupOf(button);
        if (button.matches('[data-tie-open]')) {
            openGroup = openGroup === group ? null : group;
            draw();
            return;
        }
        const meta = tableEntry(GROUP_RULES, group);
        if (!meta || singleChip(group)) return;
        const next = stepCap(draft.caps[group] ?? baseCap(group), Number(button.dataset.tieStep), meta);
        if (next === null) return;
        draft.caps[group] = next;
        draw();
        changed();
    });
    return draw;
}
