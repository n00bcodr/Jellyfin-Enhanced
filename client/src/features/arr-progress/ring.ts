import type { ArtworkSpec, Progress, ProgressMode } from './types';

/**
 * The ring over a title's artwork (upstream decision D95): the percentage while downloading, a spinning ring when it
 * is not known, a full ring that pulses while almost ready, a still ring with its own icon while a download waits, and
 * nothing once the title is ready. It lies over its host, so nothing moves, and never takes a click. Everything is set
 * through textContent and attributes.
 */

type Translate = (key: string, params?: Record<string, string | number>) => string;

const RADIUS = 15.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const SVG_NS = 'http://www.w3.org/2000/svg';

const ICONS: Readonly<Record<Exclude<ProgressMode, 'pct'>, string>> = {
    busy: 'download', almost: 'hourglass_bottom', delayed: 'schedule', paused: 'pause', unavailable: 'cloud_off', warning: 'warning',
};
const LABEL_KEYS: Readonly<Record<ProgressMode, string>> = {
    pct: 'arr_progress_pct', busy: 'arr_progress_busy', almost: 'arr_progress_almost', delayed: 'downloads_status_delayed',
    paused: 'downloads_status_paused', unavailable: 'downloads_status_client_unavailable', warning: 'arr_progress_warning',
};

/** What a progress answer draws: null when nothing is in flight; a `pct` without a usable percentage draws as `busy`. */
function artworkSpec(progress: Progress | null): ArtworkSpec | null {
    if (!progress) return null;
    const { mode, upgrade } = progress;
    if (mode !== 'pct') return { mode, pct: null, upgrade };
    const pct = progress.pct === null ? null : Math.max(0, Math.min(100, Math.round(progress.pct)));
    return { mode: pct === null ? 'busy' : 'pct', pct, upgrade };
}

/** The ring's state as one string (a repaint with the same one touches nothing). */
const signatureOf = ({ mode, pct, upgrade }: ArtworkSpec): string => `${mode === 'pct' ? `pct:${pct}` : mode}${upgrade ? ':upgrade' : ''}`;

const classOf = ({ mode, upgrade }: ArtworkSpec): string => `je-arr-art je-arr-art-${mode}${upgrade ? ' je-arr-art-upgrade' : ''}`;

/** The bar's stroke-dasharray: the percentage, a quarter while unknown, else a full ring. */
function dashOf({ mode, pct }: ArtworkSpec): string {
    const value = mode === 'pct' ? pct ?? 0 : mode === 'busy' ? 25 : 100;
    return `${(CIRCUMFERENCE * value / 100).toFixed(1)} ${CIRCUMFERENCE.toFixed(1)}`;
}

function element(tag: 'div' | 'span', className: string): HTMLElement {
    const node = document.createElement(tag);
    node.className = className;
    return node;
}

function iconOf(mode: Exclude<ProgressMode, 'pct'>): HTMLElement {
    const icon = element('span', 'material-icons je-arr-art-icon');
    icon.textContent = ICONS[mode];
    icon.setAttribute('aria-hidden', 'true');
    return icon;
}

function circle(className: string): SVGCircleElement {
    const node = document.createElementNS(SVG_NS, 'circle');
    node.setAttribute('class', className);
    node.setAttribute('cx', '18');
    node.setAttribute('cy', '18');
    node.setAttribute('r', String(RADIUS));
    return node;
}

export function createRing(translate: Translate) {
    /** The words a screen reader gets. */
    const labelOf = ({ mode, pct }: ArtworkSpec): string =>
        mode === 'pct' ? translate(LABEL_KEYS.pct, { pct: pct ?? 0 }) : translate(LABEL_KEYS[mode]);

    function build(spec: ArtworkSpec): HTMLElement {
        const ring = element('div', classOf(spec));
        ring.dataset.jeArrArt = signatureOf(spec);
        ring.setAttribute('role', 'img');
        ring.setAttribute('aria-label', labelOf(spec));
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 36 36');
        svg.setAttribute('aria-hidden', 'true');
        const bar = circle('je-arr-art-bar');
        bar.setAttribute('stroke-dasharray', dashOf(spec));
        svg.append(circle('je-arr-art-track'), bar);
        const text = element('span', 'je-arr-art-text');
        text.setAttribute('aria-hidden', 'true');
        if (spec.mode === 'pct') text.textContent = `${spec.pct}%`;
        else text.appendChild(iconOf(spec.mode));
        const holder = element('div', 'je-arr-art-ring');
        holder.append(svg, text);
        ring.appendChild(holder);
        return ring;
    }

    /** Changes a ring in place: a percentage change makes no new nodes. */
    function redraw(ring: HTMLElement, spec: ArtworkSpec): void {
        const priorMode = ring.dataset.jeArrArt?.split(':')[0];
        ring.className = classOf(spec);
        ring.dataset.jeArrArt = signatureOf(spec);
        ring.setAttribute('aria-label', labelOf(spec));
        ring.querySelector('.je-arr-art-bar')?.setAttribute('stroke-dasharray', dashOf(spec));
        const text = ring.querySelector('.je-arr-art-text');
        if (!text) return;
        if (spec.mode === 'pct') {
            const shown = `${spec.pct}%`;
            if (priorMode === 'pct' && text.firstChild?.nodeType === Node.TEXT_NODE) text.firstChild.nodeValue = shown;
            else text.textContent = shown;
        } else if (priorMode !== spec.mode) {
            text.replaceChildren(iconOf(spec.mode));
        }
    }

    return {
        artworkSpec,
        /** The overlay for a progress answer (null when nothing is in flight). */
        buildArtworkProgress(progress: Progress | null): HTMLElement | null {
            const spec = artworkSpec(progress);
            return spec && build(spec);
        },
        /**
         * Draws, updates or removes the ring on an artwork host (which must be positioned).
         * @returns Whether the host shows a ring.
         */
        paintArtwork(host: Element, progress: Progress | null): boolean {
            const ring = host.querySelector<HTMLElement>(':scope > .je-arr-art');
            const spec = artworkSpec(progress);
            if (!spec) {
                ring?.remove();
                return false;
            }
            if (!ring) host.appendChild(build(spec));
            else if (ring.dataset.jeArrArt !== signatureOf(spec)) redraw(ring, spec);
            return true;
        },
    };
}
