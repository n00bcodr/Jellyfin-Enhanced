// Unsaved-changes marker and keyboard shortcut overrides.
// Part of the configuration page script: see Configuration/page/README.md.

            // Changes save as they are made (42-autosave.js). Most controls announce them with a change event; rows being
            // added, removed or reordered and the shortcut keys do not, so a snapshot of the form is compared as well.
            let _jeSavedSnapshot = null;

            function jeSnapshotFormState() {
                const parts = [];
                form.querySelectorAll('input, select, textarea').forEach((el, i) => {
                    if (el.type === 'file') return; // can't be read back, and not part of the saved config shape
                    if (el.closest('.je-arr-seerr-import-picker')) return; // transient browsing state, not a form change until actually imported
                    if (el.closest('.je-spoiler-apply-existing')) return; // per-run option of an action, not a saved setting
                    const key = el.id || el.name || ('#' + i);
                    parts.push(key + '=' + (el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value));
                });
                // Rows reordered without any value changing (the MDBList sources).
                form.querySelectorAll('[data-source-key]').forEach((row) => parts.push(row.dataset.sourceKey));
                // shortcutOverrides is JS state, not bound to persistent <input> elements.
                parts.push('shortcuts=' + JSON.stringify(shortcutOverrides));
                return parts.join('');
            }

            /** Call once the form reflects a known-saved state. */
            function jeMarkSaved() {
                _jeSavedSnapshot = jeSnapshotFormState();
            }

            function jeWatchForm() {
                if (_jeSavedSnapshot === null || !form.isConnected) return;
                // Text still being typed is saved when the field is left (its change event).
                const typing = document.activeElement;
                if (typing && form.contains(typing) && typing.matches('textarea, input:not([type="checkbox"]):not([type="radio"])')) return;
                const now = jeSnapshotFormState();
                if (now === _jeSavedSnapshot) return;
                _jeSavedSnapshot = now;
                jeScheduleSave();
            }

            form.addEventListener('change', () => { jeMarkSaved(); jeScheduleSave(); });
            setInterval(jeWatchForm, 1000);

            /** Saving, waiting for Apply, refused, or still in a box that has not been left. */
            function jeUnsaved() {
                if (!form.isConnected || _jeSavedSnapshot === null) return false;
                return !!_jeBusy || !!_jeHeld.length || !!_jeSaveTimer || !!_jeProblem || jeSnapshotFormState() !== _jeSavedSnapshot;
            }

            window.addEventListener('beforeunload', (e) => {
                if (!jeUnsaved() && !jeKept()) return;
                e.preventDefault();
                e.returnValue = '';
            });

            // Links to other pages of Jellyfin do not unload the document, so they are asked about here.
            function jeLeavesPage(link) {
                const url = new URL(link.href, location.href);
                if (url.origin !== location.origin || url.pathname !== location.pathname || !url.hash.startsWith('#/')) return false;
                const place = (hash) => { const [path, query] = hash.split('?'); return path + '?' + (new URLSearchParams(query).get('name') || ''); };
                return place(url.hash) !== place(location.hash);
            }

            let _jeLeaving = '';      // 'asking' while a link waits for the answer, 'yes' while it is followed
            async function jeLeave(link) {
                const { hash } = new URL(link.href, location.href);
                _jeLeaving = 'asking';
                try {
                    const saved = await jeAutosave();
                    if (!saved || _jeHeld.length) {
                        const lost = [_jeProblem]
                            .concat(_jeHeld.length ? 'Not applied yet:<ul>' + _jeHeld.map((name) => '<li>' + jeLabel(name) + '</li>').join('') + '</ul>' : '')
                            .filter(Boolean).join('<br>');
                        if (!await JEAdmin.confirm(lost + 'Leaving discards this.', 'Leave without applying?', true, { yes: 'Leave', no: 'Stay' })) return;
                        jeKeep([]);
                        _jeHeld = [];
                        _jeProblem = '';
                        jeMarkSaved();
                        jeRenderChanges();
                    }
                    _jeLeaving = 'yes';
                    // jellyfin-web may have drawn the menu again while the question was open.
                    if (link.isConnected) link.click();
                    else location.hash = hash;
                } finally {
                    _jeLeaving = '';
                }
            }
            JEAdmin.onDocument('click', (e) => {
                const link = e.target.closest && e.target.closest('a[href]');
                if (!link || _jeLeaving === 'yes' || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                if ((link.target && link.target !== '_self') || page.classList.contains('hide') || !jeLeavesPage(link)) return;
                if (!_jeLeaving && !jeUnsaved()) return;
                e.preventDefault();
                e.stopImmediatePropagation();
                if (!_jeLeaving) jeLeave(link);
            }, true);

            // Left by a button, a shortcut or Back, which cannot be asked about: say that the changes still wait.
            let _jeAway = true;
            setInterval(() => {
                const away = !form.isConnected || page.classList.contains('hide');
                if (away && !_jeAway && jeKept() && !document.querySelector('[data-je-config-page]:not(.hide)')) {
                    window.Dashboard.alert('Jellyfin Enhanced: your changes are not applied yet. Open its settings again to apply or discard them.');
                }
                _jeAway = away;
            }, 1000);

        const defaultShortcuts = [
            { Name: "OpenSearch", Key: "/", Label: "Open Search", Category: "Global" },
            { Name: "GoToHome", Key: "Shift+H", Label: "Go to Home", Category: "Global" },
            { Name: "GoToDashboard", Key: "D", Label: "Go to Dashboard", Category: "Global" },
            { Name: "QuickConnect", Key: "Q", Label: "Quick Connect", Category: "Global" },
            { Name: "PlayRandomItem", Key: "R", Label: "Play Random Item", Category: "Global" },
            { Name: "CycleAspectRatio", Key: "A", Label: "Cycle Aspect Ratio", Category: "Player" },
            { Name: "ShowPlaybackInfo", Key: "I", Label: "Show Playback Info", Category: "Player" },
            { Name: "SubtitleMenu", Key: "S", Label: "Subtitle Menu", Category: "Player" },
            { Name: "AudioMenu", Key: "", Label: "Audio Menu", Category: "Player" },
            { Name: "CycleSubtitleTracks", Key: "C", Label: "Cycle Subtitle Tracks", Category: "Player" },
            { Name: "TurnSubtitlesOff", Key: "", Label: "Turn Subtitles Off", Category: "Player" },
            { Name: "CycleAudioTracks", Key: "V", Label: "Cycle Audio Tracks", Category: "Player" },
            { Name: "IncreasePlaybackSpeed", Key: "+", Label: "Increase Playback Speed", Category: "Player" },
            { Name: "DecreasePlaybackSpeed", Key: "-", Label: "Decrease Playback Speed", Category: "Player" },
            { Name: "ResetPlaybackSpeed", Key: "R", Label: "Reset Playback Speed", Category: "Player" },
            { Name: "BookmarkCurrentTime", Key: "B", Label: "Bookmark Current Time", Category: "Player" },
            { Name: "OpenEpisodePreview", Key: "P", Label: "Open Episode Preview", Category: "Player" },
            { Name: "SkipIntroOutro", Key: "O", Label: "Skip Intro/Outro", Category: "Player" },
            { Name: "FrameStepBack", Key: ",", Label: "Step Back One Frame", Category: "Player" },
            { Name: "FrameStepForward", Key: ".", Label: "Step Forward One Frame", Category: "Player" },
            { Name: "DecreaseSubtitleOffset", Key: "[", Label: "Decrease Subtitle Offset", Category: "Player" },
            { Name: "IncreaseSubtitleOffset", Key: "]", Label: "Increase Subtitle Offset", Category: "Player" },
            { Name: "JumpToLastPosition", Key: "Z", Label: "Jump to Last Position", Category: "Player" },
            { Name: "SubtitleSync", Key: "Shift+S", Label: "Sync Subtitles", Category: "Player" },
            { Name: "JumpToPercentage", Key: "0-9", Label: "Jump to % of video", Category: "Player" }
        ];

        // Same player-page actions and Jellyfin-native keys the per-user panel protects.
        const PLAYER_KEYS_TAKEN = new Set([' ', 'Enter', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'K', 'J', 'L', 'M', 'F', 'Shift+N', 'Shift+P']);

        function effectiveShortcutKey(def) {
            const o = shortcutOverrides.find(x => x.Name === def.Name);
            return o ? o.Key : def.Key;
        }

        function setShortcutOverride(def, key) {
            shortcutOverrides = shortcutOverrides.filter(x => x.Name !== def.Name);
            if (key !== def.Key) shortcutOverrides.push({ ...def, Key: key });
            renderOverrides();
        }

        function showValidationError(chip, message) {
            shortcutErrorComment.textContent = message;
            shortcutErrorComment.style.display = 'block';
            chip.classList.add('je-sc-error');
            setTimeout(() => {
                chip.classList.remove('je-sc-error');
                shortcutErrorComment.style.display = 'none';
            }, 4000);
        }

        function renderOverrides() {
            shortcutGrid.innerHTML = '';
            ['Global', 'Player'].forEach(category => {
                const col = document.createElement('div');
                const title = document.createElement('h4');
                title.textContent = category;
                col.appendChild(title);

                defaultShortcuts.filter(d => d.Category === category && d.Name !== 'JumpToPercentage').forEach(def => {
                    const key = effectiveShortcutKey(def);
                    const isDisabled = key === '';
                    const isModified = shortcutOverrides.some(x => x.Name === def.Name);

                    const row = document.createElement('div');
                    row.className = 'je-sc-row' + (isDisabled ? ' je-sc-disabled' : '');

                    const left = document.createElement('div');
                    left.className = 'je-sc-left';
                    const chip = document.createElement('span');
                    chip.className = 'je-sc-key';
                    chip.textContent = isDisabled ? 'Disabled' : key;
                    {
                        chip.tabIndex = 0;
                        chip.setAttribute('data-je-key-recorder', '1');
                        chip.addEventListener('click', () => chip.focus());
                        chip.addEventListener('focus', () => { chip.textContent = 'Press a key...'; });
                        chip.addEventListener('blur', () => { chip.textContent = isDisabled ? 'Disabled' : key; });
                        chip.addEventListener('keydown', (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (e.key === 'Backspace') { setShortcutOverride(def, def.Key); return; }
                            if (e.key === 'Delete') { setShortcutOverride(def, ''); return; }
                            if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
                            if (e.key === 'Tab') { chip.blur(); return; }

                            const isLetter = /^[a-zA-Z]$/.test(e.key);
                            const isShiftedSymbol = e.key.length === 1 && e.key !== ' ' && !isLetter;
                            const combo = (e.metaKey ? 'Meta+' : '') + (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey && !isShiftedSymbol ? 'Shift+' : '') + (isLetter ? e.key.toUpperCase() : e.key);
                            if (combo !== def.Key) {
                                if (def.Category === 'Player' && PLAYER_KEYS_TAKEN.has(combo)) {
                                    showValidationError(chip, "The key '" + combo + "' is already used by the Jellyfin player.");
                                    return;
                                }
                                const clash = defaultShortcuts.find(d => d.Name !== def.Name && effectiveShortcutKey(d) === combo);
                                if (clash) {
                                    showValidationError(chip, "The key '" + combo + "' is already used by '" + clash.Label + "'.");
                                    return;
                                }
                            }
                            setShortcutOverride(def, combo);
                        });
                    }
                    left.appendChild(chip);

                    {
                        const toggle = document.createElement('button');
                        toggle.type = 'button';
                        toggle.className = 'je-sc-btn';
                        toggle.title = isDisabled ? 'Enable (restore default key)' : 'Disable for every user';
                        toggle.innerHTML = '<span class="material-icons"' + (isDisabled ? ' style="color: var(--je-bad-text);"' : '') + '>block</span>';
                        toggle.addEventListener('click', () => setShortcutOverride(def, isDisabled ? def.Key : ''));
                        left.appendChild(toggle);
                    }

                    const right = document.createElement('div');
                    if (isModified) {
                        const dot = document.createElement('span');
                        dot.className = 'je-sc-mod';
                        dot.title = 'Changed from default (' + def.Key + ')';
                        dot.textContent = '\u2022';
                        right.appendChild(dot);
                    }
                    right.appendChild(document.createTextNode(def.Label));

                    row.appendChild(left);
                    row.appendChild(right);
                    col.appendChild(row);
                });
                shortcutGrid.appendChild(col);
            });
        }
