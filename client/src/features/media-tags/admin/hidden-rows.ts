/**
 * @file Hidden tags on the Groups tab: each group row points to its tags in the colour editor's tag
 * list (Colours and text tab), where single tags are hidden for everyone, and says how many are hidden.
 */
import { find } from './dom';
import type { TextKit } from './fields';
import { fmt } from './format';
import type { AdminTagsBridge } from './host';
import type { SaveStore, StoreEvent } from './save-store';
import type { PageContext, SectionDef } from './types';
import type { Config } from './values';

/** The row's link to the group's tag list on the Colours tab (every group with tags there). */
export function hiddenLinkHtml(groups: readonly string[] | undefined, groupId: string, name: string, { esc }: TextKit): string {
    if (!groups?.includes(groupId)) return '';
    return `<a class="je-ta-link je-ta-crosslink" href="#" data-je-goto="colours" data-je-colours-group="${esc(groupId)}"><span class="je-ta-link-text">${esc(fmt('Hidden {group} tags (Colours and text)', { group: name }))}</span><span class="material-icons" aria-hidden="true">arrow_forward</span></a>`;
}

/**
 * Write a group row's summary, which says when its group hides tags for everyone, and name its link by
 * whether any are hidden.
 * @param summary - The group's own summary.
 * @param ageRatings - The ratings on the hidden age rating boards (the public configuration's TagHiddenAgeRatings).
 */
export function syncHiddenRow(row: HTMLElement, summary: string, config: Config, groupId: string, title: string, ageRatings: unknown): void {
    const lists: unknown = config.TagHiddenValues;
    const list: unknown = lists && typeof lists === 'object' ? Reflect.get(lists, groupId.charAt(0).toUpperCase() + groupId.slice(1)) ?? Reflect.get(lists, groupId) : null;
    const count = Array.isArray(list) ? list.length : 0;
    // Age tiles stand for every rating sharing their colour: count the ratings, as the editor says.
    const ages = groupId === 'ageRating' && Array.isArray(ageRatings) ? ageRatings.length : 0;
    const hidden = !count ? '' : ages ? fmt(' · {n} ratings hidden', { n: ages }) : fmt(' · {n} {n|tag|tags} hidden', { n: count });
    const sum = row.querySelector('.je-ta-grow-sum');
    const text = summary + hidden;
    if (sum && sum.textContent !== text) sum.textContent = text;
    const link = find(row, '[data-je-colours-group] .je-ta-link-text');
    const linkText = fmt(count ? 'Hidden {group} tags (Colours and text)' : 'Hide individual {group} tags (Colours and text)', { group: title });
    if (link && link.textContent !== linkText) link.textContent = linkText;
}

/**
 * Redraw the Age rating row once the public settings arrive with TagHiddenAgeRatings (computed by the
 * server from the hidden boards, so a configuration read after an import or Undo does not carry it).
 */
export function watchAgeHiddenRow(JE: () => AdminTagsBridge, ctx: PageContext, groupSections: readonly SectionDef[], saves: Pick<SaveStore, 'protectedFields' | 'store'>): void {
    const section = groupSections.find((s) => s.group?.id === 'ageRating');
    if (!section?.group) return;
    let unwatch: (() => void) | undefined;
    const stop = (): void => { unwatch?.(); saves.store.views.delete(onStore); };
    const redraw = (): void => {
        if (!ctx.isCurrent() || saves.protectedFields().has('TagHiddenValues')) return;
        const row = find(ctx.root, '.je-ta-grow[data-group="ageRating"]');
        if (row) syncHiddenRow(row, section.group?.summary ? section.group.summary(ctx) : '', ctx.config, 'ageRating', fmt(section.title), JE().pluginConfig?.TagHiddenAgeRatings);
    };
    const onStore = (event: StoreEvent): void => {
        if (!ctx.root.isConnected) { stop(); return; }
        if (event.type === 'saved' && event.values && 'TagHiddenValues' in event.values) redraw();
    };
    unwatch = JE().live?.feature({
        name: 'admin-tags-age-hidden',
        config: ['TagHidden*'],
        apply(change) {
            if (!ctx.root.isConnected) { stop(); return; }
            if (!change.user && change.config.has('TagHiddenAgeRatings')) redraw();
        },
    });
    saves.store.views.add(onStore);
    ctx.signal.addEventListener('abort', stop, { once: true });
}
