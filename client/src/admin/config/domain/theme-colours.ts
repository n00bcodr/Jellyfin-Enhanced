/** Red, green and blue from 0 to 255, and how opaque the colour is from 0 to 1. */
export interface Colour { readonly red: number; readonly green: number; readonly blue: number; readonly alpha: number }

/** A computed `rgb()` or `rgba()` colour; null for anything else, such as a theme's `color-mix()` or `oklch()`. */
export function readColour(text: string): Colour | null {
    const parts = /^rgba?\(([^)]+)\)/.exec(text)?.[1]?.split(/[\s,/]+/).filter(Boolean).map(Number) ?? [];
    const [red, green, blue, alpha = 1] = parts;
    if (red === undefined || green === undefined || blue === undefined || !parts.every(Number.isFinite)) return null;
    return { red, green, blue, alpha };
}

const lightness = ({ red, green, blue }: Colour): number => red + green + blue;

/** Dark themes have a page of about 48, the light one of 726: 450 tells all of Jellyfin's own apart. */
export const isLight = (background: Colour): boolean => lightness(background) > 450;

/** The solid colour that `over` gives on `under`. */
function layOver(over: Colour, under: Colour): Colour {
    const mix = (top: number, below: number): number => Math.round(top * over.alpha + below * (1 - over.alpha));
    return { red: mix(over.red, under.red), green: mix(over.green, under.green), blue: mix(over.blue, under.blue), alpha: 1 };
}

/**
 * The solid colour of a panel that `over`, a theme's menu, gives when it lies on the page: themes often make it see-through,
 * and what covers the settings must not be. Null when this page's text would be hard to read on it.
 */
export function panelColour(over: Colour, under: Colour): string | null {
    if (over.alpha === 0) return null;
    const solid = layOver(over, under);
    const readable = isLight(under) ? lightness(solid) > 600 : lightness(solid) < 240;
    return readable ? `rgb(${solid.red}, ${solid.green}, ${solid.blue})` : null;
}

/** What makes a panel stand out from the page where no menu says how. */
const A_LITTLE_LIGHTER: Colour = { red: 255, green: 255, blue: 255, alpha: 0.05 };

/**
 * The colours of what covers the settings: `page` like the page itself, `panel` like the theme's menu. A phone's menu is
 * not docked, and themes may leave it Jellyfin's grey: there the panel is the page's colour, a little lighter.
 * @param background - The document's own.
 * @param tint - What the theme lays over that (Jellyfin's background container).
 * @param menu - The docked menu's; null without one.
 */
export function surfaceColours(background: Colour, tint: Colour | null, menu: Colour | null): { page: string | null; panel: string | null } {
    if (background.alpha === 0) return { page: null, panel: null };
    const ground = tint ? layOver(tint, background) : background;
    return {
        page: panelColour(ground, background),
        panel: menu && menu.alpha > 0 ? panelColour(menu, background) : panelColour(layOver(A_LITTLE_LIGHTER, ground), background),
    };
}
