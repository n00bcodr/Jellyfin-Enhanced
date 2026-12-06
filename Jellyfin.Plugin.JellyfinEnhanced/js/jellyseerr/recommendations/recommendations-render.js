// /js/jellyseerr/recommendations/recommendations-render.js
// Recommendations Page — media rows, studio/network tile rows and the
// content renderer shared by the standalone page and the custom tab
// (split from recommendations.js).
(function () {
  "use strict";

  const JE = window.JellyfinEnhanced;
  JE.internals = JE.internals || {};
  const P = (JE.internals.recommendationsPage = JE.internals.recommendationsPage || {});

  const logPrefix = '🪼 Jellyfin Enhanced: Recommendations:';
  const state = P.state;
  const fetchAllRows = P.fetchAllRows;
  const fetchGenreSlider = P.fetchGenreSlider;
  const escapeHtml = JE.escapeHtml;

  // recommendations-category.js loads after this module — resolve at call time.
  const showCategoryPage = (categoryKey) => P.showCategoryPage(categoryKey);

  /**
   * Keeps a position:sticky bar flush under Jellyfin's header. The header's
   * height differs per layout and theme, so it is measured
   * (JE.helpers.getHeaderBottom) and re-read on scroll/resize, since a theme or
   * layout switch can change it. Also sets --je-bleed-l/-r (the parent's side
   * padding, for a full-width backdrop) and toggles .je-stuck while the bar is
   * pinned. Stops itself once the bar leaves the document.
   * @param {HTMLElement} bar
   * @returns {() => void} Stops the tracking.
   */
  function trackStickyBar(bar) {
    let observedHeader = null;
    let resizeObserver = null;
    let frame = 0;

    function measure() {
      frame = 0;
      if (!bar.isConnected) {
        stop();
        return;
      }
      const header = JE.helpers.getHeaderElement();
      if (header !== observedHeader && window.ResizeObserver) {
        if (resizeObserver) resizeObserver.disconnect();
        observedHeader = header;
        if (header) {
          resizeObserver = new ResizeObserver(schedule);
          resizeObserver.observe(header);
        }
      }
      const headerBottom = JE.helpers.getHeaderBottom();
      bar.style.setProperty('--je-sticky-top', headerBottom ? `${headerBottom}px` : '');
      const padding = getComputedStyle(bar.parentElement);
      bar.style.setProperty('--je-bleed-l', padding.paddingLeft);
      bar.style.setProperty('--je-bleed-r', padding.paddingRight);
      const stickyTop = parseFloat(getComputedStyle(bar).top) || 0;
      bar.classList.toggle('je-stuck', bar.getBoundingClientRect().top <= stickyTop + 1);
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(measure);
    }
    function stop() {
      document.removeEventListener('scroll', schedule, { capture: true });
      window.removeEventListener('resize', schedule);
      if (resizeObserver) resizeObserver.disconnect();
      if (frame) cancelAnimationFrame(frame);
    }

    // Capture: the scrolling element differs between Jellyfin layouts.
    document.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    measure();
    return stop;
  }
  P.trackStickyBar = trackStickyBar;

  // Tracking for the page title currently on screen (re-rendered on refresh).
  let stopTitleTracking = null;

  /**
   * Adds hover scroll arrows and edge fades to one horizontal row. Arrows are
   * only displayed on hover-capable devices (CSS); touch keeps native swiping.
   * @param {HTMLElement} section - The row's position:relative section.
   * @param {HTMLElement} scroller - The overflow:auto row element.
   */
  function enableRowScroll(section, scroller) {
    // Purely a mouse convenience: the row itself stays natively scrollable
    // (keyboard, touch, trackpad), so the buttons are hidden from AT and Tab.
    const makeButton = (dir) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `je-scroll-btn ${dir}`;
      btn.tabIndex = -1;
      btn.setAttribute('aria-hidden', 'true');
      const icon = document.createElement('span');
      icon.className = 'je-msym-rounded';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = `chevron_${dir}`;
      btn.appendChild(icon);
      btn.addEventListener('click', () => {
        scroller.scrollBy({ left: (dir === 'left' ? -1 : 1) * scroller.clientWidth * 0.8, behavior: 'smooth' });
      });
      section.appendChild(btn);
      return btn;
    };
    const left = makeButton('left');
    const right = makeButton('right');

    const update = () => {
      const canLeft = scroller.scrollLeft > 4;
      const canRight = scroller.scrollLeft < scroller.scrollWidth - scroller.clientWidth - 4;
      scroller.classList.toggle('je-fade-l', canLeft);
      scroller.classList.toggle('je-fade-r', canRight);
      left.classList.toggle('show', canLeft);
      right.classList.toggle('show', canRight);
      // Centre the arrows on the card images rather than the whole row, which
      // also includes the title and rating lines below them.
      const items = scroller.firstElementChild;
      const image = scroller.querySelector('.cardScalable');
      if (items && image) {
        const mid = scroller.offsetTop + items.offsetTop + image.offsetTop + image.offsetHeight / 2;
        left.style.top = right.style.top = `${Math.round(mid - 22)}px`;
      }
    };
    scroller.addEventListener('scroll', update, { passive: true });
    if (window.ResizeObserver) {
      // Cards arrive after the row is built, so watch the content size too.
      const observer = new ResizeObserver(update);
      observer.observe(scroller);
      if (scroller.firstElementChild) observer.observe(scroller.firstElementChild);
    }
    requestAnimationFrame(update);
  }

  /**
   * Builds a horizontal media row section, mirroring the layout used for the
   * Jellyseerr search-results row (see jellyseerr/ui/ui-results.js
   * createJellyseerrSection).
   * @param {string} title - Section heading text.
   * @param {Array} results - Array of Seerr search-result-shaped items.
   * @param {string} [viewAllKey] - Category key for a "View All" link, if any.
   * @returns {HTMLElement}
   */
  function createMediaRow(title, results, viewAllKey) {
    const section = document.createElement('div');
    section.className = 'verticalSection emby-scroller-container je-recommendations-section';

    if (viewAllKey) {
      const headingLink = document.createElement('a', 'emby-linkbutton');
      // href is intentionally "#", not a real path: emby-linkbutton performs
      // its own internal SPA navigation using the href directly, independent
      // of preventDefault() in our click handler below - a real path here
      // (e.g. "#/recommendations?category=...") gets navigated to for real
      // and 404s against jellyfin-web's React router. Same "#" placeholder
      // pattern the Seerr UI already uses for its own JS-only-handled card links.
      headingLink.href = '#';
      headingLink.className = 'more button-flat button-flat-mini sectionTitleTextButton emby-button je-pad-left je-pad-right';

      const heading = document.createElement('h2');
      heading.className = 'sectionTitle sectionTitle-cards';
      heading.textContent = title;
      headingLink.appendChild(heading);

      const chevron = document.createElement('span');
      chevron.className = 'material-icons chevron_right';
      chevron.setAttribute('aria-hidden', 'true');
      headingLink.appendChild(chevron);

      headingLink.addEventListener('click', (e) => {
        e.preventDefault();
        showCategoryPage(viewAllKey);
      });

      section.appendChild(headingLink);
    } else {
      const heading = document.createElement('h2');
      heading.className = 'sectionTitle sectionTitle-cards focuscontainer-x je-pad-left je-pad-right';
      heading.textContent = title;
      section.appendChild(heading);
    }

    const scrollerContainer = document.createElement('div', 'emby-scroller');
    scrollerContainer.className = 'padded-top-focusscale padded-bottom-focusscale emby-scroller';
    scrollerContainer.dataset.horizontal = "true";
    scrollerContainer.dataset.centerfocus = "card";

    const itemsContainer = document.createElement('div', 'emby-itemscontainer');
    itemsContainer.className = 'focuscontainer-x itemsContainer scrollSlider je-pad-left je-pad-right';

    itemsContainer.appendChild(JE.discoveryFilter.createCardsFragment(results, { cardClass: 'overflowPortraitCard' }));

    scrollerContainer.appendChild(itemsContainer);
    section.appendChild(scrollerContainer);
    enableRowScroll(section, scrollerContainer);
    return section;
  }

  /**
   * Prevents a mouse drag from activating a category tile on release.
   * @param {HTMLElement} scroller
   */
  function preventTileDragClicks(scroller) {
    let pointer = null;
    let dragged = false;
    const moved = e => Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) > 8;

    scroller.addEventListener('pointerdown', e => {
      pointer = e.pointerType === 'mouse' && e.button === 0
        ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
      dragged = false;
    }, true);
    scroller.addEventListener('pointermove', e => {
      if (pointer && e.pointerId === pointer.id && moved(e)) dragged = true;
    }, true);
    scroller.addEventListener('pointercancel', () => { pointer = null; }, true);
    scroller.addEventListener('click', e => {
      const suppress = e.detail > 0 && pointer && (dragged || moved(e));
      pointer = null;
      if (!suppress) return;
      e.preventDefault();
      // Capture runs before the tile's category navigation handler.
      e.stopImmediatePropagation();
    }, true);
  }

  /**
   * On the TV layout, makes a category tile a remote stop, opened by OK as by a click. Jellyfin's remote
   * navigation only lands on links, buttons, form fields and `.focusable`; `show-focus` gives the tile
   * Jellyfin's own card focus ring, as Jellyfin's cards have on a TV.
   * @param {HTMLElement} tile - The tile's `.card`
   * @param {() => void} open - Opens the tile's category page
   */
  function makeTileFocusable(tile, open) {
    if (!JE.core.ui.isTvLayout()) return;
    tile.classList.add('focusable', 'show-focus');
    tile.tabIndex = 0;
    tile.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      open();
    });
  }

  /**
   * Builds a horizontal row of studio/network tiles that link into the
   * category page for that studio or network. Renders the entry's TMDB logo
   * (matching Seerr's own Studios/Networks rows), falling back to a plain
   * text tile if the image fails to load.
   * @param {string} title
   * @param {Array<{name: string, id: number, logo?: string}>} items
   * @param {'studio'|'network'} kind
   * @returns {HTMLElement}
   */
  function createTileRow(title, items, kind) {
    const section = document.createElement('div');
    section.className = 'verticalSection emby-scroller-container je-recommendations-section';

    const heading = document.createElement('h2');
    heading.className = 'sectionTitle sectionTitle-cards focuscontainer-x je-pad-left je-pad-right';
    heading.textContent = title;
    section.appendChild(heading);

    const scrollerContainer = document.createElement('div', 'emby-scroller');
    scrollerContainer.className = 'padded-top-focusscale padded-bottom-focusscale emby-scroller';
    scrollerContainer.dataset.horizontal = "true";
    scrollerContainer.dataset.centerfocus = "card";
    preventTileDragClicks(scrollerContainer);

    const itemsContainer = document.createElement('div', 'emby-itemscontainer');
    itemsContainer.className = 'focuscontainer-x itemsContainer scrollSlider je-pad-left je-pad-right';

    items.forEach(item => {
      const tile = document.createElement('div');
      tile.className = 'card overflowBackdropCard card-hoverable card-withuserdata je-recommendations-tile';
      tile.innerHTML = `
        <div class="cardBox cardBox-bottompadded">
          <div class="cardScalable">
            <div class="cardPadder cardPadder-overflowBackdrop"></div>
            <div class="cardImageContainer cardContent je-tile-image">
              <span class="je-tile-fallback-text">${escapeHtml(item.name)}</span>
            </div>
            <div class="cardOverlayContainer" data-action="link"></div>
          </div>
        </div>`;

      // Mirrors createJellyseerrCard's click wiring exactly: the overlay is
      // disabled (pointer-events:none, no data-action) so Jellyfin's own
      // emby-itemscontainer click delegation leaves it alone, and the actual
      // click handler lives on the image layer underneath instead.
      const overlayContainer = tile.querySelector('.cardOverlayContainer');
      overlayContainer.removeAttribute('data-action');
      overlayContainer.style.pointerEvents = 'none';

      const imageContainer = tile.querySelector('.je-tile-image');
      imageContainer.style.backgroundColor = '#fff';
      imageContainer.style.cursor = 'pointer';
      const open = () => showCategoryPage(`${kind}-${item.id}`);
      imageContainer.addEventListener('click', open);
      makeTileFocusable(tile, open);

      if (item.logo) {
        const fallbackText = imageContainer.querySelector('.je-tile-fallback-text');
        const img = document.createElement('img');
        img.src = `https://image.tmdb.org/t/p/w300${item.logo}`;
        img.alt = item.name;
        img.className = 'je-tile-logo';
        img.loading = 'lazy';
        img.style.cssText = 'width: auto; height: auto; max-width: 90%; max-height: 90%; object-fit: contain;';
        img.onerror = () => { imageContainer.replaceChildren(fallbackText); };
        imageContainer.replaceChildren(img);
      }

      itemsContainer.appendChild(tile);
    });

    scrollerContainer.appendChild(itemsContainer);
    section.appendChild(scrollerContainer);
    enableRowScroll(section, scrollerContainer);
    return section;
  }

  // Tile color by genre name, shared across movie/TV since names overlap.
  const GENRE_COLORS = {
    'Action': '#b91c1ccc',
    'Action & Adventure': '#b91c1ccc',
    'Adventure': '#7c3aedcc',
    'Animation': '#0891b2cc',
    'Comedy': '#d97706cc',
    'Crime': '#1d4ed8cc',
    'Documentary': '#059669cc',
    'Drama': '#db2777cc',
    'Family': '#65a30dcc',
    'Fantasy': '#9333eacc',
    'History': '#78716ccc',
    'Horror': '#27272acc',
    'Kids': '#f59e0bcc',
    'Music': '#e11d48cc',
    'Mystery': '#4c1d95cc',
    'News': '#334155cc',
    'Reality': '#c026d3cc',
    'Romance': '#ec4899cc',
    'Sci-Fi & Fantasy': '#2563ebcc',
    'Science Fiction': '#2563ebcc',
    'Soap': '#db2777cc',
    'Talk': '#0d9488cc',
    'Thriller': '#7f1d1dcc',
    'TV Movie': '#6b7280cc',
    'War': '#57534ecc',
    'War & Politics': '#57534ecc',
    'Western': '#b45309cc',
  };
  const GENRE_COLOR_FALLBACK = '#4338ca';

  /**
   * Builds a horizontal row of genre tiles - a color-tinted TMDB backdrop
   * with the genre name overlaid - linking into the category page for that
   * genre.
   * @param {string} title
   * @param {Array<{id: number, name: string, backdrops: string[]}>} genres
   * @param {'movie'|'tv'} mediaType
   * @returns {HTMLElement}
   */
  function createGenreTileRow(title, genres, mediaType) {
    const section = document.createElement('div');
    section.className = 'verticalSection emby-scroller-container je-recommendations-section';

    const heading = document.createElement('h2');
    heading.className = 'sectionTitle sectionTitle-cards focuscontainer-x je-pad-left je-pad-right';
    heading.textContent = title;
    section.appendChild(heading);

    const scrollerContainer = document.createElement('div', 'emby-scroller');
    scrollerContainer.className = 'padded-top-focusscale padded-bottom-focusscale emby-scroller';
    scrollerContainer.dataset.horizontal = "true";
    scrollerContainer.dataset.centerfocus = "card";
    preventTileDragClicks(scrollerContainer);

    const itemsContainer = document.createElement('div', 'emby-itemscontainer');
    itemsContainer.className = 'focuscontainer-x itemsContainer scrollSlider je-pad-left je-pad-right';

    // Avoid picking the same backdrop for two tiles in this row.
    const usedBackdrops = new Set();

    genres.forEach(genre => {
      const backdropList = genre.backdrops || [];
      const backdrop = backdropList.find(b => !usedBackdrops.has(b)) || backdropList[0];
      if (backdrop) usedBackdrops.add(backdrop);

      const color = GENRE_COLORS[genre.name] || GENRE_COLOR_FALLBACK;

      const tile = document.createElement('div');
      tile.className = 'card overflowBackdropCard card-hoverable card-withuserdata je-recommendations-tile';
      tile.innerHTML = `
        <div class="cardBox cardBox-bottompadded">
          <div class="cardScalable">
            <div class="cardPadder cardPadder-overflowBackdrop"></div>
            <div class="cardImageContainer cardContent je-genre-tile-image" style="background-color: ${color};">
              ${backdrop ? `<img class="je-genre-tile-backdrop" src="https://image.tmdb.org/t/p/w500${backdrop}" alt="" loading="lazy" onerror="this.remove()">` : ''}
              <span class="je-genre-tile-title">${escapeHtml(genre.name)}</span>
            </div>
            <div class="cardOverlayContainer" data-action="link"></div>
          </div>
        </div>`;

      // Mirrors createTileRow's click wiring: overlay disabled so Jellyfin's
      // own emby-itemscontainer click delegation leaves it alone, the actual
      // click handler lives on the image layer underneath instead.
      const overlayContainer = tile.querySelector('.cardOverlayContainer');
      overlayContainer.removeAttribute('data-action');
      overlayContainer.style.pointerEvents = 'none';

      const imageContainer = tile.querySelector('.je-genre-tile-image');
      imageContainer.style.cursor = 'pointer';
      const open = () => showCategoryPage(`genre-${mediaType}-${genre.id}`);
      imageContainer.addEventListener('click', open);
      makeTileFocusable(tile, open);

      itemsContainer.appendChild(tile);
    });

    scrollerContainer.appendChild(itemsContainer);
    section.appendChild(scrollerContainer);
    enableRowScroll(section, scrollerContainer);
    return section;
  }

  /**
   * The page's filters at the end of its title bar: All | Movies | Series, then the "More from"
   * sections' Filters button with its menu (the line of what is set goes after the bar).
   * @param {HTMLElement} bar - The title bar
   * @param {() => (HTMLElement|null)} place - The page the filters narrow
   * @param {() => void} onChange - Fills the rows again
   * @param {{read: function(): string, apply: function(string): void}} [profiles] - The page's side of the saved filters
   * @returns {HTMLElement[]}
   */
  function toolbarControls(bar, place, onChange, profiles) {
    const filter = JE.discoveryFilter;
    const type = filter.createFilterControl(P.FILTER_MODULE, () => onChange());
    const button = filter.createFiltersButton?.(bar, P.FILTER_MODULE, 'feed', onChange, { place, profiles });
    return button ? [type, button] : [type];
  }

  // Per rendered page: redraws its filters and, when they changed since its rows were filled, fills
  // them again (the filters are the category pages' too, which can change them).
  const syncs = new Map();

  /** After the filters changed elsewhere (a category page): every page shows them, with rows to match. */
  function syncFilters() {
    for (const [container, sync] of [...syncs]) {
      if (container.isConnected) sync(); else syncs.delete(container);
    }
  }

  /**
   * Says that the filters leave the page nothing, with the way back to everything.
   * @param {HTMLElement} box - Where the rows would be
   * @param {() => void} onClear - Takes the filters away and fills the rows again
   */
  function appendNothingMatches(box, onClear) {
    const note = JE.discoverySection?.buildMessageRow?.({
      message: JE.t('discovery_filters_none'),
      actionLabel: JE.t('discovery_filters_clear'),
      onAction: onClear,
    });
    if (!note) return;
    note.classList.add('je-recommendations-empty', 'je-reco-filters-none', 'je-pad-left', 'je-pad-right');
    box.appendChild(note);
  }

  /**
   * Fills the rows box under the page's filters: the rows of the kinds All | Movies | Series shows,
   * each asked with the filters, then the genre, studio and network tiles of those kinds.
   * @param {HTMLElement} box
   * @param {AbortSignal} signal - Ends with the next fill and with the page's render
   * @param {() => void} onClear - Clear filters, from the note when they leave nothing
   */
  async function fillRows(box, signal, onClear) {
    JE.jellyseerrUI?.releasePosters?.(box);
    box.textContent = '';
    const mode = JE.discoveryFilter.getFilterMode(P.FILTER_MODULE);
    const shows = kind => P.shownForType(kind, mode);

    const loading = JE.core.ui.createSkeletonRows([
      ...P.ROWS.filter(row => shows(row.kind)).map(row => JE.t(row.titleKey)),
      ...(shows('movie') ? [JE.t('recommendations_movie_genres')] : []),
      ...(shows('tv') ? [JE.t('recommendations_tv_genres')] : []),
      ...(shows('movie') ? [JE.t('recommendations_studios')] : []),
      ...(shows('tv') ? [JE.t('recommendations_networks')] : []),
    ]);
    loading.className = 'je-pad-left je-pad-right';
    loading.setAttribute('aria-label', JE.t('recommendations_loading'));
    box.appendChild(loading);

    let rows;
    try {
      const [rowsResult, movieGenres, tvGenres] = await Promise.all([
        fetchAllRows(signal),
        fetchGenreSlider('movie'),
        fetchGenreSlider('tv'),
      ]);
      rows = rowsResult;
      P.MOVIE_GENRES = movieGenres || [];
      P.TV_GENRES = tvGenres || [];
    } catch (error) {
      if (error?.name === 'AbortError') return;
      console.error(`${logPrefix} Failed to load rows`, error);
      rows = [];
    }

    if (signal.aborted) return;

    loading.remove();

    const nonEmptyRows = rows.filter(entry => entry.results.length > 0);
    if (nonEmptyRows.length === 0) {
      if (P.isNarrowed()) {
        appendNothingMatches(box, onClear);
        return;
      }
      const empty = document.createElement('div');
      empty.className = 'je-recommendations-empty je-pad-left je-pad-right';
      empty.textContent = JE.t('recommendations_empty');
      box.appendChild(empty);
      return;
    }

    nonEmptyRows.forEach(({ row, results }) => {
      box.appendChild(createMediaRow(JE.t(row.titleKey), results, row.key));
    });

    if (P.MOVIE_GENRES.length && shows('movie')) {
      box.appendChild(createGenreTileRow(JE.t('recommendations_movie_genres'), P.MOVIE_GENRES, 'movie'));
    }
    if (P.TV_GENRES.length && shows('tv')) {
      box.appendChild(createGenreTileRow(JE.t('recommendations_tv_genres'), P.TV_GENRES, 'tv'));
    }

    if (shows('movie')) box.appendChild(createTileRow(JE.t('recommendations_studios'), P.STUDIOS, 'studio'));
    if (shows('tv')) box.appendChild(createTileRow(JE.t('recommendations_networks'), P.NETWORKS, 'network'));
  }

  /**
   * Renders the recommendations content into container: the title bar with the page's filters, then
   * the rows, in a box of their own that fills again whenever the filters change.
   * @param {HTMLElement} container
   */
  async function renderInto(container) {
    if (state.currentAbortController) {
      state.currentAbortController.abort();
    }
    const abortController = new AbortController();
    state.currentAbortController = abortController;

    // Cards leaving the document must be unobserved first (lazy posters).
    JE.jellyseerrUI?.releasePosters?.(container);
    container.textContent = '';

    // Where the address holds the filters (Home's tab, the page of its own), a link, a reload or
    // Back opens the page with what it says.
    if (P.addressHoldsFilters()) JE.discoveryAddress?.adopt?.(P.FILTER_MODULE, null, { withSort: false });

    const bar = document.createElement('div');
    bar.className = 'je-recommendations-title je-reco-header je-pad-left je-pad-right';
    const heading = document.createElement('h1');
    heading.className = 'je-reco-heading';
    const logo = document.createElement('img');
    logo.className = 'je-reco-logo';
    logo.alt = '';
    logo.src = JE.cdn.selfhst('svg/seerr.svg');
    const titleText = document.createElement('span');
    titleText.textContent = JE.t('recommendations_title');
    heading.append(logo, titleText);
    const tools = document.createElement('div');
    tools.className = 'je-reco-tools';
    bar.append(heading, tools);
    container.appendChild(bar);
    if (stopTitleTracking) stopTitleTracking();
    stopTitleTracking = trackStickyBar(bar);

    const rowsBox = document.createElement('div');
    rowsBox.className = 'je-reco-rows';
    container.appendChild(rowsBox);
    // On a TV, Up from the first row goes to its View All link, and from there to the filters: Jellyfin's own
    // navigation picks the header tab instead (from the link, and from any card not under it), which is nearer
    // the middle of the screen than the filters at the end of the title bar.
    rowsBox.addEventListener('keydown', e => {
      if (e.key !== 'ArrowUp' || !JE.core.ui.isTvLayout()) return;
      const first = rowsBox.querySelector('.je-recommendations-section');
      if (!first?.contains(e.target)) return;
      const link = first.querySelector('.sectionTitleTextButton');
      const to = link && link !== e.target ? link : tools.querySelector('.emby-tab-button-active');
      if (!to) return;
      e.preventDefault();
      to.focus();
    });

    let filled = '';
    let rowsController = null;
    const fill = () => {
      filled = P.filterSignature();
      if (rowsController) rowsController.abort();
      const controller = rowsController = new AbortController();
      abortController.signal.addEventListener('abort', () => controller.abort(), { once: true, signal: controller.signal });
      return fillRows(rowsBox, controller.signal, clear);
    };
    const refill = () => {
      fill().catch(error => console.error(`${logPrefix} Failed to filter`, error));
    };
    const address = JE.discoveryAddress;
    // The saved filters: what is set now (no order on this page), and a profile's applied as the address would be.
    const profiles = address ? {
      read: () => address.filterPairs(address.current(P.FILTER_MODULE, null), false).join('&'),
      apply(text) {
        const wanted = address.filtersOf(text, 'feed');
        JE.discoveryFilter.setFilterMode(P.FILTER_MODULE, wanted.mode);
        JE.discoveryFilter.setFilters?.(P.FILTER_MODULE, wanted.selection);
        paintTools();
        changed();
      }
    } : undefined;
    const paintTools = () => {
      tools.replaceChildren(...toolbarControls(bar, () => container, changed, profiles));
    };
    // A change made here: the address says it first (a reload or a link shows the same), then the rows follow.
    function changed() {
      if (P.addressHoldsFilters()) JE.discoveryAddress?.write?.(P.FILTER_MODULE, null, false);
      refill();
    }
    // Clear filters, from the note that they leave nothing: the controls are drawn again with them.
    function clear() {
      const keyed = rowsBox.contains(document.activeElement);
      P.clearFilters();
      paintTools();
      changed();
      // (The note goes with the rows: the keys go to the Filters button, which the bar keeps.)
      if (keyed) tools.querySelector('.jellyseerr-filters-btn')?.focus({ preventScroll: true });
    }
    syncs.set(container, () => {
      paintTools();
      if (P.filterSignature() !== filled) refill();
    });
    abortController.signal.addEventListener('abort', () => {
      syncs.delete(container);
      if (rowsController) rowsController.abort();
    }, { once: true });
    paintTools();
    await fill();
  }

  // --- Custom tab entry point ---

  function renderForCustomTab(el) {
    renderInto(el);
  }

  P.createMediaRow = createMediaRow;
  P.createTileRow = createTileRow;
  P.createGenreTileRow = createGenreTileRow;
  P.renderInto = renderInto;
  P.syncFilters = syncFilters;
  P.renderForCustomTab = renderForCustomTab;
})();
