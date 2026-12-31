import { cdnUrl } from '../../../host/admin-config-host';
import { isLight, readColour, surfaceColours } from '../domain/theme-colours';
import type { PageModules } from './modules';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type ThemeDeps = Pick<PageModules, 'context'>;

/** What other themes call their accent, which Jellyfin's own call --primary-accent-color. */
const ACCENTS = ['--accentColor', '--jf-palette-primary-main'];

/** Set a property of the page, or remove it. Only a change is written: every element below inherits it. */
export function setPageProperty(page: HTMLElement, name: string, value: string | null): void {
    if (page.style.getPropertyValue(name) === (value ?? '')) return;
    if (value === null) page.style.removeProperty(name);
    else page.style.setProperty(name, value);
}

export function createTheme(m: ThemeDeps) {
    const { lifecycle, page } = m.context;

    function useLightText(light: boolean): void {
        page.classList.toggle('je-light-theme', light);
        page.classList.toggle('je-dark-theme', !light);
    }

    /**
     * Jellyfin's themes swap a whole stylesheet and share no variables, so light or dark is read from the page's
     * background, the colours of what covers it from that and the theme's own menu, and the accent from the names themes use.
     * A page that is being taken away can throw here; then it stays dark, as it was before.
     */
    function follow(): void {
        try {
            const root = getComputedStyle(document.documentElement);
            const background = readColour(root.backgroundColor);
            if (!background) console.warn('[JE] theme detector: document background is unparseable (' + root.backgroundColor + '); defaulting to dark');
            useLightText(!!background && isLight(background));

            const named = (name: string): boolean => root.getPropertyValue(name).trim() !== '';
            const accent = named('--primary-accent-color') ? undefined : ACCENTS.find(named);
            setPageProperty(page, '--primary-accent-color', accent ? `var(${accent})` : null);

            const colourOf = (selector: string) => {
                const element = document.querySelector(selector);
                return element && readColour(getComputedStyle(element).backgroundColor);
            };
            const surfaces = background && surfaceColours(background, colourOf('.backgroundContainer'), colourOf('.MuiDrawer-paperAnchorDockedLeft'));
            setPageProperty(page, '--jea-page', surfaces?.page ?? null);
            setPageProperty(page, '--jea-panel', surfaces?.panel ?? null);
        } catch (error) {
            console.warn('[JE] theme detection failed, defaulting to dark:', error);
            useLightText(false);
        }
    }

    /** Images carry data-je-cdn="<source>/<path>" instead of an external src, so the browser never contacts a CDN. */
    function showImages(): void {
        try {
            document.querySelectorAll<HTMLImageElement>('img[data-je-cdn]:not([src])').forEach(img => {
                // Nearly all are on other tabs, the large screenshots in closed boxes: fetched when they come into view.
                img.setAttribute('loading', 'lazy');
                img.src = cdnUrl(img.getAttribute('data-je-cdn') ?? '');
            });
        } catch (e) {
            console.warn('[JE] Failed to rewrite CDN image sources', e);
        }
    }

    /** Runs this module's start-up work, before the page's first picture. */
    function wire(): void {
        showImages();
        page.addEventListener('pageshow', () => { lifecycle.frame(follow); }, { signal: lifecycle.signal });
        // The theme's stylesheet may arrive after the page, and is swapped late on the way in from another part of Jellyfin.
        window.addEventListener('load', follow, { signal: lifecycle.signal });
        lifecycle.timeout(follow, 600);
    }

    return { wire, follow, showImages };
}
