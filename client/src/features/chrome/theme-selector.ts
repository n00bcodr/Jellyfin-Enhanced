import type { Live, LiveChange, Undo } from '../../core/live';
import { createCustomCss } from './custom-css';
import type { ChromeSession, Unsubscribe, BodyMutationCallback } from './host';
import { createCustomElement } from '../shared/dom';
import { escapeHtml } from '../../core/ui/escape-html';

/** Jellyfish colour variants served by the plugin CDN route (jellyfish/colors/<file>). */
const THEMES: Readonly<Record<string, string>> = Object.freeze({
    'Default': '',
    'Aurora': 'aurora.css',
    'Banana': 'banana.css',
    'Coal': 'coal.css',
    'Coral': 'coral.css',
    'Forest': 'forest.css',
    'Grass': 'grass.css',
    'Jellyblue': 'jellyblue.css',
    'Jellyflix': 'jellyflix.css',
    'Jellypurple': 'jellypurple.css',
    'Lavender': 'lavender.css',
    'Liquid Glass': 'liquidglass.css',
    'Midnight': 'midnight.css',
    'Mint': 'mint.css',
    'Ocean': 'ocean.css',
    'Peach': 'peach.css',
    'Watermelon': 'watermelon.css'
});

export interface ThemeSelectorBridge {
    cdn: { url(source: string, path: string): string };
    helpers?: { onBodyMutation?(id: string, callback: BodyMutationCallback, options?: { outsideCards?: boolean }): Unsubscribe };
    session?: ChromeSession;
    pluginConfig?: { ThemeSelectorEnabled?: unknown };
    live?: Live;
    initializeThemeSelector?: () => void;
    t?(key: string, params?: Record<string, string>): string;
    toast?(html: string, duration?: number, options?: { failed?: boolean | undefined; unseen?: boolean }): unknown;
}
export interface ThemeClient { getCurrentUserId?(): unknown }
interface DashboardHost extends Window {
    Dashboard?: { alert?(message: string): unknown };
    require?: (modules: string[], callback: (toast: (message: string) => void) => void) => void;
}

const LOG = '🪼 Jellyfin Enhanced: Jellyfish Theme Selector:';
const CSS_STYLE_ID = 'jellyfin-theme-selector-css';
const SELECTOR_ID = 'jellyfin-theme-selector';
const NOTIFICATION_DELAY = 1000;
const DEBOUNCE_DELAY = 100;
const APPLIED_KEY = 'jellyfin-theme-applied';

/** The @import Jellyfin's per-user customCss setting holds for a theme file; empty for Default. */
function themeImport(baseUrl: string, filename: string): string {
    return filename ? `@import url("${baseUrl}${filename}");` : '';
}
// --- The user's Custom CSS ---
// The theme is one @import line inside Jellyfin's "Custom CSS code", which holds the user's own CSS too, so only
// that line is ever added, replaced or removed.

// One thing that may stand before the style rules: space, a comment, or an @charset, @layer or @import statement.
// Strings are read whole, as font URLs carry semicolons. The CSS <!-- and --> tokens, which may stand there too,
// are skipped by readStatements as plain strings.
const HEAD_ITEM = /\s+|\/\*[\s\S]*?(?:\*\/|$)|@(?:charset|layer|import)\b(?:\/\*(?:[^*]|\*(?!\/))*\*\/|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|\((?:"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|\([^()]*\)|[^()"'])*\)|(?!\/\*)[^;"'(){}\\])*(?:;|$)/iy;
// An unconditional import of a Jellyfish colour sheet, from the plugin's CDN route or from jsDelivr.
const COLOR_IMPORT = /^@import\s*(?:url\(\s*)?["']?[^"'()\s]*(?:\/JellyfinEnhanced\/cdn\/jellyfish|\/n00bcodr\/Jellyfish(?:@[^/"']+)?)\/colors\/([a-z]+\.css)["']?\s*\)?\s*;?$/i;
// A comment that follows a statement on its own line, which stays with that statement.
const TRAILING_COMMENT = /[ \t]*\/\*(?:[^*\r\n]|\*(?!\/))*\*\//y;
// The markers this selector once put around its import (a block ahead of the user's CSS); they leave with it.
const OLD_BLOCK_MARKERS = /\/\* Jellyfin Enhanced theme selector: (?:start|end) \*\/\r?\n?/g;

interface HeadStatement {
    start: number;
    end: number;
    isImport: boolean;
    /** The colour sheet of a theme import. */
    file: string | null;
    /** A last statement written without its semicolon. */
    open: boolean;
}

/** The statements ahead of the first style rule, the only place a browser honours an @import, in source order. */
function readStatements(css: string): HeadStatement[] {
    const statements: HeadStatement[] = [];
    const themeFiles = Object.values(THEMES);
    let at = 0;
    while (at < css.length) {
        const marker = css.startsWith('<!--', at) ? 4 : css.startsWith('-->', at) ? 3 : 0;
        if (marker) {
            at += marker;
            continue;
        }
        HEAD_ITEM.lastIndex = at;
        const match = HEAD_ITEM.exec(css);
        if (!match || !match[0]) break;
        at = HEAD_ITEM.lastIndex;
        const text = match[0];
        if (text[0] !== '@') continue;
        const isImport = /^@import/i.test(text);
        // An @layer after an @import ends the import section: a browser ignores any later import.
        if (/^@layer/i.test(text) && statements.some(statement => statement.isImport)) break;
        const file = COLOR_IMPORT.exec(text)?.[1]?.toLowerCase() ?? null;
        statements.push({ start: match.index, end: at, isImport, file: file && themeFiles.includes(file) ? file : null, open: !text.endsWith(';') });
    }
    return statements;
}

/** The theme a Custom CSS value imports (the last colour import is the one that applies), else Default. */
function themeIn(css: string): string {
    const themes = readStatements(css).filter(statement => statement.file);
    const file = themes.length ? themes[themes.length - 1]?.file : '';
    return Object.keys(THEMES).find(name => THEMES[name] === file) ?? 'Default';
}

/** Puts a theme's import line into the user's Custom CSS, leaving everything else as written; '' takes it out. */
function withTheme(css: string, line: string): string {
    let rest = css.replace(OLD_BLOCK_MARKERS, '');
    // Last first, so the earlier positions stay true.
    for (const theme of readStatements(rest).filter(statement => statement.file).reverse()) {
        rest = rest.slice(0, theme.start) + rest.slice(theme.end).replace(/^\r?\n/, '');
    }
    if (!line) return rest;
    // After the last import, so no other sheet (Jellyfish's theme.css sets a colour too) overrides it.
    const statements = readStatements(rest);
    const last = statements.filter(statement => statement.isImport).pop() ?? statements.pop();
    if (!last) return rest ? `${line}\n${rest}` : line;
    TRAILING_COMMENT.lastIndex = last.end;
    const end = TRAILING_COMMENT.test(rest) ? TRAILING_COMMENT.lastIndex : last.end;
    return `${rest.slice(0, last.end)}${last.open ? ';' : ''}${rest.slice(last.end, end)}\n${line}${rest.slice(end)}`;
}
function utcDay(date: Date): string {
    return date.toISOString().split('T')[0] ?? '';
}

export function createThemeSelector(JE: ThemeSelectorBridge, readClient: () => ThemeClient | undefined) {
    // Trailing slash preserved so `${base}${filename}` stays a CDN path.
    const baseUrl = JE.cdn.url('jellyfish', 'colors/');
    const t = (key: string, params?: Record<string, string>): string => JE.t?.(key, params) || key;
    let observer: Unsubscribe | null = null;
    let debounceTimer: number | undefined;
    const customCss = createCustomCss();
    /** The user's CSS the page is drawn with, while another one is on its way. */
    let shownCss: string | null = null;

    // Jellyfin's own userSettings key format: `${userId}-${key}` in localStorage.
    const storageKey = (userId: string, key: string): string => `${userId}-${key}`;
    function read(userId: string, key: string, fallback: string | null = null): string | null {
        try {
            const value = localStorage.getItem(storageKey(userId, key));
            return value === null ? fallback : value;
        } catch (error) {
            console.error('🪼 Jellyfin Enhanced: Theme selector storage read error', error);
            return fallback;
        }
    }
    function write(userId: string, key: string, value: string): boolean {
        try { localStorage.setItem(storageKey(userId, key), value); return true; }
        catch (error) { console.error('🪼 Jellyfin Enhanced: Theme selector storage write error', error); return false; }
    }
    function remove(userId: string, key: string): boolean {
        try { localStorage.removeItem(storageKey(userId, key)); return true; }
        catch (error) { console.error(`${LOG} localStorage remove error:`, error); return false; }
    }
    const isRandomEnabled = (userId: string): boolean => read(userId, 'randomThemeEnabled') === 'true';

    function currentUserId(): string | null {
        try {
            const userId = readClient()?.getCurrentUserId?.();
            if (typeof userId === 'string' && userId.trim() !== '') return userId;
        } catch (error) {
            console.error(`${LOG} Error extracting user ID:`, error);
        }
        console.error(`${LOG} Could not extract user ID`);
        return null;
    }
    /** Non-logging probe: whether the account that built a control is still the signed-in one. */
    function stillSignedIn(userId: string): boolean {
        try { return readClient()?.getCurrentUserId?.() === userId; } catch { return false; }
    }

    /** Store the theme; the user's Custom CSS as it is now, or null when it could not be stored. */
    function setTheme(userId: string, filename: string, name = 'Default'): string | null {
        let css: string;
        try {
            // Read directly: a failed read must not be taken for empty CSS and written over.
            css = localStorage.getItem(storageKey(userId, 'customCss')) ?? '';
        } catch (error) {
            console.error('🪼 Jellyfin Enhanced: Theme selector storage read error', error);
            return null;
        }
        const next = withTheme(css, themeImport(baseUrl, filename));
        const stored = next.trim() ? write(userId, 'customCss', next) : remove(userId, 'customCss');
        if (!stored) return null;
        console.log(`${LOG} Theme set to: ${name}`);
        return next;
    }
    /** Every theme's sheet, read when the list opens: the one that is chosen is there by then. */
    function readAhead(): void {
        if (!customCss.available()) return;
        for (const filename of Object.values(THEMES)) if (filename) void customCss.load(baseUrl + filename);
    }
    /** The page keeps its look until it has the new one. A Jellyfin whose CSS cannot be drawn again loads the page anew. */
    function changeTheme(userId: string, filename: string, name: string, label: string, takenBack?: () => void): void {
        const before = read(userId, 'customCss', '') ?? '', css = setTheme(userId, filename, name);
        const select = (theme: string): void => {
            const list = document.querySelector<HTMLSelectElement>('#theme-selector-select');
            if (list) list.value = theme;
        };
        if (css === null) { select(themeIn(before)); takenBack?.(); return; }
        if (!customCss.available()) {
            rememberApplied(label);
            console.log(`${LOG} Reloading to apply theme: ${name}`);
            window.location.reload();
            return;
        }
        // Chosen while another one is on its way: the page still has the look from before both.
        shownCss ??= before;
        const back = shownCss;
        select(name);
        customCss.redraw({
            css,
            imports: css !== back && readStatements(css).some(statement => statement.isImport),
            sheet: filename && css !== back ? baseUrl + filename : null,
            shown() {
                shownCss = null;
                notify(t('theme_selector_applied', { theme: label }));
            },
            failed() {
                shownCss = null;
                // Not over what the user has saved in Jellyfin's own form since.
                if ((read(userId, 'customCss', '') ?? '') === css) {
                    if (back) write(userId, 'customCss', back);
                    else remove(userId, 'customCss');
                    select(themeIn(back));
                }
                takenBack?.();
                notify(t('theme_selector_failed', { theme: name }), true);
            }
        });
    }

    function notify(message: string, failed?: boolean): void {
        const host: DashboardHost = window;
        try {
            // (Jellyfin's box has nothing for a screen reader.)
            JE.toast?.(escapeHtml(message), 3000, { failed, unseen: true });
            if (host.Dashboard?.alert) host.Dashboard.alert(message);
            else if (host.require) host.require(['toast'], toast => toast(message));
            else console.log(`${LOG} Notification: ${message}`);
        } catch (error) {
            console.error(`${LOG} Failed to show notification:`, error);
        }
    }
    function checkPostRefreshNotification(): void {
        try {
            const pending = sessionStorage.getItem(APPLIED_KEY);
            if (pending) {
                sessionStorage.removeItem(APPLIED_KEY);
                setTimeout(() => notify(t('theme_selector_applied', { theme: pending })), NOTIFICATION_DELAY);
            }
        } catch (error) {
            console.error(`${LOG} Session storage error:`, error);
        }
    }
    function rememberApplied(label: string): void {
        try { sessionStorage.setItem(APPLIED_KEY, label); }
        catch (error) { console.error(`${LOG} Session storage error:`, error); }
    }

    function applyRandomThemeIfNeeded(): void {
        const userId = currentUserId();
        if (!userId || !isRandomEnabled(userId)) return;
        const today = utcDay(new Date());
        const lastDay = read(userId, 'lastRandomThemeDate');
        if (today === lastDay) {
            console.log(`${LOG} Random theme already applied for today.`);
            return;
        }
        console.log(`${LOG} New day detected! Applying a random theme.`);
        const names = Object.keys(THEMES).filter(name => name !== 'Default');
        const name = names[Math.floor(Math.random() * names.length)] ?? 'Default';
        // The day first: without it every load would pick a theme and could reload, for ever.
        if (!write(userId, 'lastRandomThemeDate', today)) return;
        changeTheme(userId, THEMES[name] ?? '', name, t('theme_selector_applied_daily', { theme: name }), () => {
            // The colours did not come, so today's theme is still due. Nothing was reloaded on this way.
            if (lastDay) write(userId, 'lastRandomThemeDate', lastDay);
            else remove(userId, 'lastRandomThemeDate');
        });
    }

    function injectCustomCss(): void {
        if (document.getElementById(CSS_STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = CSS_STYLE_ID;
        style.textContent = `
            #theme-selector-body {
                display: flex !important;
                align-items: center;
                justify-content: flex-start;
                flex-direction: row;
                flex-wrap: wrap;
                gap: 1em;
                padding: .4em .75em;
            }
            #theme-selector-select {
                max-width: 200px !important;
                min-width: 150px !important;
            }
            #random-theme-button {
                padding: 0.5em 0.5em !important;
                height: auto !important;
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                gap: 0.3em;
                background-color: transparent;
                border-radius: 10px;
                transition: background-color 0.3s ease;
            }
            #random-theme-button.active {
                background-color: #4CAF50;
                color: white;
            }
            /* The remote is on it (TV): Jellyfin's own colours for that, which the two rules above would win over. */
            #random-theme-button.show-focus:focus {
                background-color: var(--jf-palette-primary-main, #00a4dc);
                color: var(--jf-palette-primary-contrastText, rgba(0, 0, 0, .87));
            }
        `;
        document.head.appendChild(style);
        console.log(`${LOG} Custom CSS injected`);
    }

    function icon(name: string, className = 'material-icons'): HTMLSpanElement {
        const element = document.createElement('span');
        element.className = className;
        element.textContent = name;
        element.setAttribute('aria-hidden', 'true');
        return element;
    }

    /**
     * A control built for one account must never write that account's settings
     * after another account signed in on the same page (CHR-THEME-1). Replace it.
     */
    function guardOwner(userId: string, container: Element): boolean {
        if (stillSignedIn(userId)) return true;
        console.warn(`${LOG} Signed-in user changed; discarding the previous user's selector.`);
        container.remove();
        scheduleCheck();
        return false;
    }

    function createSelect(userId: string, container: Element): HTMLSelectElement {
        const select = createCustomElement('select', 'emby-select');
        select.classList.add('emby-select-withcolor', 'emby-select');
        select.id = 'theme-selector-select';
        select.setAttribute('aria-label', t('theme_selector_select'));
        select.removeAttribute('label');
        const selected = themeIn(read(userId, 'customCss', '') ?? '');
        for (const name of Object.keys(THEMES)) {
            const option = document.createElement('option');
            option.value = name;
            option.textContent = name === 'Default' ? t('common_default') : name;
            if (name === selected) option.selected = true;
            select.appendChild(option);
        }
        for (const name of ['pointerdown', 'focus']) select.addEventListener(name, readAhead, { once: true });
        select.addEventListener('change', event => {
            event.preventDefault();
            event.stopPropagation();
            if (!guardOwner(userId, container)) return;
            const name = select.value;
            const filename = THEMES[name];
            if (filename === undefined) return;
            changeTheme(userId, filename, name, name);
        });
        return select;
    }

    function createRandomButton(userId: string, container: Element): HTMLButtonElement {
        const button = createCustomElement('button', 'emby-button');
        button.classList.add('emby-button');
        button.id = 'random-theme-button';
        button.setAttribute('aria-label', t('theme_selector_random'));
        button.setAttribute('title', t('theme_selector_random'));
        const text = document.createElement('span');
        text.style.fontSize = '0.85em';
        const update = (): void => {
            const enabled = isRandomEnabled(userId);
            button.classList.toggle('active', enabled);
            text.textContent = enabled ? t('theme_selector_daily') : '';
            button.setAttribute('aria-pressed', enabled.toString());
        };
        button.appendChild(icon('shuffle'));
        button.appendChild(text);
        update();
        button.addEventListener('click', () => {
            if (!guardOwner(userId, container)) return;
            const next = !isRandomEnabled(userId);
            write(userId, 'randomThemeEnabled', String(next));
            notify(t(next ? 'theme_selector_random_on' : 'theme_selector_random_off'));
            console.log(`${LOG} Random daily theme set to: ${next}`);
            update();
            if (next) applyRandomThemeIfNeeded();
        });
        return button;
    }

    function buildSelector(userId: string): HTMLElement {
        const container = document.createElement('div');
        container.className = 'theme-selector-container listItem-border';
        container.id = SELECTOR_ID;
        container.dataset.jeThemeUser = userId;
        const item = document.createElement('div');
        item.className = 'listItem';
        item.id = 'theme-selector-item';
        const palette = icon('palette', 'material-icons listItemIcon listItemIcon-transparent');
        palette.id = 'theme-selector-icon';
        const body = document.createElement('div');
        body.className = 'listItemBody';
        body.id = 'theme-selector-body';
        const label = document.createElement('div');
        label.className = 'listItemBodyText';
        label.id = 'theme-selector-label';
        label.textContent = t('theme_selector_theme');
        body.appendChild(label);
        body.appendChild(createRandomButton(userId, container));
        body.appendChild(createSelect(userId, container));
        item.appendChild(palette);
        item.appendChild(body);
        container.appendChild(item);
        return container;
    }

    function injectThemeSelector(): boolean {
        try {
            const target = document.querySelector('.verticalSection .headerUsername');
            const section = target?.closest('.verticalSection');
            if (!section) return false;
            const userId = currentUserId();
            if (!userId) return false;
            console.log(`${LOG} Creating theme selector element...`);
            section.appendChild(buildSelector(userId));
            console.log(`${LOG} Successfully injected!`);
            return true;
        } catch (error) {
            console.error(`${LOG} Injection error:`, error);
            return false;
        }
    }

    const isOnPreferencesPage = (): boolean => !!(document.querySelector('.headerUsername') && document.querySelector('.lnkUserProfile'));

    function check(): void {
        const existing = document.getElementById(SELECTOR_ID);
        // A retained preferences view can outlive a sign-in change; never offer it to the next account.
        if (existing && existing instanceof HTMLElement && existing.dataset.jeThemeUser && !stillSignedIn(existing.dataset.jeThemeUser)) existing.remove();
        if (isOnPreferencesPage() && !document.getElementById(SELECTOR_ID)) {
            console.log(`${LOG} Preferences page detected and selector is missing. Injecting...`);
            injectThemeSelector();
        }
    }
    function scheduleCheck(): void {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(check, DEBOUNCE_DELAY);
    }

    const drop = (): void => { document.getElementById(SELECTOR_ID)?.remove(); };
    /** Another user, or other words: built anew where it is shown. */
    const rebuild = (): void => { drop(); if (observer) scheduleCheck(); };

    function start(undo: Undo): (change: LiveChange) => void {
        undo(() => {
            clearTimeout(debounceTimer);
            observer?.unsubscribe();
            observer = null;
            drop();
            shownCss = null;
            if (customCss.forget()) customCss.draw();
            document.getElementById(CSS_STYLE_ID)?.remove();
        });
        injectCustomCss();
        applyRandomThemeIfNeeded();
        checkPostRefreshNotification();
        observer = JE.helpers?.onBodyMutation?.('theme-selector', scheduleCheck, { outsideCards: true }) ?? null;
        scheduleCheck(); // switched on while its page is open: nothing changes there by itself
        return change => { if (change.words) rebuild(); };
    }
    JE.session?.onUserChange('theme-selector', () => {
        shownCss = null;
        customCss.forget();
        rebuild();
    });

    return { start };
}
