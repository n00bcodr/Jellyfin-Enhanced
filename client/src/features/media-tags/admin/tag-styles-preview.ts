/**
 * @file The Tag Styles editor's preview: sample chips on a film and an episode, styled by the web client's own stylesheet
 * generator (tag-styles.js) with the colours being edited.
 */
import { find } from './dom';
import { fmt } from './format';
import type { createHiddenTags } from './tag-hidden-editor';
import { ownOf, type AgeBoard, type Colours, type Label } from './tag-styles-model';
import { ALL, CONTAINERS, el, GENRE_SAMPLES } from './tag-styles-parts';

const T = fmt;

/** What the preview reads from the editor. */
export interface StylePreviewHost {
    box(): HTMLElement | null;
    /** The web client's stylesheet generator, when it is on the page. */
    buildCss(): ((styles: Record<string, unknown>, scope?: string) => string) | undefined;
    labelsOf(group: string): Label[];
    /** The colours a label shows. */
    effective(group: string, label: string): Colours;
    /** The colours set on a label itself. */
    ownColours(group: string, label: string): Colours | undefined;
    ages(): readonly AgeBoard[];
    hidden: Pick<ReturnType<typeof createHiddenTags>, 'previewHides' | 'previewGenres'>;
    productionChip(group: string, label: Label, inline: boolean): HTMLElement;
}

/** Creates the preview of one editor. */
export function createStylePreview(host: StylePreviewHost) {
    const { labelsOf, effective, hidden, productionChip } = host;

    /** The editor's effective colours in the web model's shape (GET tag-styles), for the shared stylesheet generator: of every group, or one. */
    function webModel(only?: string): Record<string, unknown> {
        const web = (c: Colours) => ({ background: c.background, border: c.border, color: c.text });
        const map = (g: string) => Object.fromEntries(labelsOf(g).map((l) => [l.key, web(effective(g, l.key))]));
        const parts: Readonly<Record<string, () => Record<string, unknown>>> = {
            quality: () => ({ quality: map('quality') }),
            ageRating: () => ({ age: labelsOf('ageRating').map((l) => Object.assign(
                { ratings: (host.ages().find((a) => a.id === l.key)?.ratings || []).slice() },
                web(effective('ageRating', l.key)))) }),
            rating: () => ({ rating: map('rating') }),
            genre: () => ({ genre: map('genre') }),
            status: () => ({ status: map('status') }),
            awards: () => ({ awards: map('awards') }),
            custom: () => ({ custom: Object.assign({ '*': web(effective('custom', ALL)) }, map('custom')) }),
            language: () => ({
                language: web(effective('language', 'code')),
                languageLabels: Object.fromEntries(labelsOf('language').map(({ key }) => [key, ['flag', 'code', 'subtitles', 'countBadge'].includes(key) ? web(effective('language', key)) : web(host.ownColours('language', key) || {})])),
            }),
            logos: () => ({ logos: map('logos') }),
        };
        return Object.assign({}, ...Object.entries(parts).map(([g, part]) => (only === undefined || only === g ? part() : null)));
    }

    /** Draws a synthetic card with chips in the default corners, each group in its production container. */
    function card(cls: string, title: string, corners: Record<string, ReadonlyArray<readonly [string, string]>>, inline: boolean): HTMLElement {
        const n = el('div', 'je-ts-card ' + cls);
        const art = el('div', 'je-ts-art');
        Object.keys(corners).forEach((corner) => {
            const stack = el('div', 'je-ts-corner je-ts-corner-' + corner);
            let box: HTMLElement | null = null;
            (ownOf(corners, corner) || []).forEach(([g, l]) => {
                const label = labelsOf(g).find((x) => x.key === l || x.name === l);
                // Hidden tags never show on posters, the preview's included.
                if (!label || hidden.previewHides(g, label)) return;
                if (!box || box.dataset.group !== g) {
                    box = el('div', (ownOf(CONTAINERS, g) || 'undefined') + ' je-ts-corner-group');
                    box.dataset.group = g;
                    stack.appendChild(box);
                }
                box.appendChild(productionChip(g, label, inline));
            });
            art.appendChild(stack);
        });
        n.appendChild(art);
        n.appendChild(el('div', 'je-ts-card-title', title));
        return n;
    }

    /**
     * Redraws the preview: production-shaped chips styled by the web's own stylesheet
     * generator (tag-styles.js), limited to the preview so unsaved colours never reach the
     * rest of the page. A broken production selector breaks the preview too.
     */
    function draw(): void {
        const box = host.box();
        if (!box) return;
        box.textContent = '';
        const build = host.buildCss();
        const generate = typeof build === 'function' ? build : null;
        box.dataset.styles = generate ? 'generated' : 'inline';
        if (generate) {
            const sheet = el('style');
            sheet.id = 'tagStylePreviewCss';
            sheet.textContent = generate(webModel(), '#tagStylePreview');
            box.appendChild(sheet);
        }
        type Pick2 = readonly [string, string];
        const custom: Pick2[] = labelsOf('custom').slice(0, 2).map((l): Pick2 => ['custom', l.key]);
        const genres = (list: readonly string[]): Pick2[] => hidden.previewGenres(list).map((l): Pick2 => ['genre', l]);
        const movieQuality: Pick2[] = [['quality', '4K'], ['quality', 'Dolby Vision'], ['quality', 'ATMOS']];
        const movieStatus: Pick2[] = [['status', 'trending']];
        const episodeStatus: Pick2[] = [['status', 'newEpisode']];
        box.appendChild(card('je-ts-card-movie', T('Movie'), {
            tl: movieQuality.concat(custom),
            tr: movieStatus.concat(genres(GENRE_SAMPLES.movie)),
            bl: [['language', 'flag']],
            br: [['rating', 'critic'], ['rating', 'community'], ['ageRating', 'PG-13']],
        }, !generate));
        box.appendChild(card('je-ts-card-episode', T('Episode'), {
            tl: [['quality', '1080p'], ['quality', 'HEVC']],
            tr: episodeStatus.concat(genres(GENRE_SAMPLES.episode)),
            bl: [['language', 'flag']],
            br: [['rating', 'userReview'], ['ageRating', 'R']],
        }, !generate));
    }

    /** The edited group's rules over the preview's own, until the next draw. Without a generator the colours are on its chips. */
    function restyle(group: string): void {
        const box = host.box();
        const sheet = box && find(box, '#tagStylePreviewCss');
        const build = host.buildCss();
        if (!sheet || typeof build !== 'function') { draw(); return; }
        const css = build(webModel(group), '#tagStylePreview');
        const over = find(box, '#tagStylePreviewLive')?.firstChild;
        // The text of the sheet, not another sheet: nothing on the page is added or taken away while a colour is dragged.
        if (over instanceof Text) { over.data = css; return; }
        const live = el('style', '', css);
        live.id = 'tagStylePreviewLive';
        sheet.after(live);
    }

    return { draw, restyle };
}
