// /js/elsewhere/elsewhere.js
/**
 * @file Manages the "Jellyfin Elsewhere" feature to find streaming providers.
 */
(function(JE) {
    'use strict';

    /**
     * Initializes the Jellyfin Elsewhere script.
     * It will only run if the server reports TMDB is configured.
     */
    JE.initializeElsewhereScript = function() {
        if (!JE.pluginConfig.ElsewhereEnabled) {
            console.log('🪼 Jellyfin Enhanced: 🎬 Jellyfin Elsewhere: Feature is disabled in plugin settings.');
            return;
        }
        /**
         * The URL the custom branding icon loads from. An uploaded icon wins over the
         * URL setting. Root-relative paths to Jellyfin's own routes (/web/…,
         * /JellyfinEnhanced/…) are resolved through ApiClient so they keep working
         * when Jellyfin runs under a base path such as /jellyfin. Keep in step with
         * resolveElsewhereIconUrl in Configuration/configPage.html.
         * @param {string} configuredUrl - The Custom Branding Icon URL setting.
         * @param {string} uploadVersion - Upload version from public-config; empty when none.
         * @returns {string} The icon URL, or '' for no icon.
         */
        function resolveBrandingIconUrl(configuredUrl, uploadVersion) {
            const api = window.ApiClient;
            const serverUrl = (path, params) => {
                if (!api || typeof api.getUrl !== 'function') return null;
                try {
                    return api.getUrl(path, params);
                } catch (e) {
                    return null;
                }
            };
            if (uploadVersion) {
                const uploaded = serverUrl('/JellyfinEnhanced/ElsewhereBrandingIcon', { v: uploadVersion });
                if (uploaded) return uploaded;
            }
            const url = String(configuredUrl || '').trim();
            if (/^\/(web|JellyfinEnhanced)\//i.test(url)) {
                return serverUrl(url) || url;
            }
            return url;
        }

        // --- Configuration ---
        const TmdbEnabled = !!JE.pluginConfig.TmdbEnabled;
        const DEFAULT_REGION = JE.pluginConfig.DEFAULT_REGION || 'US';
        const DEFAULT_PROVIDERS = JE.pluginConfig.DEFAULT_PROVIDERS ? JE.pluginConfig.DEFAULT_PROVIDERS.replace(/'/g, '').replace(/\n/g, ',').split(',').map(s => s.trim()).filter(s => s) : [];
        const IGNORE_PROVIDERS = JE.pluginConfig.IGNORE_PROVIDERS ? JE.pluginConfig.IGNORE_PROVIDERS.replace(/'/g, '').replace(/\n/g, ',').split(',').map(s => s.trim()).filter(s => s) : [];
        const ELSEWHERE_CUSTOM_BRANDING_TEXT = JE.pluginConfig.ElsewhereCustomBrandingText || '';
        const ELSEWHERE_CUSTOM_BRANDING_IMAGE_URL = resolveBrandingIconUrl(
            JE.pluginConfig.ElsewhereCustomBrandingImageUrl,
            JE.pluginConfig.ElsewhereCustomBrandingIconVersion);
        // Without a TMDB key, provider data comes from Seerr's movie/tv detail
        // (its watchProviders field). Seerr has no per-season providers.
        const UseSeerrProviders = !TmdbEnabled && !!JE.pluginConfig.JellyseerrEnabled;
        const SEASON_PROVIDERS_ADMIN = TmdbEnabled && JE.pluginConfig.ElsewhereSeasonProviders !== false;

        if (!TmdbEnabled && !UseSeerrProviders) {
            console.log('🪼 Jellyfin Enhanced: 🎬 Jellyfin Elsewhere: Neither TMDB nor Seerr is configured, skipping initialization');
            return;
        }

        // Admin option: providers use the user's Seerr "Streaming Region" instead
        // of the Default Region / the user's Elsewhere country.
        const FollowSeerrRegion = !!JE.pluginConfig.ElsewhereUseSeerrRegion && !!JE.pluginConfig.JellyseerrEnabled;
        let seerrRegion = null;
        let savedRegion = ''; // the user's own pick, kept untouched while Seerr's region is in effect
        let userRegion = DEFAULT_REGION;
        let userRegions = []; // Multiple regions for search
        let userServices = []; // Empty by default - will show all services from settings region
        let availableRegions = {};
        let availableProviders = [];
        let userSeasonProviders = true;

        // Safe fallback for helpers.js Stage-3 load-order races.
        const extLink = JE.helpers?.createExternalLink || ((u, o) => {
            const a = document.createElement('a', 'emby-linkbutton');
            a.href = u;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            if (o?.text) a.textContent = o.text;
            if (o?.title) a.title = o.title;
            if (o?.className) a.className += ' ' + o.className;
            return a;
        });

        console.log('🪼 Jellyfin Enhanced: 🎬 Jellyfin Elsewhere starting...');

        // Load regions and providers from GitHub repo
        function loadRegionsAndProviders() {
            fetch(JE.cdn.url('elsewhere-res', 'regions.txt'))
                .then(response => response.ok ? response.text() : Promise.reject())
                .then(text => {
                    const lines = text.trim().split('\n');
                    lines.forEach(line => {
                        if (line.startsWith('#')) return;
                        const [code, name] = line.split('\t');
                        if (code && name) {
                            availableRegions[code] = name;
                        }
                    });
                })
                .catch(() => {
                    // Fallback to hardcoded regions
                    availableRegions = {
                        'US': 'United States', 'GB': 'United Kingdom', 'IN': 'India', 'CA': 'Canada',
                        'DE': 'Germany', 'FR': 'France', 'JP': 'Japan', 'AU': 'Australia',
                        'BR': 'Brazil', 'MX': 'Mexico', 'IE': 'Ireland', 'IT': 'Italy',
                        'ES': 'Spain', 'NL': 'Netherlands', 'SE': 'Sweden', 'NO': 'Norway',
                        'DK': 'Denmark', 'FI': 'Finland'
                    };
                });

                 // Load providers
            fetch(JE.cdn.url('elsewhere-res', 'providers.txt'))
                .then(response => response.ok ? response.text() : Promise.reject())
                .then(text => {
                    availableProviders = text.trim().split('\n')
                        .filter(line => !line.startsWith('#') && line.trim() !== '');
                })
                .catch(() => {
                    availableProviders = [
                        // Fallback to hardcoded providers
                        'Netflix', 'Amazon Prime Video', 'Disney Plus', 'HBO Max',
                        'Hulu', 'Apple TV Plus', 'Paramount Plus', 'Peacock',
                        'JioCinema', 'Disney+ Hotstar', 'ZEE5', 'SonyLIV'
                    ];
                });
        }

        function createMaterialIcon(iconName, size = '18px') {
            const icon = document.createElement('span');
            icon.className = 'material-icons';
            icon.textContent = iconName;
            icon.style.fontSize = size;
            icon.style.lineHeight = '1';
            return icon;
        }

        function createAutocompleteInput(placeholder, options, selectedValues, onSelect) {
            const container = document.createElement('div');
            container.style.cssText = 'position: relative; margin-bottom: 6px;';

            let debounceTimer;
            // Use helpers.debounce if available for consistent behavior
            const debouncedFilter = JE.helpers?.debounce ? JE.helpers.debounce((filterText) => {
                const value = filterText.toLowerCase();
                if (value.length === 0) {
                    dropdown.style.display = 'none';
                    return;
                }
                const filtered = options.filter(option =>
                    option.toLowerCase().includes(value) && !selectedValues.includes(option)
                );
                showDropdown(filtered);
            }, 300) : null;

            const input = document.createElement('input');
            input.type = 'text';
            input.placeholder = placeholder;
            input.style.cssText = `
                width: 100%;
                padding: 10px;
                border: 1px solid #444;
                border-radius: 6px;
                box-sizing: border-box;
                background: #2a2a2a;
                color: #fff;
                font-size: 14px;
            `;

            const dropdown = document.createElement('div');
            dropdown.style.cssText = `
                position: absolute;
                top: 100%;
                left: 0;
                right: 0;
                background: #1a1a1a;
                border: 1px solid #444;
                border-top: none;
                border-radius: 6px;
                max-height: 200px;
                overflow-y: auto;
                display: none;
                z-index: 1000;
            `;

            const selectedContainer = document.createElement('div');
            selectedContainer.style.cssText = `
                display: flex;
                flex-wrap: wrap;
                gap: 6px;
                margin-top: 6px;
            `;

            let selectedIndex = -1;
            let filteredOptions = [];

            function updateSelected() {
                selectedContainer.innerHTML = '';
                selectedValues.forEach(value => {
                    const tag = document.createElement('span');
                    tag.className = 'selected-tag';
                    tag.style.cssText = `
                        background: #0078d4;
                        color: white;
                        padding: 4px 10px;
                        border-radius: 16px;
                        font-size: 12px;
                        display: inline-flex;
                        align-items: center;
                        gap: 6px;
                    `;
                    tag.textContent = value;

                    const remove = document.createElement('span');
                    remove.textContent = '×';
                    remove.style.cssText = 'cursor: pointer; font-weight: bold; font-size: 14px;';
                    remove.onclick = () => {
                        const index = selectedValues.indexOf(value);
                        if (index > -1) {
                            selectedValues.splice(index, 1);
                            updateSelected();
                        }
                    };
                    tag.appendChild(remove);
                    selectedContainer.appendChild(tag);
                });
            }

            function showDropdown(options) {
                dropdown.innerHTML = '';
                dropdown.style.display = 'block';
                filteredOptions = options;
                selectedIndex = -1;

                options.forEach((option, index) => {
                    const item = document.createElement('div');
                    item.textContent = option;
                    item.style.cssText = `
                        padding: 10px;
                        cursor: pointer;
                        border-bottom: 1px solid #333;
                        color: #fff;
                        font-size: 14px;
                    `;
                    item.dataset.index = index;

                    item.onmouseenter = () => {
                        clearSelection();
                        item.style.background = '#333';
                        selectedIndex = index;
                    };

                    item.onmouseleave = () => {
                        item.style.background = '#1a1a1a';
                    };

                    item.onclick = () => selectOption(option);
                    dropdown.appendChild(item);
                });
            }

            function clearSelection() {
                dropdown.querySelectorAll('div').forEach(item => {
                    item.style.background = '#1a1a1a';
                });
            }

            function updateSelection() {
                clearSelection();
                if (selectedIndex >= 0 && selectedIndex < filteredOptions.length) {
                    const item = dropdown.querySelector(`[data-index="${selectedIndex}"]`);
                    if (item) {
                        item.style.background = '#333';
                        item.scrollIntoView({ block: 'nearest' });
                    }
                }
            }

            function selectOption(option) {
                if (!selectedValues.includes(option)) {
                    selectedValues.push(option);
                    updateSelected();
                    onSelect(selectedValues);
                }
                input.value = '';
                dropdown.style.display = 'none';
                selectedIndex = -1;
            }

            input.oninput = () => {
                if (debouncedFilter) {
                    debouncedFilter(input.value);
                } else {
                    // Fallback to manual debounce if helpers not available
                    clearTimeout(debounceTimer);
                    debounceTimer = setTimeout(() => {
                        const value = input.value.toLowerCase();
                        if (value.length === 0) {
                            dropdown.style.display = 'none';
                            return;
                        }
                        const filtered = options.filter(option =>
                            option.toLowerCase().includes(value) && !selectedValues.includes(option)
                        );
                        showDropdown(filtered);
                    }, 300);
                }
            };

            input.onkeydown = (e) => {
                if (dropdown.style.display === 'none') return;

                switch (e.key) {
                    case 'ArrowDown':
                        e.preventDefault();
                        selectedIndex = Math.min(selectedIndex + 1, filteredOptions.length - 1);
                        updateSelection();
                        break;
                    case 'ArrowUp':
                        e.preventDefault();
                        selectedIndex = Math.max(selectedIndex - 1, -1);
                        updateSelection();
                        break;
                    case 'Enter':
                        e.preventDefault();
                        if (selectedIndex >= 0 && selectedIndex < filteredOptions.length) {
                            selectOption(filteredOptions[selectedIndex]);
                        }
                        break;
                    case 'Escape':
                        dropdown.style.display = 'none';
                        selectedIndex = -1;
                        break;
                }
            };

            input.onblur = (e) => {
                // Delay hiding to allow clicks on dropdown items
                setTimeout(() => {
                    if (!dropdown.contains(document.activeElement)) {
                        dropdown.style.display = 'none';
                    }
                }, 200);
            };

            container.appendChild(input);
            container.appendChild(dropdown);
            container.appendChild(selectedContainer);

            updateSelected();
            return container;
        }
        // Create settings modal
        function createSettingsModal() {
            const modal = document.createElement('div');
            modal.id = 'streaming-settings-modal';
            modal.style.cssText = `
                position: fixed;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                background: rgba(0,0,0,0.85);
                display: none;
                z-index: 10000;
                align-items: center;
                justify-content: center;
            `;

            const content = document.createElement('div');
            content.style.cssText = `
                background: #181818;
                padding: 20px;
                border-radius: 8px;
                max-width: 500px;
                width: 90%;
                max-height: 80vh;
                overflow-y: auto;
                color: #fff;
                border: 1px solid #333;
                box-shadow: 0 8px 32px rgba(0,0,0,0.5);
            `;

            content.innerHTML = `
                <h3 style="margin-top: 0; margin-bottom: 16px; color: #fff; font-size: 18px; font-weight: bolder;">${JE.t('elsewhere_settings_title')}</h3>

                <div style="margin-bottom: 16px;">
                    <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px;">
                        <label style="font-weight: 600; color: #ccc;">${JE.t('elsewhere_settings_country')}</label>
                        <button type="button" id="reset-region-btn" title="Reset to plugin default" style="display: flex; align-items: center; justify-content: center; background: transparent; border: none; color: #999; cursor: pointer; padding: 2px; border-radius: 4px;"></button>
                    </div>
                    <div id="seerr-region-note" style="display: none; margin-bottom: 6px; font-size: 12px; color: #999;"></div>
                    <select id="region-select" style="width: 100%; padding: 12px; border: 1px solid #444; border-radius: 6px; background: #2a2a2a; color: #fff; font-size: 14px;">
                        ${Object.entries(availableRegions).map(([code, name]) =>
                            `<option value="${code}" ${code === userRegion ? 'selected' : ''}>${name}</option>`
                        ).join('')}
                    </select>
                </div>

                <div style="margin-bottom: 16px;">
                    <label style="display: block; margin-bottom: 5px; font-weight: 600; color: #ccc;">${JE.t('elsewhere_settings_other_countries')}</label>
                    <div id="regions-autocomplete"></div>
                </div>

               <div style="margin-bottom: 16px;">
                    <label style="display: block; margin-bottom: 6px; font-weight: 600; color: #ccc;">${JE.t('elsewhere_settings_providers')}</label>
                    <div id="services-autocomplete"></div>
                </div>

                ${SEASON_PROVIDERS_ADMIN ? `
                <label style="display: flex; align-items: center; gap: 8px; margin-bottom: 16px; color: #ccc; cursor: pointer;">
                    <input type="checkbox" id="season-providers-checkbox" ${userSeasonProviders ? 'checked' : ''} style="width: 16px; height: 16px; cursor: pointer;">
                    <span>${JE.t('elsewhere_settings_season_providers')}</span>
                </label>` : ''}

                <div style="display: flex; gap: 12px; justify-content: flex-end;">
                    <button id="cancel-settings" style="padding: 10px 18px; border: 1px solid #444; background: #2a2a2a; color: #fff; border-radius: 6px; cursor: pointer; font-size: 14px;">${JE.t('elsewhere_settings_cancel')}</button>
                    <button id="save-settings" style="padding: 10px 18px; border: none; background: #0078d4; color: white; border-radius: 6px; cursor: pointer; font-size: 14px;">${JE.t('elsewhere_settings_save')}</button>
                </div>
            `;

            modal.appendChild(content);
            document.body.appendChild(modal);

            // Reset the region dropdown to the admin-configured default when the reset button is clicked
            const resetRegionBtn = content.querySelector('#reset-region-btn');
            resetRegionBtn.appendChild(createMaterialIcon('restart_alt', '16px'));
            resetRegionBtn.onmouseenter = () => { resetRegionBtn.style.color = '#fff'; };
            resetRegionBtn.onmouseleave = () => { resetRegionBtn.style.color = '#999'; };
            resetRegionBtn.onclick = () => {
                document.getElementById('region-select').value = DEFAULT_REGION;
            };

            // Add autocomplete for regions
            const regionsContainer = content.querySelector('#regions-autocomplete');
            const regionOptions = Object.entries(availableRegions).map(([code, name]) => `${name} (${code})`);
            const regionsAutocomplete = createAutocompleteInput(
                JE.t('elsewhere_settings_add_countries_placeholder'),
                regionOptions,
                userRegions.map(code => `${availableRegions[code] || code} (${code})`),
                (selected) => {}
            );
            regionsContainer.appendChild(regionsAutocomplete);

            // Add autocomplete for services
            const servicesContainer = content.querySelector('#services-autocomplete');
            const servicesAutocomplete = createAutocompleteInput(
                JE.t('elsewhere_settings_add_providers_placeholder'),
                availableProviders,
                userServices.slice(),
                (selected) => {}
            );
            servicesContainer.appendChild(servicesAutocomplete);

            document.getElementById('cancel-settings').onclick = () => {
                modal.style.display = 'none';
            };

            document.getElementById('save-settings').onclick = () => {
                if (!(FollowSeerrRegion && seerrRegion)) userRegion = document.getElementById('region-select').value;

                // Get selected regions from autocomplete
                const selectedRegions = [];
                regionsContainer.querySelectorAll('.selected-tag').forEach(tag => {
                    const text = tag.textContent.replace('×', '').trim();
                    const match = text.match(/\(([A-Z]{2})\)$/);
                    if (match) {
                        selectedRegions.push(match[1]);
                    }
                });
                userRegions = selectedRegions;

                // Get selected services from autocomplete
                const selectedServices = [];
                servicesContainer.querySelectorAll('.selected-tag').forEach(tag => {
                    selectedServices.push(tag.textContent.replace('×', '').trim());
                });
                userServices = selectedServices;

                const seasonCheckbox = document.getElementById('season-providers-checkbox');
                if (seasonCheckbox) userSeasonProviders = seasonCheckbox.checked;

                modal.style.display = 'none';

                const elsewhereSettings = {
                    Region: (FollowSeerrRegion && seerrRegion) ? savedRegion : userRegion,
                    Regions: userRegions,
                    Services: userServices,
                    SeasonProviders: userSeasonProviders
                };
                const regionChanged = (JE.userConfig.elsewhere?.Region || '') !== elsewhereSettings.Region;
                // Release dates and More Info read the saved country from here.
                JE.userConfig.elsewhere = elsewhereSettings;
                JE.saveUserSettings('elsewhere.json', elsewhereSettings);
                if (regionChanged) window.dispatchEvent(new CustomEvent('je:elsewhere-region-changed'));
            };

            // Close on backdrop click
            modal.onclick = (e) => {
                if (e.target === modal) {
                    modal.style.display = 'none';
                }
            };
        }

        // Load saved settings
        function loadSettings() {
            const settings = JE.userConfig.elsewhere || {};
            savedRegion = settings.Region || '';
            userRegion = (FollowSeerrRegion && seerrRegion) || savedRegion || DEFAULT_REGION;
            userRegions = settings.Regions || [];
            userServices = settings.Services || [];
            userSeasonProviders = settings.SeasonProviders !== false;
            const seasonCheckbox = document.getElementById('season-providers-checkbox');
            if (seasonCheckbox) seasonCheckbox.checked = userSeasonProviders;
        }

        // This closure survives an SPA logout/login, so re-read the incoming
        // user's saved regions/services once their config has been reloaded —
        // otherwise user B keeps browsing with user A's Elsewhere preferences.
        document.addEventListener('je:user-data-loaded', () => {
            loadSettings();
            refreshSeerrRegion();
        });

        // Following Seerr: the country comes from the user's Seerr "Streaming
        // Region", so the picker is locked and says so. A failure keeps the
        // saved/default region.
        // True once Seerr's streaming region is the one in effect (option on and region known).
        function followingSeerrRegion() { return FollowSeerrRegion && !!seerrRegion; }

        function updateSeerrRegionNote() {
            const note = document.getElementById('seerr-region-note');
            const select = document.getElementById('region-select');
            const active = FollowSeerrRegion && !!seerrRegion;
            if (select) select.disabled = active;
            // "Other Countries" is ignored while Seerr's region is in effect.
            const others = document.getElementById('regions-autocomplete');
            if (others?.parentElement) others.parentElement.style.display = active ? 'none' : '';
            if (!note) return;
            if (!active) {
                note.style.display = 'none';
                return;
            }
            note.textContent = JE.t('elsewhere_settings_seerr_region', { region: availableRegions[seerrRegion] || seerrRegion });
            note.style.display = '';
        }

        async function refreshSeerrRegion() {
            if (!FollowSeerrRegion) return;
            try {
                const data = await JE.core.api.fetch(ApiClient.getUrl('/JellyfinEnhanced/jellyseerr/streaming-region'));
                seerrRegion = /^[A-Z]{2}$/.test(data?.region || '') ? data.region : null;
            } catch (e) {
                seerrRegion = null;
            }
            loadSettings();
            const select = document.getElementById('region-select');
            if (select) select.value = userRegion;
            updateSeerrRegionNote();
        }

        function createServiceBadge(service, tmdbId, mediaType) {
            const badge = document.createElement('div');
            badge.style.cssText = `
                display: inline-flex;
                align-items: center;
                padding: 6px 10px;
                margin: 3px 5px 3px 0;
                border-radius: 8px;
                font-size: 13px;
                font-weight: 500;
                color: #fff;
                white-space: nowrap;
                transition: all 500ms ease;
                background: rgba(255, 255, 255, 0.1);
                border: 1px solid rgba(255, 255, 255, 0.2);
                backdrop-filter: blur(10px);
            `;

            const logo = document.createElement('img');
            logo.src = `https://image.tmdb.org/t/p/w92${service.logo_path}`;
            logo.alt = service.provider_name;
            logo.style.cssText = `
                width: 20px;
                height: 20px;
                margin-right: 8px;
                object-fit: contain;
                border-radius: 4px;
            `;

            logo.onerror = () => logo.style.display = 'none';
            badge.appendChild(logo);

            const text = document.createElement('span');
            text.textContent = service.provider_name;
            badge.appendChild(text);

            // Hover effects
            badge.onmouseenter = () => {
                badge.style.transform = 'translateY(-2px)';
                badge.style.background = 'rgba(255, 255, 255, 0.2)';
                badge.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.3)';
            };

            badge.onmouseleave = () => {
                badge.style.transform = 'translateY(0)';
                badge.style.background = 'rgba(255, 255, 255, 0.1)';
                badge.style.boxShadow = 'none';
            };

            return badge;
        }

        // Fetch streaming data. Kept in the core response cache (30 minutes,
        // dropped on a user switch; the same key the Seerr TMDB helper would use)
        // so revisiting a title costs no request — the server keeps it for hours.
        // Seerr returns watchProviders as [{iso_3166_1, link, flatrate:[{id,name,logoPath}]}];
        // reshape to TMDB's {results:{REGION:{link,flatrate:[{provider_name,logo_path}]}}}
        function seerrToTmdbProviders(detail) {
            const conv = list => (list || []).map(p => ({
                provider_id: p.id,
                provider_name: p.name,
                logo_path: p.logoPath,
                display_priority: p.displayPriority
            }));
            const results = {};
            (detail?.watchProviders || []).forEach(r => {
                results[r.iso_3166_1] = {
                    link: r.link,
                    flatrate: conv(r.flatrate),
                    rent: conv(r.rent),
                    buy: conv(r.buy),
                    ads: conv(r.ads)
                };
            });
            return { results };
        }

        function fetchStreamingData(tmdbId, mediaType, callback) {
            if (UseSeerrProviders) {
                const seerrUrl = ApiClient.getUrl(`/JellyfinEnhanced/jellyseerr/${mediaType}/${tmdbId}`);
                JE.core.api.fetch(seerrUrl, { cacheKey: `seerr-providers:${mediaType}:${tmdbId}` })
                    .then(detail => callback(null, seerrToTmdbProviders(detail)))
                    .catch(error => callback(error.message || 'Could not load streaming info from Seerr.'));
                return;
            }
            const path = `/${mediaType}/${tmdbId}/watch/providers`;
            const url = ApiClient.getUrl(`/JellyfinEnhanced/tmdb${path}`);
            JE.core.api.fetch(url, { cacheKey: `tmdb:${path}` })
                .then(data => callback(null, data))
                .catch(error => {
                    let errorMessage;
                    const errorMessageText = error.message || '';

                    // Check 1: Network error (browser couldn't connect)
                    if (error instanceof TypeError && errorMessageText === 'Failed to fetch') {
                        errorMessage = 'TMDB API is unreachable.';

                    // Check 2: JSON parse error — server returned non-JSON with a 200 status
                    // (e.g. a reverse proxy error page, or a Jellyfin middleware intercept)
                    } else if (error instanceof SyntaxError) {
                        errorMessage = 'Received an unexpected response from the server. Check your reverse proxy or Jellyfin configuration.';

                    // Check 3: Invalid API Key error
                    } else if (errorMessageText.includes('401')) {
                        errorMessage = 'Invalid TMDB API Key.';

                    // Check 4: Item not found
                    } else if (errorMessageText.includes('404')) {
                        errorMessage = 'The requested item could not be found on TMDB.';

                    // Check 5: Rate limit error
                    } else if (errorMessageText.includes('429')) {
                        errorMessage = 'Too many requests. Please wait a moment and try again.';

                    // Check 6: TMDB server-side issues (e.g., 500, 502, 503, 504) —
                    // JE.core.api throws Error('HTTP <status>') for non-OK responses
                    } else if (errorMessageText.startsWith('HTTP 5')) {
                        errorMessage = 'The TMDB service is temporarily unavailable. Please try again later.';

                    // Fallback: All other errors
                    } else {
                        errorMessage = errorMessageText || 'An unknown error occurred';
                    }

                    callback(errorMessage);
                });
        }

        // Per-season providers. Only for the default (aired) season order, since TMDB's
        // season numbers would not line up with an alternate Jellyfin order.

        const SEASON_FETCH_CONCURRENCY = 4;
        const seasonProvidersCache = new Map();
        const tmdbSeasonNumbersCache = new Map();

        function isDefaultSeasonOrder(order) {
            const value = (order || '').toString().trim().toLowerCase();
            return value === '' || value === 'aired' || value === 'airdate' || value === 'default';
        }

        function applyProviderFilters(services) {
            let filtered = services || [];

            if (DEFAULT_PROVIDERS.length > 0) {
                filtered = filtered.filter(service => DEFAULT_PROVIDERS.includes(service.provider_name));
            }

            if (IGNORE_PROVIDERS.length > 0) {
                try {
                    const ignorePatterns = IGNORE_PROVIDERS.map(pattern => new RegExp(pattern, 'i'));
                    filtered = filtered.filter(service =>
                        !ignorePatterns.some(regex => regex.test(service.provider_name))
                    );
                } catch (e) {
                    console.error('🪼 Jellyfin Enhanced: 🎬 Jellyfin Elsewhere: Invalid regex in IGNORE_PROVIDERS.', e);
                }
            }

            return filtered;
        }

        function getPageItemId() {
            try {
                return new URLSearchParams(window.location.hash.split('?')[1] || '').get('id');
            } catch {
                return null;
            }
        }

        function fetchSeasonProviders(tmdbId, seasonNumber) {
            const key = `${tmdbId}:${seasonNumber}`;
            if (!seasonProvidersCache.has(key)) {
                const url = ApiClient.getUrl(`/JellyfinEnhanced/tmdb/tv/${tmdbId}/season/${seasonNumber}/watch/providers`);
                seasonProvidersCache.set(key, JE.core.api.fetch(url).catch(() => {
                    seasonProvidersCache.delete(key);
                    return null;
                }));
            }
            return seasonProvidersCache.get(key);
        }

        function fetchTmdbSeasonNumbers(tmdbId) {
            if (!tmdbSeasonNumbersCache.has(tmdbId)) {
                const url = ApiClient.getUrl(`/JellyfinEnhanced/tmdb/tv/${tmdbId}`);
                tmdbSeasonNumbersCache.set(tmdbId, JE.core.api.fetch(url)
                    .then(data => (Array.isArray(data?.seasons)
                        ? new Set(data.seasons.map(season => season.season_number))
                        : null))
                    .catch(() => {
                        tmdbSeasonNumbersCache.delete(tmdbId);
                        return null;
                    }));
            }
            return tmdbSeasonNumbersCache.get(tmdbId);
        }

        async function fetchJellyfinSeasonNumbers(seriesId) {
            const userId = ApiClient.getCurrentUserId();
            const url = ApiClient.getUrl(`Shows/${seriesId}/Seasons`, { userId });
            const result = await JE.core.api.fetch(url);
            return (result?.Items || [])
                .map(season => season.IndexNumber)
                .filter(number => Number.isInteger(number))
                .sort((a, b) => a - b);
        }

        async function resolveSeasonContext(expectedTmdbId) {
            if (!SEASON_PROVIDERS_ADMIN || !userSeasonProviders) return null;

            const itemId = getPageItemId();
            if (!itemId) return null;

            const item = await JE.helpers.getItemCached(itemId);
            if (!item) return null;

            let series;
            let seasonNumber = null;
            if (item.Type === 'Series') {
                series = item;
            } else if (item.Type === 'Season' && item.SeriesId && Number.isInteger(item.IndexNumber)) {
                series = await JE.helpers.getItemCached(item.SeriesId);
                seasonNumber = item.IndexNumber;
            } else {
                return null;
            }

            if (!series || !isDefaultSeasonOrder(series.DisplayOrder)) return null;

            const tmdbId = series.ProviderIds?.Tmdb;
            if (!tmdbId || (expectedTmdbId && String(tmdbId) !== String(expectedTmdbId))) return null;

            return { kind: seasonNumber === null ? 'series' : 'season', seriesId: series.Id, tmdbId: String(tmdbId), seasonNumber };
        }

        async function mapWithLimit(items, limit, mapper) {
            const results = new Array(items.length);
            let next = 0;
            const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
                while (next < items.length) {
                    const index = next++;
                    results[index] = await mapper(items[index]);
                }
            });
            await Promise.all(workers);
            return results;
        }

        function formatSeasonLabel(seasonNumbers) {
            const numbers = seasonNumbers.filter(n => n > 0);
            const parts = [];
            for (let i = 0; i < numbers.length;) {
                let j = i;
                while (j + 1 < numbers.length && numbers[j + 1] === numbers[j] + 1) j++;
                parts.push(j > i ? `${numbers[i]}–${numbers[j]}` : String(numbers[i]));
                i = j + 1;
            }
            const hasSpecials = seasonNumbers.includes(0);

            if (parts.length === 1 && !hasSpecials && numbers.length === 1) {
                return JE.t('elsewhere_season_label', { number: numbers[0] });
            }
            if (parts.length === 0 && hasSpecials) {
                return JE.t('jellyseerr_season_specials');
            }
            if (hasSpecials) parts.push(JE.t('jellyseerr_season_specials'));
            return JE.t('elsewhere_seasons_label', { range: parts.join(', ') });
        }

        async function buildSeasonView(ctx, seriesData) {
            const regionOf = data => data?.results?.[userRegion];
            const seriesServices = applyProviderFilters(regionOf(seriesData)?.flatrate);
            const tmdbSeasons = await fetchTmdbSeasonNumbers(ctx.tmdbId);

            const seasonNumbers = ctx.kind === 'season'
                ? [ctx.seasonNumber]
                : await fetchJellyfinSeasonNumbers(ctx.seriesId);
            if (seasonNumbers.length === 0) return null;

            const entries = await mapWithLimit(seasonNumbers, SEASON_FETCH_CONCURRENCY, async number => {
                const knownToTmdb = !tmdbSeasons || tmdbSeasons.has(number);
                const data = knownToTmdb ? await fetchSeasonProviders(ctx.tmdbId, number) : null;
                const own = applyProviderFilters(regionOf(data)?.flatrate);
                if (own.length > 0) {
                    return { number, services: own, link: regionOf(data)?.link };
                }
                if (number === 0) return null;
                return { number, services: seriesServices, link: undefined };
            });
            const seasons = entries.filter(Boolean);
            if (seasons.length === 0) return null;

            if (ctx.kind === 'season') {
                return { servicesOverride: seasons[0].services, link: seasons[0].link };
            }

            const byProviders = new Map();
            seasons.forEach(season => {
                const key = season.services.map(service => service.provider_id).sort((a, b) => a - b).join(',');
                if (!byProviders.has(key)) byProviders.set(key, { services: season.services, numbers: [] });
                byProviders.get(key).numbers.push(season.number);
            });
            if (byProviders.size <= 1) return null; // every season is on the same providers: no labels

            const groups = [...byProviders.values()]
                .filter(group => group.services.length > 0)
                .map(group => ({ label: formatSeasonLabel(group.numbers), services: group.services }));
            return groups.length > 0 ? { groups } : null;
        }

        // Process streaming data for default region (auto-load)
        function processDefaultRegionData(data, tmdbId, mediaType, seasonView = {}) {
            // userRegion is the effective region: the per-user "Default Search Country"
            // override if the user set one, otherwise the admin's DEFAULT_REGION (see loadSettings).
            const regionData = data.results[userRegion];

            const container = document.createElement('div');
            container.style.cssText = `
                margin: 10px 0;
                padding: 12px;
                background: rgba(0, 0, 0, 0.2);
                border-radius: 8px;
                border: 1px solid rgba(255, 255, 255, 0.1);
                backdrop-filter: blur(10px);
                position: relative;
            `;

            // Create header with title and controls
            const header = document.createElement('div');
            header.style.cssText = `
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 10px;
            `;


            // Check if services are available in default region
            const hasServices = regionData && regionData.flatrate && regionData.flatrate.length > 0;

            // Pre-filter services to check if any will actually be displayed
            let filteredServices = [];
            if (hasServices) {
                filteredServices = applyProviderFilters(regionData.flatrate);
            }

            if (seasonView.servicesOverride) {
                filteredServices = seasonView.servicesOverride;
            }
            const seasonGroups = seasonView.groups || null;
            const linkUrl = seasonView.link || (regionData && regionData.link) || '';

            const hasFilteredServices = !!seasonGroups || filteredServices.length > 0;

            // Create clickable title that links to JustWatch
            const title = extLink(
                (hasFilteredServices && linkUrl) ? linkUrl : '#',
                { title: 'JustWatch' }
            );

            if (hasFilteredServices) {
                title.textContent = JE.t('elsewhere_panel_available_in', { region: availableRegions[userRegion] || userRegion });
            } else if (ELSEWHERE_CUSTOM_BRANDING_TEXT) {
                // Show custom branding when no services are available and custom text is configured
                title.textContent = ELSEWHERE_CUSTOM_BRANDING_TEXT;
                title.classList.add('elsewhere-custom-branding');
                title.style.cursor = 'default';

                // Add custom icon if URL is provided
                if (ELSEWHERE_CUSTOM_BRANDING_IMAGE_URL) {
                    const icon = document.createElement('img');
                    icon.src = ELSEWHERE_CUSTOM_BRANDING_IMAGE_URL;
                    icon.alt = 'Custom Branding';
                    icon.className = 'elsewhere-custom-branding-icon';
                    icon.style.cssText = `
                        width: 24px;
                        height: 24px;
                        object-fit: contain;
                        margin-left: 4px;
                    `;
                    icon.onerror = () => {
                        icon.style.display = 'none';
                        console.warn(JE.pluginConfig.ElsewhereCustomBrandingIconVersion
                            ? `🪼 Jellyfin Enhanced: the uploaded Elsewhere custom branding icon failed to load from "${ELSEWHERE_CUSTOM_BRANDING_IMAGE_URL}". Re-upload it in the plugin settings.`
                            : `🪼 Jellyfin Enhanced: Elsewhere custom branding icon failed to load from "${ELSEWHERE_CUSTOM_BRANDING_IMAGE_URL}". It must be a web address the browser can open, not a server file path.`);
                    };
                    title.appendChild(icon);
                }
            } else {
                // Fallback to default message if no custom text is set
                title.textContent = JE.t('elsewhere_panel_not_available_in', { region: availableRegions[userRegion] || userRegion });
            }

            title.style.cssText = `
                font-weight: 600;
                font-size: 14px;
                text-decoration: none;
                cursor: pointer;
                color: #fff;
                flex: 1;
                text-align: left;
                display: flex;
                align-items: flex-end;
            `;

            // The cssText above replaces every inline style, so centre the
            // custom branding icon against the message after it.
            if (title.querySelector('.elsewhere-custom-branding-icon')) {
                title.style.alignItems = 'center';
                title.style.gap = '8px';
            }

            // Add JustWatch link if available and has filtered services
            if (hasFilteredServices && linkUrl) {
                title.classList.add('elsewhere-link-reset');
                title.href = linkUrl;
                title.style.padding = '0';
                title.style.margin = '0';
            } else if (!hasFilteredServices && ELSEWHERE_CUSTOM_BRANDING_TEXT) {
                // Override cursor style for custom branded content
                title.style.cursor = 'default';
            }

             // Create controls container
            const controls = document.createElement('div');
            controls.style.cssText = `
                display: flex;
                gap: 8px;
                align-items: center;
            `;

            // Search button with Material Icon
            const searchButton = document.createElement('button');
            searchButton.className = 'elsewhere-search-button';
            const searchIcon = createMaterialIcon('search', '16px');
            searchButton.appendChild(searchIcon);
            searchButton.appendChild(document.createTextNode(''));

            searchButton.style.cssText = `
                display: flex;
                align-items: center;
                gap: 6px;
                background: rgba(255, 255, 255, 0.1);
                color: #fff;
                border: 1px solid rgba(255, 255, 255, 0.2);
                padding: 6px 12px;
                border-radius: 4px;
                font-size: 12px;
                font-weight: 500;
                cursor: pointer;
                transition: all 500ms ease;
                opacity: ${!hasFilteredServices && ELSEWHERE_CUSTOM_BRANDING_TEXT ? '0' : '1'};
            `;

            searchButton.onmouseenter = () => {
                searchButton.style.background = 'rgba(255, 255, 255, 0.2)';
            };

            searchButton.onmouseleave = () => {
                searchButton.style.background = 'rgba(255, 255, 255, 0.1)';
            };

            // Settings button with Material Icon
            const settingsButton = document.createElement('button');
            settingsButton.className = 'elsewhere-settings-button';
            const settingsIcon = createMaterialIcon('settings', '16px');
            settingsButton.appendChild(settingsIcon);

            settingsButton.style.cssText = `
                display: flex;
                align-items: center;
                justify-content: center;
                background: rgba(255, 255, 255, 0.1);
                color: #fff;
                border: 1px solid rgba(255, 255, 255, 0.2);
                padding: 6px;
                border-radius: 4px;
                cursor: pointer;
                transition: all 500ms ease;
                width: 28px;
                height: 28px;
                opacity: ${!hasFilteredServices && ELSEWHERE_CUSTOM_BRANDING_TEXT ? '0' : '1'};
            `;

            settingsButton.onmouseenter = () => {
                settingsButton.style.background = 'rgba(255, 255, 255, 0.2)';
            };

            settingsButton.onmouseleave = () => {
                settingsButton.style.background = 'rgba(255, 255, 255, 0.1)';
            };

            settingsButton.onclick = () => {
                const modal = document.getElementById('streaming-settings-modal');
                if (modal) {
                    modal.style.display = 'flex';
                }
            };

            controls.appendChild(searchButton);
            controls.appendChild(settingsButton);
            header.appendChild(title);
            header.appendChild(controls);
            container.appendChild(header);

            // Add hover effect to show/hide buttons when custom branding is enabled
            if (!hasFilteredServices && ELSEWHERE_CUSTOM_BRANDING_TEXT) {
                container.onmouseenter = () => {
                    searchButton.style.opacity = '1';
                    settingsButton.style.opacity = '1';
                };
                container.onmouseleave = () => {
                    searchButton.style.opacity = '0';
                    settingsButton.style.opacity = '0';
                };
            }

            // Show services if they exist after filtering, otherwise show appropriate message
            if (hasServices || hasFilteredServices) {
                if (seasonGroups) {
                    seasonGroups.forEach(group => {
                        const groupLabel = document.createElement('div');
                        groupLabel.textContent = group.label;
                        groupLabel.style.cssText = 'font-size: 12px; font-weight: 600; color: #aaa; margin: 4px 0 2px;';
                        container.appendChild(groupLabel);

                        const groupServices = document.createElement('div');
                        groupServices.style.cssText = 'display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 8px;';
                        group.services.forEach(service => {
                            groupServices.appendChild(createServiceBadge(service, tmdbId, mediaType));
                        });
                        container.appendChild(groupServices);
                    });
                } else if (hasFilteredServices) {
                    // Use the pre-filtered services
                    const servicesContainer = document.createElement('div');
                    servicesContainer.style.cssText = 'display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 12px;';

                    filteredServices.forEach(service => {
                        servicesContainer.appendChild(createServiceBadge(service, tmdbId, mediaType));
                    });

                    container.appendChild(servicesContainer);
                } else if (DEFAULT_PROVIDERS.length > 0) {
                    // Services exist but all were filtered out by user's provider preferences
                    const noServices = document.createElement('div');
                    noServices.textContent = JE.t('elsewhere_panel_no_configured_services');
                    noServices.style.cssText = 'color: #999; font-size: 13px; margin-bottom: 12px;';
                    container.appendChild(noServices);
                }
            }

            // Create manual result container for search results
            const resultContainer = document.createElement('div');
            resultContainer.id = 'streaming-result-container';
            container.appendChild(resultContainer);

            // Add click handler for manual lookup (multiple regions)
            searchButton.onclick = () => {
                searchButton.disabled = true;
                searchButton.innerHTML = '';
                const loadingIcon = createMaterialIcon('refresh', '16px');
                loadingIcon.style.animation = 'spin 1s linear infinite';
                searchButton.appendChild(loadingIcon);
                searchButton.appendChild(document.createTextNode(' ' + JE.t('elsewhere_panel_search_button')));
                searchButton.style.opacity = '0.7';
                resultContainer.innerHTML = '';

                // Add spinning animation
                const style = document.createElement('style');
                style.textContent = `
                    @keyframes spin {
                        0% { transform: rotate(0deg); }
                        100% { transform: rotate(360deg); }
                    }
                `;
                if (!document.querySelector('style[data-jellyfin-elsewhere]')) {
                    style.setAttribute('data-jellyfin-elsewhere', 'true');
                    document.head.appendChild(style);
                }

                fetchStreamingData(tmdbId, mediaType, (error, data) => {
                    searchButton.disabled = false;
                    searchButton.innerHTML = '';
                    const searchIcon = createMaterialIcon('search', '16px');
                    searchButton.appendChild(searchIcon);
                    searchButton.appendChild(document.createTextNode(''));
                    searchButton.style.opacity = '1';

                    if (error) {
                        resultContainer.innerHTML = `<div style="color: #ff6b6b; font-size: 13px; margin-top: 8px;">${JE.t('elsewhere_panel_error', { error })}</div>`;
                        return;
                    }

                    // Show results for multiple regions
                    const regionsToSearch = (!followingSeerrRegion() && userRegions.length > 0) ? userRegions : [userRegion];

                    let hasAnyResults = false;
                    const unavailableRegions = [];

                    regionsToSearch.forEach((region, index) => {
                        const regionData = data.results[region];
                        const hasServices = regionData && regionData.flatrate && regionData.flatrate.length > 0;

                        if (hasServices) {
                            // Filter services based on user preferences
                            let services = regionData.flatrate;
                            if (userServices.length > 0) {
                                services = services.filter(service =>
                                    userServices.includes(service.provider_name)
                                );
                            }

                            if (services.length > 0) {
                                hasAnyResults = true;
                                const regionResult = processRegionData(data, tmdbId, mediaType, region, true);
                                if (regionResult) {
                                    if (index > 0 || unavailableRegions.length > 0) {
                                        regionResult.style.marginTop = '6px';
                                    }
                                    resultContainer.appendChild(regionResult);
                                }
                            } else {
                                unavailableRegions.push(region);
                            }
                        } else {
                            unavailableRegions.push(region);
                        }
                    });

                    // Show unavailable regions first if there are any
                    if (unavailableRegions.length > 0) {
                        const unavailableContainer = createUnavailableRegionsDisplay(unavailableRegions);
                        resultContainer.insertBefore(unavailableContainer, resultContainer.firstChild);
                    }

                    // If no results found anywhere, show a general message
                    if (!hasAnyResults && unavailableRegions.length === 0) {
                        const noServices = document.createElement('div');
                        noServices.style.cssText = 'color: #6c757d; font-size: 13px; margin-top: 8px;';
                        noServices.textContent = JE.t('elsewhere_panel_no_services_in_regions');
                        resultContainer.appendChild(noServices);
                    }
                });
            };

            return container;
        }

        // Create display for unavailable regions
        function createUnavailableRegionsDisplay(unavailableRegions) {
            const container = document.createElement('div');
            container.style.cssText = `
                margin: 0 0 6px 0;
                padding: 12px;
                border-radius: 8px;
                border: 1px solid rgba(139, 19, 19, 0.6);
                background: rgba(139, 19, 19, 0.3);
                backdrop-filter: blur(10px);
                position: relative;
            `;

            // Create header with title and close button
            const header = document.createElement('div');
            header.style.cssText = `
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 0;
            `;

            const title = document.createElement('div');
            const regionNames = unavailableRegions.map(region => availableRegions[region] || region);
            const regionText = regionNames.length === 1 ? regionNames[0] :
                              regionNames.length === 2 ? regionNames.join(' and ') :
                              regionNames.slice(0, -1).join(', ') + ' and ' + regionNames[regionNames.length - 1];

            title.textContent = JE.t('elsewhere_panel_not_available_in_regions', { regions: regionText });
            title.style.cssText = `
                font-weight: 600;
                font-size: 14px;
                color: rgb(255, 20, 20);
                flex: 1;
            `;

            // Create close button
            const closeButton = document.createElement('button');
            const closeIcon = createMaterialIcon('close', '16px');
            closeButton.appendChild(closeIcon);
            closeButton.title = 'Close';
            closeButton.style.cssText = `
                display: flex;
                align-items: center;
                justify-content: center;
                background: rgba(255, 255, 255, 0.1);
                color: #fff;
                border: 1px solid rgba(255, 255, 255, 0.2);
                padding: 6px;
                border-radius: 4px;
                cursor: pointer;
                transition: all 500ms ease;
                width: 28px;
                height: 28px;
            `;

            closeButton.onmouseenter = () => {
                closeButton.style.background = 'rgba(255, 0, 0, 0.2)';
                closeButton.style.borderColor = 'rgba(255, 0, 0, 0.3)';
            };

            closeButton.onmouseleave = () => {
                closeButton.style.background = 'rgba(255, 255, 255, 0.1)';
                closeButton.style.borderColor = 'rgba(255, 255, 255, 0.2)';
            };

            closeButton.onclick = () => {
                container.remove();
            };

            header.appendChild(title);
            header.appendChild(closeButton);
            container.appendChild(header);

            return container;
        }

        // Process streaming data for a specific region
        function processRegionData(data, tmdbId, mediaType, region, showAvailable = false) {
            const regionData = data.results[region];
            if (!regionData || !regionData.flatrate) {
                return null;
            }

            // Filter services based on user preferences
            const services = regionData.flatrate.filter(service =>
                userServices.length === 0 || userServices.includes(service.provider_name)
            );

            // Don't show container if no services match filters
            if (services.length === 0) {
                return null;
            }

            const container = document.createElement('div');
            container.style.cssText = `
                margin: 10px 0 0 0;
                padding: 12px;
                background: rgba(0, 0, 0, 0.3);
                border-radius: 8px;
                border: 1px solid rgba(255, 255, 255, 0.1);
                backdrop-filter: blur(10px);
                position: relative;
            `;

            // Create header with title and close button
            const header = document.createElement('div');
            header.style.cssText = `
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 10px;
            `;

            // Create clickable title that links to JustWatch
            const title = extLink(
                regionData.link || '#',
                { title: 'JustWatch' }
            );
            title.textContent = JE.t('elsewhere_panel_available_in_region', { region: availableRegions[region] || region });
            title.style.cssText = `
                font-weight: 600;
                font-size: 14px;
                text-decoration: none;
                cursor: pointer;
                color: #fff;
                flex: 1;
                text-align: left;
            `;

            // Add JustWatch link if available and enabled
            if (regionData.link) {
                title.classList.add('elsewhere-link-reset');
                title.href = regionData.link;
                title.style.padding = '0';
                title.style.margin = '0';
            }

            // Create close button
            const closeButton = document.createElement('button');
            const closeIcon = createMaterialIcon('close', '16px');
            closeButton.appendChild(closeIcon);
            closeButton.style.cssText = `
                display: flex;
                align-items: center;
                justify-content: center;
                background: rgba(255, 255, 255, 0.1);
                color: #fff;
                border: 1px solid rgba(255, 255, 255, 0.2);
                padding: 6px;
                border-radius: 4px;
                cursor: pointer;
                transition: all 500ms ease;
                width: 28px;
                height: 28px;
            `;

            closeButton.onmouseenter = () => {
                closeButton.style.background = 'rgba(255, 0, 0, 0.2)';
                closeButton.style.borderColor = 'rgba(255, 0, 0, 0.3)';
            };

            closeButton.onmouseleave = () => {
                closeButton.style.background = 'rgba(255, 255, 255, 0.1)';
                closeButton.style.borderColor = 'rgba(255, 255, 255, 0.2)';
            };

            closeButton.onclick = () => {
                container.remove();
            };

            header.appendChild(title);
            header.appendChild(closeButton);
            container.appendChild(header);

            const servicesContainer = document.createElement('div');
            servicesContainer.style.cssText = 'display: flex; flex-wrap: wrap; gap: 3px;';

            services.forEach(service => {
                servicesContainer.appendChild(createServiceBadge(service, tmdbId, mediaType));
            });

            container.appendChild(servicesContainer);

            return container;
        }

        // Auto-load streaming data on page load (default region only)
        function autoLoadStreamingData(tmdbId, mediaType, container) {
            fetchStreamingData(tmdbId, mediaType, async (error, data) => {
                if (error) {
                    const errorDiv = document.createElement('div');
                    errorDiv.style.cssText = 'font-size: 13px; margin-top: 8px; color: #ff6b6b;';
                    errorDiv.textContent = JE.t('elsewhere_panel_error', { error });
                    container.appendChild(errorDiv);
                    return;
                }

                let seasonView = {};
                if (mediaType === 'tv' && SEASON_PROVIDERS_ADMIN && userSeasonProviders) {
                    try {
                        const ctx = await resolveSeasonContext(tmdbId);
                        if (ctx) {
                            seasonView = (await buildSeasonView(ctx, data)) || {};
                        }
                    } catch (e) {
                        console.warn('🪼 Jellyfin Enhanced: 🎬 Jellyfin Elsewhere: Per-season providers unavailable, using series providers.', e);
                    }
                }

                // Show default region results automatically
                const defaultResult = processDefaultRegionData(data, tmdbId, mediaType, seasonView);
                if (defaultResult) {
                    container.appendChild(defaultResult);
                }
            });
        }

        function mountStreamingLookup(section, tmdbId, mediaType) {
            const container = document.createElement('div');
            container.className = 'streaming-lookup-container';
            container.style.cssText = 'margin: 16px 0;';

            // Auto-load streaming data for default region
            autoLoadStreamingData(tmdbId, mediaType, container);

            // Insert after external links or at the end
            const externalLinks = section.querySelector('.itemExternalLinks');
            if (externalLinks) {
                externalLinks.parentNode.insertBefore(container, externalLinks.nextSibling);
            } else {
                section.appendChild(container);
            }
        }

        // Season pages may lack a TMDB link; derive the series' TMDB id from the item instead.
        const seasonFallbackInFlight = new Set();
        function mountSeasonPageFallback(section) {
            if (!SEASON_PROVIDERS_ADMIN || !userSeasonProviders) return;
            if (document.querySelector('.streaming-lookup-container')) return;
            if (section !== document.querySelector('.detailSectionContent')) return;

            const itemId = getPageItemId();
            if (!itemId || seasonFallbackInFlight.has(itemId)) return;
            seasonFallbackInFlight.add(itemId);

            resolveSeasonContext()
                .then(ctx => {
                    if (!ctx || ctx.kind !== 'season') return;
                    if (!section.isConnected || document.querySelector('.streaming-lookup-container')) return;
                    mountStreamingLookup(section, ctx.tmdbId, 'tv');
                })
                .catch(() => { /* not a season page / item unavailable */ })
                .finally(() => seasonFallbackInFlight.delete(itemId));
        }

        // Add buttons to detail pages
        function addStreamingLookup() {
            const detailSections = document.querySelectorAll('.detailSectionContent');

            detailSections.forEach(section => {
                // Skip if already processed
                if (section.querySelector('.streaming-lookup-container')) return;

                // Look for TMDB link to get ID and media type
                const tmdbLinks = section.querySelectorAll('a[href*="themoviedb.org"]');
                if (tmdbLinks.length === 0) {
                    mountSeasonPageFallback(section);
                    return;
                }

                const tmdbLink = tmdbLinks[0];
                const match = tmdbLink.href.match(/themoviedb\.org\/(movie|tv)\/(\d+)/);
                if (!match) return;

                mountStreamingLookup(section, match[2], match[1]);
            });
        }
        // --- Initialization ---
        loadRegionsAndProviders();
        loadSettings();
        refreshSeerrRegion();

        // Use deferred initialization with requestIdleCallback
        if (typeof requestIdleCallback !== 'undefined') {
            requestIdleCallback(() => createSettingsModal(), { timeout: 2000 });
        } else {
            setTimeout(createSettingsModal, 2000);
        }

        // Replace polling with MutationObserver for better performance
        let processingElsewhere = false;
        const scheduleStreamingLookup = () => {
            if (!processingElsewhere) {
                processingElsewhere = true;
                if (typeof requestIdleCallback !== 'undefined') {
                    requestIdleCallback(() => {
                        addStreamingLookup();
                        processingElsewhere = false;
                    }, { timeout: 500 });
                } else {
                    setTimeout(() => {
                        addStreamingLookup();
                        processingElsewhere = false;
                    }, 100);
                }
            }
        };
        // childList-only routes this through the shared body observer (Jellyfin
        // re-renders the detail page's children on navigation); the previous
        // `attributeFilter` made it a dedicated document-wide observer that
        // fired on every hover/focus class change. A cached detail page being
        // re-shown by a class toggle alone is covered by the view-show hook.
        JE.helpers.createObserver('elsewhere', scheduleStreamingLookup, document.body, {
            childList: true,
            subtree: true
        });
        JE.helpers.onViewPage(scheduleStreamingLookup);

        // Initial check
        if (typeof requestIdleCallback !== 'undefined') {
            requestIdleCallback(() => addStreamingLookup(), { timeout: 1000 });
        } else {
            setTimeout(addStreamingLookup, 1000);
        }

        console.log('🪼 Jellyfin Enhanced: 🎬 Jellyfin Elsewhere loaded!');
    };

})(window.JellyfinEnhanced);
