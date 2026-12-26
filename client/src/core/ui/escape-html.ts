/**
 * The client's one HTML escaper: text and quoted attribute values of HTML strings. Stateless, so a script that needs it
 * before (or without) the UI kit imports it instead of writing its own; the bridge publishes the same function as
 * `JE.escapeHtml`, `JE.core.ui.escapeHtml` and `JE.helpers.escHtml`. null and undefined become ''.
 */
export function escapeHtml(value: unknown): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}
