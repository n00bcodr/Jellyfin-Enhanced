/**
 * What the guard decides about on an open page, once its list or its rules changed: pictures that are on the page already,
 * and the details page of a title concerned. Jellyfin's cards and lists follow without this (docs/rewrite/live.md).
 */
import { visibleDetailPage } from '../shared/details-drawn';
import { MADE_FOR_GUARD } from './ids-logic';
import { spoilerHost } from './host';
const { JE, internal } = spoilerHost();
    const pageItem = (): string => (/details/i.test(window.location.hash)
        ? internal.normalizeId(new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('id')) : '');
    interface Item { Type?: unknown; SeriesId?: unknown; MediaSources?: readonly { Id?: unknown }[] | null }
    /** The item of the page, unless another is shown by the time it is known. */
    async function readItem(page: Element, id: string): Promise<Item | null> {
        const item = await JE.helpers?.getItemCached?.(id).catch(() => null) as Item | null | undefined;
        return item && visibleDetailPage() === page && pageItem() === id ? item : null;
    }

    internal.followOnPage = function(titles, rules) {
        const guarded = (id: string) => internal.isEnabledFor(id) || internal.isMovieEnabledFor(id) || internal.isCollectionEnabledFor(id);
        const concerned = (id: string) => ['s:', 'm:', 'c:'].some(kind => titles.has(kind + id)) || (rules && guarded(id));
        const page = visibleDetailPage(), id = pageItem();
        const redraw = () => { JE.live?.redrawDetails(); };
        if (page && id && concerned(id)) redraw();
        else if (page && id) {
            void readItem(page, id).then(async item => {
                if (!item) return;
                const collections = [...titles].some(title => title.startsWith('c:'));
                if (concerned(internal.normalizeId(item.SeriesId)) || (item.Type === 'Movie' && collections)) { redraw(); return; }
                // Only the server knows which films a guarded collection holds.
                if (item.Type === 'Movie' && rules && await internal.isMovieInScope(id).catch(() => false) && visibleDetailPage() === page) redraw();
            });
        }
        // A picture without a tag has the same address as before; one that the server made for the guard says so in its tag.
        internal.refreshSpoilerableImages((image, tag) => concerned(image) || !tag || (rules && tag.startsWith(MADE_FOR_GUARD)), image => !rules && !guarded(image));
    };

    /** Nothing of the guard was here: its button comes to the page that is open, and a guarded title is drawn again. */
    internal.showOnOpenPage = function() {
        internal.followOnPage(new Set(), true);
        const page = visibleDetailPage(), id = pageItem();
        if (!page || !id) return;
        void readItem(page, id).then(item => {
            if (item?.Type !== 'Series' && item?.Type !== 'Movie' && item?.Type !== 'BoxSet') return;
            internal.addSpoilerBlurButton(id, page, item.Type, (item.MediaSources ?? []).flatMap(source => typeof source.Id === 'string' ? source.Id : []));
        });
    };
