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

/**
 * The solid colour of a panel that `over`, a theme's menu, gives when it lies on the page: themes often make it see-through,
 * and what covers the settings must not be. Null when this page's text would be hard to read on it.
 */
export function panelColour(over: Colour, under: Colour): string | null {
    if (over.alpha === 0) return null;
    const mix = (top: number, below: number): number => Math.round(top * over.alpha + below * (1 - over.alpha));
    const solid: Colour = { red: mix(over.red, under.red), green: mix(over.green, under.green), blue: mix(over.blue, under.blue), alpha: 1 };
    const readable = isLight(under) ? lightness(solid) > 600 : lightness(solid) < 240;
    return readable ? `rgb(${solid.red}, ${solid.green}, ${solid.blue})` : null;
}
