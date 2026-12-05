/** @file Source rating formats, preferences and bundled logo sprites. */
(function(JE) {
    'use strict';
    const IDS = ['community', 'critic', 'imdb', 'tmdb', 'rtCritic', 'rtAudience', 'metacritic', 'letterboxd', 'trakt', 'myAnimeList', 'metacriticUser', 'rogerEbert', 'mdblist'];
    const NAMES = {"imdb": "IMDb", "tmdb": "TMDb", "metacritic": "Metacritic", "letterboxd": "Letterboxd", "trakt": "Trakt", "myAnimeList": "MyAnimeList", "metacriticUser": "Metacritic user", "rogerEbert": "Roger Ebert", "mdblist": "MDBList"};
    const NAME_KEYS = { community: 'rating_source_community', critic: 'rating_source_critic', rtCritic: 'rating_source_rtCritic', rtAudience: 'rating_source_rtAudience' };
    /** Source names: proper nouns are literals, descriptive names are translated. */
    const name = id => Object.hasOwn(NAMES, id) ? NAMES[id] : JE.t(NAME_KEYS[id]);
    const COLORS = { community: '#ffc107', critic: '#ef4135', imdb: '#f5c518', tmdb: '#01b4a4', rtCritic: '#ef4135', rtAudience: '#ffeab0', metacritic: '#ffcc33', letterboxd: '#00e054', trakt: '#ed1c24', myAnimeList: '#2e51a2', metacriticUser: '#00ce7a', rogerEbert: '#e8a33d', mdblist: '#4aa3df' };
    const LOGOS = {"imdb":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 16\"><path fill=\"#f5c518\" d=\"M1 2H23V14H1Z\"/><path fill=\"#151515\" d=\"M3 4H5V12H3ZM7 4H10L11 8L12 4H15V12H13V7L12 12H10L9 7V12H7ZM17 4H20L22 6V10L20 12H17ZM19 6V10H20V6Z\"/></svg>","tmdb":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#01b4a4\" d=\"M1 3H15V7H1ZM9 9H23V13H9Z\"/></svg>","rtCritic":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#ef4135\" d=\"M4 7C1 17 9 23 15 20C23 18 23 7 16 6C12 3 7 3 4 7Z\"/><path fill=\"#48a848\" d=\"M12 8L6 2L11 4L14 0L15 5L21 3L17 8Z\"/></svg>","rtAudience":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#ffeab0\" d=\"M4 9C0 6 3 2 6 4C5 0 10 0 12 3C15 0 20 1 18 5C23 4 25 9 20 11Z\"/><path fill=\"#e64b40\" d=\"M4 10H21L18 23H7ZM8 11L10 21H12L11 11ZM15 11L14 21H16L18 11Z\"/></svg>","metacritic":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#ffcc33\" d=\"M1 1H23V23H1Z\"/><path fill=\"#202020\" d=\"M4 7H7V9C9 6 12 6 14 9C18 5 21 7 21 11V18H18V11C18 9 15 9 15 12V18H12V11C12 9 8 9 8 12V18H4Z\"/></svg>","letterboxd":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#ff8000\" d=\"M0 12A5 5 0 1 0 10 12A5 5 0 1 0 0 12\"/><path fill=\"#00e054\" d=\"M7 12A5 5 0 1 0 17 12A5 5 0 1 0 7 12\"/><path fill=\"#40bcf4\" d=\"M14 12A5 5 0 1 0 24 12A5 5 0 1 0 14 12\"/></svg>","trakt":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#ed1c24\" d=\"M1 12A11 11 0 1 0 23 12A11 11 0 1 0 1 12\"/><path fill=\"#ffffff\" d=\"M4 13L10 7L12 9L6 15ZM8 17L15 10L17 12L10 19ZM13 18L18 13L20 15L15 20Z\"/></svg>","myAnimeList":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#2e51a2\" d=\"M5 1H19A4 4 0 0 1 23 5V19A4 4 0 0 1 19 23H5A4 4 0 0 1 1 19V5A4 4 0 0 1 5 1Z\"/><path fill=\"#ffffff\" d=\"M3.5 16V8H5.6L7.5 11.2L9.4 8H11.5V16H9.8V11L7.5 14.6L5.2 11V16Z\"/><path fill=\"#ffffff\" d=\"M12 16L14.1 8H15.4L17.5 16H15.9L15.6 14.7H13.9L13.6 16ZM14.2 13.4H15.3L14.75 10.8Z\"/><path fill=\"#ffffff\" d=\"M18 8H19.6V14.6H21V16H18Z\"/></svg>","metacriticUser":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#00ce7a\" d=\"M1 12A11 11 0 1 0 23 12A11 11 0 1 0 1 12\"/><path fill=\"#000000\" d=\"M4 12A8 8 0 1 0 20 12A8 8 0 1 0 4 12\"/><path fill=\"#ffffff\" d=\"M7 8.5H9V9.4C10.2 8 12 8 12.8 9.3C14.1 7.7 16.8 8.2 16.8 10.8V16H14.8V11C14.8 9.8 13.3 9.8 13.1 11.2V16H11V11C11 9.9 9.2 9.9 9 11.2V16H7Z\"/></svg>","rogerEbert":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#e8a33d\" d=\"M12 1L15.1 8.6L23 9.2L17 14.4L18.9 22.2L12 18L5.1 22.2L7 14.4L1 9.2L8.9 8.6Z\"/><path fill=\"#fff3c4\" d=\"M12 5L13.4 9.1L17.8 9.4L14.4 12.3L15.5 16.6L12 14.2L8.5 16.6L9.6 12.3L6.2 9.4L10.6 9.1Z\"/></svg>","mdblist":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#f4cf5a\" d=\"M12 1.5L14.3 7.4H20.4L15.5 11L17.4 17L12 13.4L6.6 17L8.5 11L3.6 7.4H9.7Z\"/><path fill=\"#4cbf6a\" d=\"M6 20L7.2 18.8L9.4 21L16.8 13.6L18 14.8L9.4 23.4Z\"/></svg>"};
    /** Keep distinct known source ids, preserving order and intentional empty lists. */
    function normalizeSources(value) {
        return Array.isArray(value) ? [...new Set(value.filter(id => IDS.includes(id)))] : null;
    }
    /** Resolve personal choices; old documents retain their include switches. */
    function settings(user = JE.currentSettings || {}, admin = JE.pluginConfig || {}) {
        const sources = normalizeSources(user.ratingTagsSources);
        const enabled = (key) => typeof user[key] === 'boolean' ? user[key] : admin[key[0].toUpperCase() + key.slice(1)] !== false;
        const minimum = Number(user.ratingTagsMinScore ?? admin.RatingTagsMinScore ?? 0);
        return {
            sources: sources ?? ['critic', 'community'].filter(id => enabled(id === 'community' ? 'ratingTagsShowCommunity' : 'ratingTagsShowCritic')),
            minimum: Number.isFinite(minimum) ? Math.max(0, Math.min(10, minimum)) : 0,
            color: (user.ratingTagsColorByScore ?? admin.RatingTagsColorByScore) === true,
            ...(admin.MdblistRatingsScaleOnPosters === true ? { scales: posterScales(admin) } : {})
        };
    }
    // Poster source id -> MDBList source key, as the item-details ratings row spells it.
    const MDBLIST_KEYS = { imdb: 'imdb', tmdb: 'tmdb', rtCritic: 'tomatoes', rtAudience: 'popcorn', metacritic: 'metacritic', letterboxd: 'letterboxd', trakt: 'trakt', myAnimeList: 'myanimelist', metacriticUser: 'metacriticuser', rogerEbert: 'rogerebert', mdblist: 'master' };
    /**
     * The administrator's MDBList scales, resolved per poster source id. A missing id keeps its poster format
     * (community, critic, and Roger Ebert without its own scale). Same rules as others/mdblist-ratings.js.
     */
    function posterScales(admin) {
        const own = {};
        String(admin.MdblistRatingsSourceScales || '').split(',').forEach(pair => {
            const [key, value] = pair.split(':').map(s => s.trim().toLowerCase());
            if (['100', '10', '5'].includes(value)) own[key] = Number(value);
        });
        const scale = admin.MdblistRatingsScale;
        const max = {};
        for (const [id, key] of Object.entries(MDBLIST_KEYS)) {
            if (own[key]) max[id] = own[key];
            else if (id !== 'rogerEbert') max[id] = scale === 'source' ? maximum(id) : { 10: 10, 5: 5 }[scale] || 100;
        }
        return { max, percent: admin.MdblistRatingsShowPercentSymbol === true };
    }
    /** A native-unit score written on the chosen scale: whole numbers out of 100, else one decimal. */
    function scaledText(id, value, scales) {
        const max = scales.max[id];
        // Rounded so 4.25 stays 4.25 after the trip through the source's native unit.
        const normalized = Math.round(value * 100 / maximum(id) * 1e6) / 1e6;
        return max === 100 ? Math.round(normalized) + (scales.percent ? '%' : '') : (normalized * max / 100).toFixed(1);
    }
    /** Read a native-unit score, accepting cache and batch DTO casing. */
    function valueOf(ratings, id) {
        return ratings?.[id] ?? ratings?.[id[0].toUpperCase() + id.slice(1)] ?? null;
    }
    /** Source-native maximum, used only to compare scores on a common scale. */
    function maximum(id) { return id === 'community' || id === 'imdb' || id === 'myAnimeList' || id === 'metacriticUser' ? 10 : id === 'letterboxd' ? 5 : id === 'rogerEbert' ? 4 : 100; }
    /** Score colour: red below five, amber to green at 7.5, then green. */
    function scoreColor(score) {
        if (score < 5) return '#ef5350';
        if (score >= 7.5) return '#66bb6a';
        const t = (score - 5) / 2.5;
        return '#' + [255 + (102 - 255) * t, 179 + (187 - 179) * t, 0 + 106 * t].map(n => Math.round(n).toString(16).padStart(2, '0')).join('');
    }
    /**
     * A score in the user's locale through the shared media-language core (ASCII where it is absent).
     * @param {string} text
     * @returns {string}
     */
    function localNumber(text) {
        const format = JE.core?.mediaLanguage?.formatNumberText;
        return typeof format === 'function' ? format(text) : String(text);
    }
    /** Build ordered semantic scores before caps/density are applied by the layout controller. */
    function resolve(community, critic, ratings, conf = settings()) {
        return conf.sources.flatMap(id => {
            const raw = id === 'community' ? community : id === 'critic' ? critic : valueOf(ratings, id);
            if (raw === null || raw === undefined || raw === '' || !Number.isFinite(Number(raw))) return [];
            const value = Math.max(0, Math.min(maximum(id), Number(raw)));
            const score = value * 10 / maximum(id);
            if (score < conf.minimum) return [];
            const text = id === 'community' && value === 0 ? '—'
                // In the user's locale (decimal separator and digits), as native posters write it.
                : localNumber(conf.scales?.max[id] ? scaledText(id, value, conf.scales)
                    : maximum(id) <= 10 ? value.toFixed(1)
                    : Math.round(value) + (id === 'metacritic' ? '' : '%'));
            return [{ id, value, text, color: conf.color ? scoreColor(score) : null }];
        });
    }
    // The source's own logo from the plugin's bundled MDBList set (the item-details rating row's logos), served by the
    // plugin itself. Rotten Tomatoes' critic score takes the fresh or rotten splat (60% and over is fresh, as on native posters).
    const LOGO_FILES = { imdb: 'imdb.png', tmdb: 'tmdb.png', trakt: 'trakt.png', letterboxd: 'letterboxd.png', metacritic: 'metacritic.png', rtAudience: 'rottentomatoes_audience.png', myAnimeList: 'myanimelist.png', metacriticUser: 'metacritic_audience.png', rogerEbert: 'rogerebert.png', mdblist: 'master.png' };
    const logoFile = (id, value) => id === 'rtCritic' ? (value < 60 ? 'rottentomatoes_rotten.png' : 'rottentomatoes_fresh.png') : LOGO_FILES[id];
    /** One decorative source logo: the bundled image, or the inline sprite where the plugin's asset route is not available. */
    function logo(id, value) {
        const el = document.createElement('span');
        el.className = 'je-rating-source-logo';
        el.setAttribute('aria-hidden', 'true');
        const file = logoFile(id, value);
        if (file && typeof JE.cdn?.url === 'function') {
            const img = document.createElement('img');
            img.src = JE.cdn.url('mdblist-logos', file);
            img.alt = '';
            img.decoding = 'async';
            el.appendChild(img);
        } else {
            el.innerHTML = LOGOS[id] || '';
        }
        return el;
    }
    /** Render the same chip for posters and the settings hub preview. */
    function chip(fact) {
        const el = document.createElement('div');
        const legacy = fact.id === 'community' ? ' rating-tag-tmdb' : fact.id === 'critic' ? ' rating-tag-critic' : ' rating-tag--source';
        el.className = 'rating-tag' + legacy;
        el.dataset.jeRatingSource = fact.id;
        el.style.setProperty('--je-rating-source-color', COLORS[fact.id]);
        if (fact.color) el.style.color = fact.color;
        el.title = name(fact.id) + ': ' + fact.text;
        el.setAttribute('aria-label', el.title);
        const icon = fact.id === 'community' || fact.id === 'critic' ? document.createElement('span') : logo(fact.id, fact.value);
        if (fact.id === 'community') { icon.className = 'material-icons rating-star-icon'; icon.textContent = 'star'; }
        if (fact.id === 'critic') icon.className = 'rating-tomato-icon ' + (fact.value < 60 ? 'rotten' : 'fresh');
        icon.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.className = 'rating-text';
        text.textContent = fact.text;
        el.append(icon, text);
        return el;
    }
    JE.ratingSources = { name, IDS, COLORS, normalizeSources, settings, resolve, chip, scoreColor };
})(window.JellyfinEnhanced);
