import type { PageModules } from './modules';
import { asHtml } from './dom';
import { setPageProperty } from './theme';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type PinnedBarsDeps = Pick<PageModules, 'context'>;

/** Jellyfin's bar at the top of the window, in its legacy pages and in its dashboard. */
const APP_BARS = '.skinHeader, .MuiAppBar-root';

/** Where Jellyfin's bar ends, when it stays at the top of the window. */
function appBarBottom(): number {
    return Math.max(0, ...[...document.querySelectorAll(APP_BARS)].map(bar => {
        const box = bar.getBoundingClientRect();
        return box.height > 0 && box.top <= 0 && /fixed|sticky/.test(getComputedStyle(bar).position) ? Math.round(box.bottom) : 0;
    }));
}

/** The right edge of Jellyfin's menu when it stands left of `left`; 0 without one. */
function menuEdge(left: number): number {
    const menu = [...document.querySelectorAll('.MuiDrawer-paper')].map(element => element.getBoundingClientRect())
        .find(box => box.width > 0 && box.left <= 0 && box.right > 0 && box.right <= left + 1);
    return menu ? menu.right : 0;
}

/**
 * This page's title and menu stay on screen while it scrolls, below Jellyfin's own bar. How tall that is depends on the
 * theme and the window, so it is measured, and handed to the stylesheet.
 */
export function createPinnedBars(m: PinnedBarsDeps) {
    const { lifecycle, page } = m.context;

    function measure(): void {
        if (lifecycle.disposed || !page.isConnected || page.classList.contains('hide')) return;
        const header = page.querySelector('.je-sticky-header');
        if (!header) return;
        const box = header.getBoundingClientRect();
        const sizes: Readonly<Record<string, number>> = {
            '--jea-bar': appBarBottom(),
            '--jea-head': Math.round(box.height),
            // The background of the title reaches from Jellyfin's menu to the edge of the window.
            '--jea-edge-left': Math.max(0, box.left - menuEdge(box.left)),
            '--jea-edge-right': Math.max(0, document.documentElement.clientWidth - box.right),
        };
        for (const [name, size] of Object.entries(sizes)) setPageProperty(page, name, `${size}px`);
    }

    /** How far below the top of the window the page's own header ends; on a phone it scrolls away. */
    function pinnedHeight(): number {
        const header = asHtml(document.querySelector('.je-sticky-header'));
        if (!header) return 0;
        const { position, top } = getComputedStyle(header);
        return header.offsetHeight + (position === 'sticky' ? parseFloat(top) || 0 : 0);
    }

    /** Runs this module's start-up work, before the page's first picture. */
    function wire(): void {
        // Before the first paint, but not in the middle of the page's insertion, where it would lay out everything twice.
        lifecycle.frame(measure);
        // Jellyfin's menu slides in and its bar takes the theme's shape after the page is there.
        lifecycle.timeout(measure, 600);
        page.addEventListener('pageshow', () => { lifecycle.frame(measure); }, { signal: lifecycle.signal });
        window.addEventListener('resize', measure, { signal: lifecycle.signal });
        const header = page.querySelector('.je-sticky-header');
        if (header && typeof ResizeObserver === 'function') lifecycle.track(new ResizeObserver(measure)).observe(header);
    }

    return { wire, pinnedHeight };
}
