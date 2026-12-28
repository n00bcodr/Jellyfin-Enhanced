import type { AdminConfig, JsonValue } from '../domain/config';
import { setHash } from './address';
import type { AdminEngine, DashboardSource, EngineDashboard } from './api';
import { alertBox, confirmBox } from './dialogs';
import { drawnSections, type DrawnSections } from './drawn';
import { MountLifecycle } from './lifecycle';
import { initMasonry } from './masonry';
import { wireMirrors, syncMirrors } from './mirrors';
import { mediaTagsSurface } from '../../../host/admin-config-host';
import { escapeHtml as esc } from '../../../core/ui/escape-html';
import { isPerUser, listFields, propOf, sectionHtml, type FieldLists, type RenderState } from './render';
import { MIRROR, conditionsOf, type FieldSpec, type SectionSpec, type UiValue } from './schema';
import { mountShell, openCard, sectionTitle, syncTree } from './shell';

type ChangedField = { props: string[]; labels: string[] };

/** Fixed markup: the icon links to the Usage Statistics card, where the administrator opts in or out. */
const ANALYTICS_BADGE = '<a class="material-icons jea-badge jea-analytics" href="#/configurationpage?name=Jellyfin%20Enhanced&tab=admin&card=usage-statistics" aria-label="Shared in Analytics if opted in" title="Shared in Analytics if opted in">insights</a>';

function analyticsBadge(): Element {
    const holder = document.createElement('span');
    holder.innerHTML = ANALYTICS_BADGE;
    return holder.firstElementChild ?? holder;
}

function controlOf(id: string): HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null {
    const element = document.getElementById(id);
    return element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement ? element : null;
}

function isChecked(control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): boolean {
    return control instanceof HTMLInputElement && control.checked;
}

function read(field: FieldSpec): UiValue | undefined {
    const control = controlOf(field.id);
    if (!control) return undefined;
    return field.type === 'toggle' ? isChecked(control) : control.value;
}

function conditionHolds(controlId: string, equals: string | undefined): boolean {
    const element = controlOf(controlId);
    if (!element) return true;
    if (equals !== undefined) return element.value === equals;
    return element.type === 'checkbox' ? isChecked(element) : !!element.value;
}

/**
 * Whether a showIf condition is met. A controller that is itself hidden by another showIf counts as off, so a field
 * depending on it hides with it (upstream da0ea773), and so does one that is held, for want of a key for example.
 */
function conditionMet(controlId: string, equals: string | undefined): boolean {
    const controller = controlOf(controlId);
    return conditionHolds(controlId, equals) && !controller?.disabled && !controller?.closest('.jea-dep-hidden');
}

/** A section whose main toggle is off hides its sub-settings (search mode and the main toggle itself keep them reachable). */
function syncCollapse(drawn: DrawnSections): void {
    drawn.sections.forEach(({ section, main }) => section.classList.toggle('jea-off', !!main && !main.checked));
}

/** Blank or not a number gives the default; anything else is held to the field's min and max. */
function clampNumber(raw: string | number | null | undefined, min: string | number | undefined, max: string | number | undefined, fallback: number): number {
    const n = raw === '' || raw === null || raw === undefined ? NaN : Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max !== undefined && max !== '' ? Number(max) : Infinity, Math.max(min !== undefined && min !== '' ? Number(min) : -Infinity, n));
}

function rangeText(input: HTMLInputElement): string {
    if (input.min !== '' && input.max !== '') return `Allowed: ${input.min} to ${input.max}`;
    return input.min !== '' ? `Minimum: ${input.min}` : `Maximum: ${input.max}`;
}

/**
 * Every number box on the page (schema or manual) flags a value outside its min/max while typing and is put back in
 * range when it is committed, so what it shows is what gets saved.
 */
function checkNumber(input: HTMLInputElement, commit: boolean): void {
    if (input.min === '' && input.max === '') return;
    const bad = input.validity.badInput;
    if (commit && input.value !== '') input.value = String(clampNumber(input.value, input.min, input.max, Number(input.value)));
    else if (commit && bad) input.value = '';
    const invalid = bad && !commit ? true : (input.value !== '' && clampNumber(input.value, input.min, input.max, NaN) !== Number(input.value));
    input.classList.toggle('jea-invalid', invalid);
    if (invalid) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    const anchor = input.closest('.jea-row') ?? input;
    const next = anchor.nextElementSibling;
    let hint = next instanceof HTMLElement && next.classList.contains('jea-num-hint') ? next : null;
    if (invalid && !hint) {
        hint = document.createElement('div');
        hint.className = 'jea-num-hint';
        hint.setAttribute('role', 'status');
        anchor.insertAdjacentElement('afterend', hint);
    }
    if (hint) { hint.textContent = rangeText(input); hint.hidden = !invalid; }
}

function syncPos(drawn: DrawnSections): void {
    drawn.positions.forEach(({ group, cells }) => {
        const select = controlOf(group.dataset.for ?? '');
        cells.forEach(cell => {
            const on = !!select && select.value === cell.dataset.pos;
            cell.classList.toggle('on', on);
            // (Only when it changes: a page observer would take a same-value write as a change and refresh again.)
            if (cell.getAttribute('aria-pressed') !== String(on)) cell.setAttribute('aria-pressed', String(on));
        });
    });
}

/** Whether a control announces one act of the administrator with both events, 'input' first. */
function saysChangeToo(target: EventTarget | null): boolean {
    return target instanceof HTMLSelectElement || (target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'radio'));
}

/** A text-like field's stored value: its own conversion, or the value as it stands. */
function convert(field: Extract<FieldSpec, { type: 'text' | 'password' | 'textarea' | 'select' | 'position' }>, value: string | number, config: AdminConfig): JsonValue {
    if (!field.toConfig) return value;
    return field.type === 'select' || field.type === 'position' ? field.toConfig(value, config) : field.toConfig(String(value), config);
}

/** Create the engine published as window.JEAdmin. */
export function createEngine(): AdminEngine {
    const sections: Record<string, SectionSpec> = {};
    const perUserProps = new Set<string>();
    const base: Record<string, UiValue | undefined> = {};
    const render: RenderState = { perUserProps, inits: [] };
    const changedByBanner = new WeakMap<Element, ChangedField>();
    let mounted: MountLifecycle | null = null;
    let fields: FieldLists | null = null;
    /** The fields of every section, listed once: only define() changes them. */
    const lists = (): FieldLists => fields ??= listFields(sections);
    let drawn: DrawnSections | null = null;
    /** What the last mount drew, found by the first refresh after it. */
    const onPage = (): DrawnSections => drawn ??= drawnSections();
    let loadSettle: number | undefined;
    /** Set while the page fills in its values: load()'s last step refreshes once for all of them. */
    let filling = false;

    /** Per-field showIf: hide the row and its description until the controlling toggle (or select value) matches. */
    function syncShowIf(): void {
        const { conditional, descriptions } = onPage();
        conditional.forEach(wrapper => {
            const ids = (wrapper.dataset.jeaShowif ?? '').split(' ');
            wrapper.classList.toggle('jea-dep-hidden', !ids.some(id => conditionMet(id, wrapper.dataset.jeaEquals)));
        });
        lists().all.forEach(field => {
            if (!field.showIf) return;
            const on = conditionsOf(field.showIf).some(({ id, equals }) => conditionMet(id, equals === undefined ? undefined : String(equals)));
            const control = document.getElementById(field.id);
            const row = control && control.closest('.jea-row');
            if (row) row.classList.toggle('jea-dep-hidden', !on);
            const description = descriptions.get(field.id);
            if (description) description.classList.toggle('jea-dep-hidden', !on);
        });
    }

    // The reported properties are kept and drawn again on every refresh, so a card drawn or filled after the list
    // arrived still gets its icons (upstream 1952fa31).
    let analyticsProps: ReadonlySet<string> | null = null;
    function applyAnalytics(): void {
        if (!analyticsProps) return;
        const reported = analyticsProps;
        // A linked copy has a suffixed id and no prop of its own, so it is matched by its original's property
        // (upstream facd3bb1).
        const { all, byId } = lists();
        const original = (field: FieldSpec): FieldSpec => (field.id?.endsWith(MIRROR) ? byId.get(field.id.slice(0, -MIRROR.length)) : undefined) ?? field;
        all.filter(field => field.id && reported.has(propOf(original(field)))).forEach(field => {
            const control = document.getElementById(field.id);
            const label = control && (control.closest('label') ?? document.querySelector('label[for="' + field.id + '"]'));
            if (label && !label.querySelector('.jea-analytics')) label.append(analyticsBadge());
        });
        // The Media Tags tab draws its own fields.
        mediaTagsSurface()?.adminTags?.markAnalytics?.(reported, analyticsBadge);
    }

    /** Show the banner in each section with per-user fields that differ from the last loaded or applied values. */
    function refresh(): void {
        syncMirrors();
        syncCollapse(onPage());
        syncPos(onPage());
        syncShowIf();
        syncTree();
        applyAnalytics();
        lists().bySection.forEach(fields => {
            const first = fields[0] && document.getElementById(fields[0].id);
            const box = first && first.closest('fieldset');
            const banner = box && box.querySelector<HTMLElement>('.jea-apply');
            if (!banner) return;
            const changed = fields.filter(field => isPerUser(field, perUserProps) && base[field.id] !== undefined && read(field) !== base[field.id]);
            if (banner.hidden !== !changed.length) banner.hidden = !changed.length;
            changedByBanner.set(banner, { props: changed.map(propOf), labels: changed.map(field => field.label ?? '') });
            const text = banner.querySelector('.jea-apply-text');
            if (text) {
                const html = '<strong>Save and apply the changes below to all users</strong>'
                    + '<ul>' + changed.map(field => '<li>' + esc(field.label) + '</li>').join('') + '</ul>'
                    + '<span class="jea-apply-hint">Users keep their own values until you apply this.</span>';
                // Most refreshes come from a setting it does not name.
                if (text.innerHTML !== html) text.innerHTML = html;
            }
        });
    }

    /** Replace every <div data-je-section="key"> with its rendered fieldset. */
    function drawSections(placeholders: Iterable<Element>): void {
        for (const placeholder of placeholders) {
            const key = placeholder.getAttribute('data-je-section') ?? '';
            const section = sections[key];
            if (section) placeholder.outerHTML = sectionHtml(section, sections, render);
            else console.warn('[JE] No section definition for', key);
        }
        drawn = null;
    }

    /** What follows once every section is drawn. */
    function wireMount(lifecycle: MountLifecycle): void {
        const { signal } = lifecycle;
        lifecycle.onDispose(() => { drawn = null; });
        document.addEventListener('click', event => {
            const cell = event.target instanceof Element ? event.target.closest<HTMLElement>('.jea-pos-cell') : null;
            if (!cell || !(cell.parentElement instanceof HTMLElement)) return;
            const select = controlOf(cell.parentElement.dataset.for ?? '');
            if (!select) return;
            select.value = cell.dataset.pos ?? '';
            select.dispatchEvent(new Event('change', { bubbles: true }));
            syncPos(onPage());
        }, { signal });
        // Capture phase, so a value is corrected before the page's own change handlers read the form.
        const numberEvent = (commit: boolean) => (event: Event): void => {
            const target = event.target;
            if (target instanceof HTMLInputElement && target.type === 'number' && target.closest('#JellyfinEnhancedPage')) checkNumber(target, commit);
        };
        document.addEventListener('input', numberEvent(false), { signal, capture: true });
        document.addEventListener('change', numberEvent(true), { signal, capture: true });
        wireMirrors(lifecycle);
        onPage().sections.forEach(({ section }) => {
            section.addEventListener('change', () => { if (!filling) refresh(); }, { signal });
            // A switch, a radio and a list say 'change' in the same step as 'input': once is enough.
            section.addEventListener('input', event => { if (!filling && !saysChangeToo(event.target)) refresh(); }, { signal });
            // Reuses the Overview quick action, which saves first and asks for confirmation.
            section.querySelector('.jea-apply-btn')?.addEventListener('click', () => document.getElementById('resetAllUserSettingsBtn')?.click(), { signal });
            // Hands the changed settings to the page script, which saves and calls apply-user-settings.
            section.querySelector('.jea-apply-sel')?.addEventListener('click', () => {
                const banner = section.querySelector('.jea-apply');
                const changed = banner ? changedByBanner.get(banner) : undefined;
                if (changed && changed.props.length) document.dispatchEvent(new CustomEvent('jea-apply-selected', { detail: changed }));
            }, { signal });
        });
    }

    /** A copy of the page; jeParked holds its content while another copy is the live one (startup.ts). */
    type PageCopy = HTMLElement & { jeParked?: unknown };

    // A listener on document outlives its copy of the settings page (until jellyfin-web destroys that view), and
    // jellyfin-web may hold several copies. It acts only while the copy that added it is the live one, so one click is
    // never handled once per visit. The engine's own listeners need none of this: a mount disposes the one before it.
    function onDocument(type: string, listener: (event: Event) => void, signal?: AbortSignal, capture = false): void {
        const copy = document.getElementById('JellyfinEnhancedPage') as PageCopy | null;
        // Without a signal the listener lasts as long as the document, as a plain one does.
        const until = signal ?? new AbortController().signal;
        document.addEventListener(type, event => { if (!copy || (copy.isConnected && !copy.jeParked)) listener(event); }, { signal: until, capture });
    }

    const engine: AdminEngine = {
        onDocument,
        sections,
        alert: alertBox,
        confirm: confirmBox,
        dashboardShim(real?: DashboardSource): EngineDashboard {
            const source = real ?? {};
            return {
                showLoadingMsg: () => source.showLoadingMsg?.(),
                hideLoadingMsg: () => source.hideLoadingMsg?.(),
                processPluginConfigurationUpdateResult: result => source.processPluginConfigurationUpdateResult?.(result),
                alert: options => engine.alert(options),
                confirm: (message, title, callback) => engine.confirm(message, title).then(accepted => {
                    if (typeof callback === 'function') callback(accepted);
                    return accepted;
                }),
            };
        },
        // Register section definitions (called by Configuration/admin/*.js).
        define(definitions) {
            Object.assign(sections, definitions);
            fields = null;
        },
        // Run before the page script queries ids.
        mount(root, options) {
            if (options?.shell !== false) {
                engine.mountInParts(options?.lifecycle ?? new MountLifecycle(), null, root).forEach(part => part());
                return;
            }
            drawSections((root ?? document).querySelectorAll('[data-je-section]'));
            render.inits.splice(0).forEach(init => init(document));
        },
        mountInParts(lifecycle, first, root = document) {
            const placeholdersOf = (tab: ParentNode): NodeListOf<Element> => tab.querySelectorAll('[data-je-section]');
            const tabs = Array.from(root.querySelectorAll<HTMLElement>('.jellyfin-tab-content'));
            /** Set by the first part. */
            let addTree = (_tab: HTMLElement): void => {};
            return [
                () => {
                    mounted?.dispose();
                    mounted = lifecycle;
                    const shown = tabs.find(tab => tab.id === first);
                    if (shown) drawSections(placeholdersOf(shown));
                    addTree = mountShell(lifecycle);
                    if (shown) addTree(shown);
                    initMasonry(lifecycle);
                },
                ...tabs.filter(tab => tab.id !== first).map(tab => () => {
                    drawSections(placeholdersOf(tab));
                    addTree(tab);
                }),
                () => {
                    drawSections(placeholdersOf(root));
                    render.inits.splice(0).forEach(init => init(document));
                    wireMount(lifecycle);
                },
            ];
        },
        load(config: AdminConfig, only?: ReadonlySet<string> | null) {
            lists().bound.forEach(field => {
                const control = controlOf(field.id);
                if (!control || (only && !only.has(field.prop))) return;
                const raw = config[field.prop];
                const value = field.fromConfig ? field.fromConfig(raw, config) : raw;
                if (field.type === 'toggle') {
                    if (control instanceof HTMLInputElement) control.checked = field.default === true ? value !== false : value === true;
                } else {
                    control.value = String((value === undefined || value === null || value === '') ? (field.default !== undefined ? field.default : '') : value);
                }
                base[field.id] = read(field);
            });
            refresh();
            // Manual fields are loaded by the page right after this call; once they have, record their baselines
            // (for the per-user banner) and re-sync collapse.
            window.clearTimeout(loadSettle);
            filling = true;
            loadSettle = window.setTimeout(() => {
                filling = false;
                lists().all.forEach(field => { if (field.manual && (!only || only.has(propOf(field)))) base[field.id] = read(field); });
                refresh();
            }, 0);
        },
        collect(config: AdminConfig) {
            lists().bound.forEach(field => {
                const control = controlOf(field.id);
                if (!control) return;
                if (field.type === 'toggle') {
                    const value = isChecked(control);
                    config[field.prop] = field.toConfig ? field.toConfig(value, config) : value;
                } else if (field.type === 'number') {
                    const value = clampNumber(control.value, field.min, field.max, field.default !== undefined ? field.default : 0);
                    config[field.prop] = field.toConfig ? field.toConfig(value, config) : value;
                } else {
                    const value = control.value || (field.default !== undefined ? field.default : '');
                    config[field.prop] = convert(field, value, config);
                }
            });
            return config;
        },
        // Call after the overwrite succeeds so the banners clear.
        markApplied(properties) {
            lists().all.forEach(field => { if (!properties || properties.includes(propOf(field))) base[field.id] = read(field); });
            refresh();
        },
        followHeld() {
            syncMirrors();
            syncShowIf();
        },
        setPerUser(properties) {
            properties.forEach(property => perUserProps.add(property));
        },
        labelOf(property) {
            return lists().all.find(field => field.label && propOf(field) === property)?.label;
        },
        idOf(property) {
            return lists().all.find(field => field.id && propOf(field) === property)?.id;
        },
        sectionTitle,
        setHash,
        openCard,
        // The list comes from the server's own reporting rules, so nothing here names a setting by hand.
        markAnalytics(properties) {
            if (properties) analyticsProps = new Set(properties);
            applyAnalytics();
        },
    };
    return engine;
}
