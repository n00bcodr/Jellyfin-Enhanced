// Maintenance mode users, branding uploads and language lists.
// Part of the configuration page script: see Configuration/page/README.md.

        // ── Maintenance mode: user checklist ─────────────────────────────────────

        function loadMaintenanceUsers() {
            ApiClient.ajax({
                type: 'GET',
                url: ApiClient.getUrl('/JellyfinEnhanced/MaintenanceMode/Users'),
                dataType: 'json'
            }).then(function(users) {
                const inner = document.getElementById('je-mm-users-inner');
                if (!inner) return;
                inner.innerHTML = '';

                if (!users || users.length === 0) {
                    const msg = document.createElement('div');
                    msg.style.cssText = 'opacity:0.55;font-size:0.875em;';
                    msg.textContent = 'No non-admin users found.';
                    inner.appendChild(msg);
                    return;
                }

                // Collect any pre-selected IDs stored on the container by loadConfig
                const listEl = document.getElementById('je-mm-user-list');
                let preselect = [];
                try { preselect = JSON.parse(listEl.dataset.preselect || '[]'); } catch (e) {}
                const preselectAll = preselect.length === 0;

                // 3-column grid
                const grid = document.createElement('div');
                grid.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:0.2em 0.75em;';

                users.forEach(function(u) {
                    // Handle both camelCase and PascalCase from the API
                    const uid  = u.id  || u.Id  || '';
                    const uname = u.username || u.Username || uid;

                    const checked = preselectAll || preselect.indexOf(uid) !== -1;

                    const label = document.createElement('label');
                    label.style.cssText = 'display:flex;align-items:center;gap:0.45em;padding:0.3em 0.2em;cursor:pointer;border-radius:4px;min-width:0;';

                    const cb = document.createElement('input');
                    cb.type = 'checkbox';
                    cb.className = 'je-mm-user-cb';
                    cb.value = uid;
                    cb.checked = checked;
                    cb.style.flexShrink = '0';

                    const avatar = document.createElement('span');
                    avatar.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;' +
                        'width:26px;height:26px;border-radius:50%;background:rgba(255,255,255,0.15);' +
                        'font-size:0.7em;font-weight:700;flex-shrink:0;overflow:hidden;';
                    const fallbackLetter = document.createTextNode((uname || '?').charAt(0).toUpperCase());
                    // Users without a profile picture get the letter straight
                    // away instead of an image request that can only 404 (an
                    // older server omits hasImage: try the picture as before).
                    const hasImage = u.hasImage !== undefined ? u.hasImage : u.HasImage;
                    if (hasImage === false) {
                        avatar.appendChild(fallbackLetter);
                    } else {
                        // Try to load the user's actual Jellyfin profile picture
                        const img = document.createElement('img');
                        img.style.cssText = 'width:26px;height:26px;border-radius:50%;object-fit:cover;display:block;';
                        img.src = ApiClient.getUrl('/Users/' + uid + '/Images/Primary', { width: 26 });
                        img.alt = '';
                        img.onerror = function() {
                            this.style.display = 'none';
                            avatar.appendChild(fallbackLetter);
                        };
                        avatar.appendChild(img);
                    }

                    const name = document.createElement('span');
                    name.style.cssText = 'font-size:0.875em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
                    name.textContent = uname;

                    label.appendChild(cb);
                    label.appendChild(avatar);
                    label.appendChild(name);
                    grid.appendChild(label);
                });

                inner.appendChild(grid);
                if (_jeStored && maintenanceUserIds(_jeStored.MaintenanceModeAffectedUsers).length) jeListArrived('MaintenanceModeAffectedUsers');
            }).catch(function() {
                const inner = document.getElementById('je-mm-users-inner');
                if (!inner) return;
                inner.innerHTML = '';
                const msg = document.createElement('div');
                msg.style.cssText = 'opacity:0.55;font-size:0.875em;';
                msg.textContent = 'Failed to load users.';
                inner.appendChild(msg);
            });
        }

        /** Shows the inline warning when the daily window's start and end time are equal. */
        function updateMaintenanceScheduleWarning() {
            const start = document.getElementById('maintenanceScheduleStart').value;
            const end = document.getElementById('maintenanceScheduleEnd').value;
            document.getElementById('mmScheduleSameTimeWarning').style.display = start && start === end ? '' : 'none';
        }

        /**
         * Shows the server's current time under the daily window: the window runs on the server's
         * clock, which in containers is often UTC rather than the admin's time zone.
         */
        function refreshMaintenanceServerTime() {
            ApiClient.ajax({
                type: 'GET',
                url: ApiClient.getUrl('/JellyfinEnhanced/MaintenanceMode/Status'),
                dataType: 'json'
            }).then(function(status) {
                const el = document.getElementById('mmServerTimeHint');
                if (!el || !status || !status.ServerLocalTime) return;
                el.textContent = 'Server time is now ' + status.ServerLocalTime + ' (UTC' + status.ServerUtcOffset + '). Set the window in this time zone.';
            }).catch(function() { /* hint only */ });
        }

        function setupMaintenanceModeControls() {
            ['maintenanceScheduleStart', 'maintenanceScheduleEnd'].forEach(function(id) {
                document.getElementById(id).addEventListener('input', updateMaintenanceScheduleWarning);
            });

            // Show/hide user checklist based on radio selection
            document.querySelectorAll('input[name="maintenanceModeUsers"]').forEach(function(radio) {
                radio.addEventListener('change', function() {
                    const listEl = document.getElementById('je-mm-user-list');
                    if (this.value === 'select') {
                        listEl.style.display = '';
                        loadMaintenanceUsers();
                    } else {
                        listEl.style.display = 'none';
                    }
                });
            });

            // Select All / Deselect All buttons
            document.getElementById('je-mm-select-all').addEventListener('click', function() {
                document.querySelectorAll('.je-mm-user-cb').forEach(function(cb) { cb.checked = true; });
            });
            document.getElementById('je-mm-deselect-all').addEventListener('click', function() {
                document.querySelectorAll('.je-mm-user-cb').forEach(function(cb) { cb.checked = false; });
            });
        }

        // Setup branding file uploads and previews
        async function setupBrandingUploads() {
            const uploadConfigs = [
                { inputId: 'iconTransparentInput', dropZoneId: 'iconTransparentDropZone', statusId: 'iconTransparentStatus', fileName: 'icon-transparent.png', previewId: 'iconTransparentPreview', placeholderId: 'iconTransparentPlaceholder', deleteId: 'iconTransparentDelete', dimensionsId: 'iconTransparentDimensions' },
                { inputId: 'faviconInput', dropZoneId: 'faviconDropZone', statusId: 'faviconStatus', fileName: 'favicon.ico', previewId: 'faviconPreview', placeholderId: 'faviconPlaceholder', deleteId: 'faviconDelete', dimensionsId: 'faviconDimensions' },
                { inputId: 'bannerLightInput', dropZoneId: 'bannerLightDropZone', statusId: 'bannerLightStatus', fileName: 'banner-light.png', previewId: 'bannerLightPreview', placeholderId: 'bannerLightPlaceholder', deleteId: 'bannerLightDelete', dimensionsId: 'bannerLightDimensions' },
                { inputId: 'bannerDarkInput', dropZoneId: 'bannerDarkDropZone', statusId: 'bannerDarkStatus', fileName: 'banner-dark.png', previewId: 'bannerDarkPreview', placeholderId: 'bannerDarkPlaceholder', deleteId: 'bannerDarkDelete', dimensionsId: 'bannerDarkDimensions' },
                { inputId: 'touchiconInput', dropZoneId: 'touchiconDropZone', statusId: 'touchiconStatus', fileName: 'apple-touch-icon.png', previewId: 'touchiconPreview', placeholderId: 'touchiconPlaceholder', deleteId: 'touchiconDelete', dimensionsId: 'touchiconDimensions' },
                { inputId: 'elsewhereIconInput', dropZoneId: 'elsewhereIconDropZone', statusId: 'elsewhereIconStatus', fileName: 'elsewhere-icon.png', previewId: 'elsewhereIconPreview', placeholderId: 'elsewhereIconPlaceholder', deleteId: 'elsewhereIconDelete', dimensionsId: 'elsewhereIconDimensions' }
            ];

            // Which slots have a custom image, in one request, so we don't probe
            // all six individually (and 404 on every empty one).
            let brandingStatus = null;
            try {
                const token = ApiClient.accessToken ? ApiClient.accessToken() : '';
                const statusResponse = await fetch(ApiClient.getUrl('/JellyfinEnhanced/BrandingStatus'), {
                    headers: { 'Authorization': 'MediaBrowser Token="' + token + '"', 'X-MediaBrowser-Token': token }
                });
                if (statusResponse.ok) {
                    brandingStatus = await statusResponse.json();
                }
            } catch (err) {
                brandingStatus = null;
            }

            uploadConfigs.forEach(config => {
                const input = document.getElementById(config.inputId);
                const dropZone = document.getElementById(config.dropZoneId);
                const statusDiv = document.getElementById(config.statusId);
                const deleteButton = document.getElementById(config.deleteId);

                if (!input || !dropZone || !statusDiv) return;

                // Handle file selection
                input.addEventListener('change', (e) => {
                    if (e.target.files.length > 0) {
                        uploadBrandingImage(e.target.files[0], config, statusDiv);
                    }
                });

                // Drag and drop
                dropZone.addEventListener('dragover', (e) => {
                    e.preventDefault();
                    dropZone.style.borderColor = 'var(--primary-accent-color, #00a4dc)';
                    dropZone.style.backgroundColor = 'color-mix(in srgb, var(--primary-accent-color, #00a4dc) 10%, transparent)';
                });

                dropZone.addEventListener('dragleave', (e) => {
                    e.preventDefault();
                    dropZone.style.borderColor = 'color-mix(in srgb, var(--primary-accent-color, #00a4dc) 50%, transparent)';
                    dropZone.style.backgroundColor = 'rgba(255,255,255,0.05)';
                });

                dropZone.addEventListener('drop', (e) => {
                    e.preventDefault();
                    dropZone.style.borderColor = 'color-mix(in srgb, var(--primary-accent-color, #00a4dc) 50%, transparent)';
                    dropZone.style.backgroundColor = 'rgba(255,255,255,0.05)';
                    if (e.dataTransfer.files.length > 0) {
                        uploadBrandingImage(e.dataTransfer.files[0], config, statusDiv);
                    }
                });

                if (deleteButton) {
                    deleteButton.addEventListener('click', (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        deleteBrandingImage(config, statusDiv);
                    });
                }

                // Known-empty slots skip the network probe entirely.
                if (brandingStatus && brandingStatus[config.fileName] === false) {
                    setElsewhereIconUploaded(config, false);
                    const previewImg = document.getElementById(config.previewId);
                    const placeholder = document.getElementById(config.placeholderId);
                    if (previewImg) previewImg.style.display = 'none';
                    if (placeholder) placeholder.style.display = 'block';
                    if (deleteButton) deleteButton.style.display = 'none';
                } else {
                    refreshBrandingPreview(config);
                }
            });
        }

        /**
         * The message from a failed branding request: ASP.NET sends BadRequest(string)
         * as a JSON string, so unwrap it rather than showing quotes and \u escapes.
         * @param {Response} response - The failed fetch response.
         * @returns {Promise<string>} The plain message, or '' when there is none.
         */
        async function brandingErrorText(response) {
            const text = await response.text();
            try {
                const parsed = JSON.parse(text);
                return typeof parsed === 'string' ? parsed : text;
            } catch (e) {
                return text;
            }
        }

        // No template literals here: the dashboard treats ${...} in this page as
        // translation keys, so they render as their source text.
        async function uploadBrandingImage(file, config, statusDiv) {
            // Validate that it's an image file
            if (!file.type || !file.type.startsWith('image/')) {
                statusDiv.textContent = '✗ Only image files allowed';
                statusDiv.style.color = '#ff6b6b';
                return;
            }

            // A slot that lists exact types in its input's accept attribute (the
            // Elsewhere icon) only takes those; dropped files bypass the picker filter.
            const slotInput = document.getElementById(config.inputId);
            const accepted = slotInput && slotInput.accept && slotInput.accept !== 'image/*'
                ? slotInput.accept.split(',').map(t => t.trim().toLowerCase())
                : null;
            if (accepted && accepted.indexOf(file.type.toLowerCase()) === -1) {
                statusDiv.textContent = '✗ Use a PNG, JPG, GIF, WebP or SVG image';
                statusDiv.style.color = '#ff6b6b';
                return;
            }

            const maxFileSize = 10 * 1024 * 1024; // 10MB
            if (file.size > maxFileSize) {
                statusDiv.textContent = '✗ File too large (max ' + (maxFileSize / (1024 * 1024)) + 'MB)';
                statusDiv.style.color = '#ff6b6b';
                return;
            }

            // Show image preview and dimensions
            const previewImg = document.getElementById(config.previewId);
            const dimensionsDiv = document.getElementById(config.dimensionsId);
            const placeholder = document.getElementById(config.placeholderId);

            if (previewImg) {
                const objectUrl = URL.createObjectURL(file);
                previewImg.src = objectUrl;
                previewImg.style.display = 'block';
                if (placeholder) placeholder.style.display = 'none';

                // Get image dimensions
                previewImg.onload = function() {
                    const img = new Image();
                    img.onload = function() {
                        if (dimensionsDiv) {
                            dimensionsDiv.textContent = img.width + ' × ' + img.height + 'px';
                            dimensionsDiv.style.display = 'block';
                        }
                        URL.revokeObjectURL(objectUrl);
                    };
                    img.src = objectUrl;
                };
            }

            statusDiv.textContent = 'Uploading...';
            statusDiv.style.color = '#ffa500';

            try {
                const formData = new FormData();
                const renamedFile = new File([file], config.fileName, { type: file.type });
                formData.append('file', renamedFile);
                formData.append('fileName', config.fileName);

                const token = ApiClient.accessToken ? ApiClient.accessToken() : '';
                const response = await fetch(ApiClient.getUrl('/JellyfinEnhanced/UploadBrandingImage'), {
                    method: 'POST',
                    body: formData,
                    headers: {
                        // Jellyfin 12 authenticates from the Authorization header; the
                        // legacy X-MediaBrowser-Token is kept for 10.11 back-compat.
                        'Authorization': 'MediaBrowser Token="' + token + '"',
                        'X-MediaBrowser-Token': token
                    }
                });

                if (response.ok) {
                    statusDiv.textContent = '✓ Uploaded';
                    statusDiv.style.color = '#51cf66';
                    await refreshBrandingPreview(config);
                    setTimeout(() => { statusDiv.textContent = ''; }, 3000);
                } else {
                    const error = await brandingErrorText(response);
                    statusDiv.textContent = '✗ ' + (error || 'Upload failed');
                    statusDiv.style.color = '#ff6b6b';
                    // Show what is actually stored, not the rejected file.
                    await refreshBrandingPreview(config);
                }
            } catch (error) {
                console.error('Upload exception:', error);
                statusDiv.textContent = '✗ ' + (error.message || 'Upload error');
                statusDiv.style.color = '#ff6b6b';
                await refreshBrandingPreview(config);
            }
        }

        async function refreshBrandingPreview(config) {
            const previewImg = document.getElementById(config.previewId);
            const placeholder = document.getElementById(config.placeholderId);
            const deleteButton = document.getElementById(config.deleteId);
            const dimensionsDiv = document.getElementById(config.dimensionsId);
            if (!previewImg) return;

            const token = ApiClient.accessToken ? ApiClient.accessToken() : '';
            try {
                const response = await fetch(ApiClient.getUrl('/JellyfinEnhanced/BrandingImage', { fileName: config.fileName, t: Date.now() }), {
                    // Jellyfin 12 authenticates from the Authorization header; the
                    // legacy X-MediaBrowser-Token is kept for 10.11 back-compat.
                    headers: { 'Authorization': 'MediaBrowser Token="' + token + '"', 'X-MediaBrowser-Token': token }
                });

                if (!response.ok) {
                    previewImg.style.display = 'none';
                    if (placeholder) placeholder.style.display = 'block';
                    if (deleteButton) deleteButton.style.display = 'none';
                    if (dimensionsDiv) dimensionsDiv.style.display = 'none';
                    // Only a 404 means "nothing stored"; other errors are unknown.
                    if (response.status === 404 || elsewhereIconUploaded === null) setElsewhereIconUploaded(config, false);
                    return;
                }

                const blob = await response.blob();
                const objectUrl = URL.createObjectURL(blob);
                previewImg.src = objectUrl;
                previewImg.style.display = 'block';
                if (placeholder) placeholder.style.display = 'none';
                if (deleteButton) deleteButton.style.display = 'inline-block';
                setElsewhereIconUploaded(config, true);

                // Show dimensions for existing images
                if (dimensionsDiv) {
                    previewImg.onload = function() {
                        dimensionsDiv.textContent = previewImg.naturalWidth + ' × ' + previewImg.naturalHeight + 'px';
                        dimensionsDiv.style.display = 'block';
                    };
                }
            } catch (err) {
                previewImg.style.display = 'none';
                if (placeholder) placeholder.style.display = 'block';
                if (deleteButton) deleteButton.style.display = 'none';
                if (dimensionsDiv) dimensionsDiv.style.display = 'none';
                // Unknown, but don't leave the URL check waiting forever.
                if (elsewhereIconUploaded === null) setElsewhereIconUploaded(config, false);
            }
        }

        async function deleteBrandingImage(config, statusDiv) {
            statusDiv.textContent = 'Deleting...';
            statusDiv.style.color = '#ffa500';

            const formData = new FormData();
            formData.append('fileName', config.fileName);
            const token = ApiClient.accessToken ? ApiClient.accessToken() : '';

            try {
                const response = await fetch(ApiClient.getUrl('/JellyfinEnhanced/DeleteBrandingImage'), {
                    method: 'POST',
                    body: formData,
                    // Jellyfin 12 authenticates from the Authorization header; the
                    // legacy X-MediaBrowser-Token is kept for 10.11 back-compat.
                    headers: { 'Authorization': 'MediaBrowser Token="' + token + '"', 'X-MediaBrowser-Token': token }
                });

                if (response.ok) {
                    statusDiv.textContent = '✓ Deleted';
                    statusDiv.style.color = '#51cf66';

                    // Hide dimensions when image is deleted
                    const dimensionsDiv = document.getElementById(config.dimensionsId);
                    if (dimensionsDiv) dimensionsDiv.style.display = 'none';

                    await refreshBrandingPreview(config);
                    setTimeout(() => { statusDiv.textContent = ''; }, 2000);
                } else {
                    const error = await brandingErrorText(response);
                    statusDiv.textContent = '✗ ' + (error || 'Delete failed');
                    statusDiv.style.color = '#ff6b6b';
                }
            } catch (err) {
                statusDiv.textContent = '✗ ' + (err.message || 'Delete error');
                statusDiv.style.color = '#ff6b6b';
            }
        }

        setupBrandingUploads();
        setupMaintenanceModeControls();

        // Jellyfin's culture list feeds both the UI language and the sound-tag audio language dropdowns.
        const culturesPromise = ApiClient.ajax({ type: 'GET', url: ApiClient.getUrl('/Localization/Cultures'), dataType: 'json' });

        // Populate language options dynamically
        (async () => {
            const defaultLanguageSelect = document.getElementById('DefaultLanguage');
            if (!defaultLanguageSelect) return;

            const CUSTOM_DISPLAY_NAMES = {
                'pr': 'Pirate',
                'en-GB': 'English (United Kingdom)',
                'en-US': 'English (United States)',
                'zh-CN': 'Chinese (Simplified)',
                'zh-HK': 'Chinese (Hong Kong)',
                'pt-BR': 'Portuguese (Brazil)'
            };

            try {
                const [localeCodes, cultures] = await Promise.all([
                    ApiClient.ajax({ type: 'GET', url: ApiClient.getUrl('/JellyfinEnhanced/locales'), dataType: 'json' }),
                    culturesPromise
                ]);

                // Check GitHub for any new locale files added since the last plugin release (1 request)
                try {
                    const ghResp = await fetch('https://api.github.com/repos/n00bcodr/Jellyfin-Enhanced/contents/Jellyfin.Plugin.JellyfinEnhanced/js/locales');
                    if (ghResp.ok) {
                        const files = await ghResp.json();
                        const serverSet = new Set(localeCodes.map(c => c.toLowerCase()));
                        files.forEach(f => {
                            if (f.name.endsWith('.json') && f.name !== 'en.json') {
                                const code = f.name.replace('.json', '');
                                if (!serverSet.has(code.toLowerCase())) {
                                    localeCodes.push(code);
                                }
                            }
                        });
                    }
                } catch (_) { /* GitHub unavailable, server list is sufficient */ }

                const cultureMap = {};
                cultures.forEach(c => {
                    cultureMap[c.TwoLetterISOLanguageName.toLowerCase()] = c;
                });

                const localeSet = new Set(localeCodes.map(c => c.toLowerCase()));
                const options = localeCodes.map(code => {
                    let displayName = CUSTOM_DISPLAY_NAMES[code]
                        || cultureMap[code.toLowerCase()]?.DisplayName;
                    if (!displayName && code.includes('-')) {
                        const baseName = cultureMap[code.split('-')[0].toLowerCase()]?.DisplayName;
                        displayName = baseName && localeSet.has(code.split('-')[0].toLowerCase())
                            ? `${baseName} (${code.split('-')[1]})`
                            : baseName;
                    }
                    return { code, displayName: displayName || code };
                });

                options.sort((a, b) => a.displayName.localeCompare(b.displayName));
                // The saved language may already be listed under its code (selectStoredValue): replace it by name.
                const chosen = defaultLanguageSelect.value;
                options.forEach(({ code, displayName }) => {
                    Array.from(defaultLanguageSelect.options).find((o) => o.value === code)?.remove();
                    const option = document.createElement('option');
                    option.value = code;
                    option.textContent = displayName;
                    defaultLanguageSelect.appendChild(option);
                });
                defaultLanguageSelect.value = chosen;
            } catch (err) {
                console.warn('Jellyfin Enhanced: Failed to load language options:', err);
            }
        })();

        page.addEventListener('pageshow', jeReload);
        // Enter in a field saves like leaving it does.
        form.addEventListener('submit', (e) => { e.preventDefault(); jeAutosave(); });
        resetAllUserSettingsBtn.addEventListener('click', resetAllUserSettings);
        initAutoMovieQualityMode();
