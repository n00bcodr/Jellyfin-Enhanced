import { spoilerHost } from './host';
const { internal } = spoilerHost();
    const imagePath = /\/Items\/([a-f0-9-]+)\/Images\//i;

    internal.bustSpoilerImageUrl = function(url, cacheBuster, concerned) {
        if (typeof url !== 'string' || !url || !imagePath.test(url)) return url;
        if (concerned && !concerned(internal.normalizeId(imagePath.exec(url)?.[1]), /[?&]tag=([^&]*)/i.exec(url)?.[1] ?? '')) return url;
        const cleaned = url.replace(/([?&])_sbcb=\d+&?/g, '$1').replace(/[?&]$/, '');
        return `${cleaned}${cleaned.includes('?') ? '&' : '?'}${cacheBuster}`;
    };

    /** A background is blank from its new address until the picture is there: the browser gets the picture first. */
    function whenLoaded(url: string, then: () => void): void {
        const picture = new Image();
        picture.onload = picture.onerror = then;
        picture.src = url;
    }

    const waiting = new WeakMap<Element, MutationObserver>();
    /** Jellyfin writes the address of a picture on its way when it is there, whatever stands in data-src by then. The last one waits. */
    function whenShown(element: Element, then: () => void): void {
        waiting.get(element)?.disconnect();
        const shown = new MutationObserver(() => {
            if (element.hasAttribute('data-src')) return;
            shown.disconnect();
            then();
        });
        waiting.set(element, shown);
        shown.observe(element, { attributes: true, attributeFilter: ['data-src'] });
    }

    internal.refreshSpoilerableImages = function(concerned, stays, again) {
        const at = again?.at ?? Date.now(), cacheBuster = `_sbcb=${at}`, root = again?.around ?? document;
        const bust = (url: string) => internal.bustSpoilerImageUrl(url, cacheBuster, concerned);

        root.querySelectorAll('img[src*="/Items/"], img[srcset*="/Items/"]').forEach(function(img) {
            const src = img.getAttribute('src') || '';
            if (imagePath.test(src) && bust(src) !== src) img.setAttribute('src', bust(src));
            const srcset = img.getAttribute('srcset');
            if (srcset && imagePath.test(srcset)) {
                img.setAttribute('srcset', srcset.replace(/([^\s,]+)(?=\s*[\d.]+[wx]|\s*,|\s*$)/g,
                    url => imagePath.test(url) ? bust(url) : url));
            }
        });

        // Jellyfin keeps the address of a picture that is not on screen here, one that was shown and scrolled away too.
        root.querySelectorAll('[data-src*="/Items/"]').forEach(function(element) {
            const src = element.getAttribute('data-src') || '';
            if (bust(src) === src) return;
            element.setAttribute('data-src', bust(src));
            // Asked for before the change: it comes as it was then.
            if (element.classList.contains('lazy-hidden')) whenShown(element, () => {
                internal.refreshSpoilerableImages(concerned, stays, { around: element.parentElement ?? element, at });
            });
        });

        root.querySelectorAll('source[srcset*="/Items/"]').forEach(function(source) {
            const srcset = source.getAttribute('srcset') || '';
            if (imagePath.test(srcset)) {
                source.setAttribute('srcset', srcset.replace(/([^\s,]+)(?=\s*[\d.]+[wx]|\s*,|\s*$)/g,
                    url => imagePath.test(url) ? bust(url) : url));
            }
        });

        root.querySelectorAll('[style*="/Items/"]').forEach(function(element) {
            const style = element.getAttribute('style') || '';
            if (!imagePath.test(style)) return;
            let from = '', to = '';
            const next = style.replace(/url\((["']?)([^"')]+)\1\)/gi, (_match, quote, url) => {
                from = url;
                to = bust(url);
                return `url(${quote}${to}${quote})`;
            });
            // (Unless Jellyfin has another picture there by now.)
            const put = () => { if (element.getAttribute('style') === style) element.setAttribute('style', next); };
            if (next !== style && stays?.(internal.normalizeId(imagePath.exec(from)?.[1]))) whenLoaded(to, put);
            else if (next !== style) put();
        });
    };
