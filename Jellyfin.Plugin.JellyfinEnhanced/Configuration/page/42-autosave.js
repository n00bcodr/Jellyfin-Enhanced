// Settings save as they are changed, with undo. Server addresses, keys, maintenance mode and usage statistics wait for Apply.
// Part of the configuration page script: see Configuration/page/README.md.

        // Settings that wait for Apply: a half-finished or accidental change to one of these does harm the moment it is saved.
        var JE_HELD = /^(Maintenance|Analytics|JellyseerrAllowedTagExclusionPatterns$|JellyseerrAutoImportUsers$|JellyseerrImportBlockedUsers$)|(ApiKey|API_KEY|Token|UrlMappings|PathMappings|Instances)$|^(?!.*ImageUrls?$).*Urls?$/;
        var JE_SECRET = /(ApiKey|API_KEY|Token|Password|Secret|Instances)$/;

        var _jeStored = {};       // the configuration as this page last read or wrote it
        var _jeShown = null;      // what the controls collected to then; null while the page is loading
        var _jeHistory = [];      // the changes saved during this visit, oldest first: { id, media, fields: { name: { from, to } } }
        var _jeNextId = 1;
        var _jeHeld = [];         // names of the settings waiting for Apply
        var _jeAwaited = {};      // waiting values put back while the list that shows them is still loading
        var _jeProblem = '';      // why the last change was not saved
        var _jeBusy = 0;
        var _jeQueue = Promise.resolve();
        var _jeSaveTimer = null;
        var _jeListOpen = false;
        var _jeUndone = 0;        // how many changes the last undo reverted, until something else is saved
        var _jeCardKey = '';      // what the corner card last announced
        var _jeCardTimer = null;

        function jeStable(value) {
            return JSON.stringify(value === undefined ? null : value, (key, v) => (v && typeof v === 'object' && !Array.isArray(v)
                ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));
        }
        const jeSame = (a, b) => jeStable(a) === jeStable(b);
        const jeCopy = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));

        // Saves, applies and undos run one after another.
        function jeRun(task) {
            _jeBusy++;
            const next = _jeQueue.then(task).finally(() => { _jeBusy--; jeRenderChanges(); });
            _jeQueue = next.catch(() => {});
            jeRenderChanges();
            return next;
        }

        // Changes waiting for Apply outlive this page: jellyfin-web discards it when the administrator goes elsewhere by a
        // button or Back. They are kept in memory only, as they can hold keys.
        function jeKeep(names, built) {
            window.jeKeptChanges = !names.length ? null : {
                user: ApiClient.getCurrentUserId(),
                values: jeCopy(Object.fromEntries(names.map((name) => [name, built[name]]))),
                base: jeCopy(Object.fromEntries(names.map((name) => [name, _jeStored[name]])))
            };
        }

        /** What this administrator left waiting for Apply, or null. */
        function jeKept() {
            const kept = window.jeKeptChanges;
            return kept && kept.user === ApiClient.getCurrentUserId() ? kept : null;
        }

        /**
         * Called when the controls show the stored configuration, with the `kept` changes over it: later differences are
         * the administrator's.
         */
        async function jeBaseline(config, kept) {
            const values = kept ? kept.values : {};
            const base = kept ? kept.base : {};
            const shown = await buildConfigFromForm({ ...jeCopy(config), ...jeCopy(values) }, { refused: [], warnings: [] });
            // The kept changes were made against `base`: if the server moved on since, applying them asks first.
            _jeStored = { ...jeCopy(config), ...jeCopy(base) };
            _jeShown = { ...jeCopy(shown), ...jeCopy(base) };
            _jeHeld = Object.keys(values);
            _jeAwaited = Object.fromEntries(['MaintenanceModeAffectedUsers', 'JellyseerrImportBlockedUsers']
                .filter((name) => name in values).map((name) => [name, values[name]]));
            _jeProblem = '';
            jeMarkSaved();
            jeRenderChanges();
        }

        // What the page would store now, and which settings the administrator changed.
        async function jeCollect() {
            enforceTabExclusivity();
            const stored = await ApiClient.getPluginConfiguration(pluginId);
            const notes = { refused: [], warnings: [] };
            // A list still loading answers with the value it is given: the one put back, not the stored one.
            const built = await buildConfigFromForm({ ...jeCopy(stored), ...jeCopy(_jeAwaited) }, notes);
            if (!form.isConnected) return { stored, built, notes, names: [] };
            // A control can follow the server by itself (a maintenance window ending): that is then what it shows.
            Object.keys(built).filter((name) => !jeSame(built[name], _jeShown[name]) && jeSame(built[name], stored[name])).forEach((name) => {
                _jeShown[name] = jeCopy(built[name]);
                _jeStored[name] = jeCopy(stored[name]);
            });
            // Differing from what was shown means this page changed it; settings the page does not edit are the stored ones.
            const names = Object.keys(built).filter((name) => !jeSame(built[name], _jeShown[name]) && !jeSame(built[name], stored[name]));
            return { stored, built, notes, names };
        }

        function jePost(changes, expected) {
            return jeHoldMediaTags(() => ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl('/JellyfinEnhanced/admin/settings'),
                contentType: 'application/json',
                dataType: 'json',
                data: JSON.stringify({ Changes: changes, Expected: expected })
            }));
        }

        // Save, asking before overwriting what changed elsewhere since this page read it. Null when the administrator declined.
        async function jeSend(changes, expected) {
            try {
                return await jePost(changes, expected);
            } catch (err) {
                if (!err || err.status !== 409) throw err;
                const names = Object.keys((await err.json()).conflicts || {});
                const overwrite = await JEAdmin.confirm('Changed elsewhere since this page read it:\n\n' + names.map(jeLabel).join('\n') + '\n\nOverwrite with your change?', 'Changed elsewhere');
                if (!overwrite) return null;
                return jePost(changes, Object.fromEntries(Object.entries(expected).filter(([name]) => !names.includes(name))));
            }
        }

        async function jeCommit(names, stored, built) {
            const changes = Object.fromEntries(names.map((name) => [name, built[name] === undefined ? null : built[name]]));
            const expected = Object.fromEntries(names.filter((name) => _jeStored[name] !== undefined).map((name) => [name, _jeStored[name]]));
            const result = await jeSend(changes, expected);
            if (!result) {
                // Keeping the other change drops this one.
                if (names.some((name) => JE_HELD.test(name))) jeKeep([]);
                await loadConfig();
                return null;
            }
            const values = result.values || {};
            const fields = {};
            names.forEach((name) => {
                // Keys come back blank.
                const saved = !JE_SECRET.test(name) && name in values ? values[name] : changes[name];
                fields[name] = { from: jeCopy(stored[name]), to: jeCopy(saved) };
                _jeStored[name] = jeCopy(saved);
                _jeShown[name] = jeCopy(built[name]);
                // The switch now matches what is stored (see buildConfigFromForm).
                if (name === 'MaintenanceModeEnabled') document.querySelector('#maintenanceModeEnabled').dataset.jeLoaded = String(saved === true);
            });
            await jeSyncCustomTabs(names, { ...stored, ...changes });
            return fields;
        }

        async function jeSyncCustomTabs(names, config) {
            if (!names.some((name) => /CustomTab|Enabled$|Use(NativeTab|PluginPages)$/.test(name))) return;
            // It writes the whole configuration, so Media Tags saves wait for it.
            const result = await jeHoldMediaTags(() => runCustomTabsSync(config));
            if (result && result.ok === false) {
                Dashboard.alert({ title: 'Custom Tabs sync issue', message: 'Your settings were saved, but the Custom Tabs entry could not be updated.\n\n' + (result.detail || 'See browser console for details.') });
            }
        }

        async function jeReason(err) {
            try { return (await err.json()).error || 'the server refused it'; } catch (e) { return 'the server refused it'; }
        }

        // One setting the server refuses must not hold back the others: they are then sent one by one.
        async function jeCommitEach(names, stored, built) {
            try {
                return { fields: await jeCommit(names, stored, built), failed: [] };
            } catch (err) {
                if (!err || err.status !== 400) throw err;
                if (names.length === 1) return { fields: {}, failed: [jeLabel(names[0]) + ' was not saved: ' + await jeReason(err)] };
                const all = { fields: {}, failed: [] };
                for (const name of names) {
                    const one = await jeCommitEach([name], stored, built);
                    if (!one.fields) break; // the administrator kept what changed elsewhere, and the page was loaded again
                    Object.assign(all.fields, one.fields);
                    all.failed.push(...one.failed);
                }
                return all;
            }
        }

        // Run inside jeRun. Resolves false when something could not be saved.
        async function jeSavePending() {
            clearTimeout(_jeSaveTimer);
            _jeSaveTimer = null;
            // A view set aside for a newer one has no controls of its own: the page's ids are the newer view's.
            if (!_jeShown || !form.isConnected) return false;
            try {
                const { stored, built, notes, names } = await jeCollect();
                // Left meanwhile: what the page held can no longer be read.
                if (!form.isConnected) return false;
                _jeHeld = names.filter((name) => JE_HELD.test(name));
                jeKeep(_jeHeld, built);
                let problems = notes.refused;
                const auto = names.filter((name) => !JE_HELD.test(name));
                if (auto.length) {
                    const { fields, failed } = await jeCommitEach(auto, stored, built);
                    if (fields && Object.keys(fields).length) jeRemember(fields);
                    problems = problems.concat(failed);
                }
                _jeProblem = problems.join(' ');
                return !_jeProblem;
            } catch (err) {
                console.error('[JE] Could not save a change:', err);
                _jeProblem = 'Not saved: the server could not be reached or failed. It is tried again with your next change.';
                return false;
            }
        }

        /** Save every change that does not wait for Apply. Resolves false when something could not be saved. */
        function jeAutosave() {
            clearTimeout(_jeSaveTimer);
            _jeSaveTimer = null;
            return jeRun(jeSavePending);
        }

        // Load the page again, after whatever is being saved. What waits for Apply is put back, unless it is discarded.
        function jeReload(discard) {
            const next = _jeQueue.then(async () => {
                if (_jeSaveTimer) await jeSavePending();
                if (discard === true) jeKeep([]);
                await loadConfig();
            });
            _jeQueue = next.catch(() => {});
            return next;
        }

        function jeScheduleSave() {
            clearTimeout(_jeSaveTimer);
            if (_jeShown) _jeSaveTimer = setTimeout(jeAutosave, 400);
        }

        // For actions that work from the saved configuration.
        async function jeSaveNow() {
            // A Media Tags change still on its way goes first.
            await jeHoldMediaTags(async () => {});
            if (!await jeAutosave()) throw Object.assign(new Error('not saved'), { jeRefusal: _jeProblem || 'The settings could not be saved.' });
        }

        async function jeApplyHeld() {
            await jeAutosave();
            if (!_jeHeld.length) return;
            const list = _jeHeld.map((name) => '<li>' + jeEscape(jeLabel(name)) + '</li>').join('');
            if (!await JEAdmin.confirm('Apply these changes?\n\n<ul>' + list + '</ul>\nThey cannot be undone from the history.', 'Apply changes')) return;
            await jeRun(async () => {
                try {
                    const { stored, built, notes, names } = await jeCollect();
                    const held = names.filter((name) => JE_HELD.test(name));
                    if (!held.length || notes.refused.length) { _jeProblem = notes.refused.join(' '); return; }
                    notes.warnings.forEach((warning) => Dashboard.alert(warning));
                    if (!await jeCommit(held, stored, built)) return;
                    _jeHeld = [];
                    _jeAwaited = {};
                    jeKeep([]);
                    if (held.some((name) => /^Maintenance/.test(name))) await applyMaintenance({ ...stored, ...Object.fromEntries(held.map((n) => [n, built[n]])) });
                } catch (err) {
                    console.error('[JE] Could not apply the changes:', err);
                    _jeProblem = err && err.status === 400 ? 'Not applied: ' + await jeReason(err) : 'Not applied: the server could not be reached or failed.';
                }
            });
        }

        function jeRemember(fields, media) {
            _jeUndone = 0;
            _jeHistory.push({ id: _jeNextId++, media: !!media, fields, at: Date.now(), where: jeWhere(Object.keys(fields)[0]) });
        }

        // Where a setting sits, as "Tab › Card". Taken when it changes: a Media Tags section is only on screen then.
        function jeWhere(name) {
            const lists = { MdblistRatingsSources: '#mdblistRatingsSourcesAdmin', Shortcuts: '.je-sc-key' };
            const id = JEAdmin.idOf(name) || name.charAt(0).toLowerCase() + name.slice(1);
            const control = page.querySelector(lists[name] || '#' + id + ', [data-je-field="' + name + '"], #' + name);
            const tab = control && control.closest('.jellyfin-tab-content');
            if (!tab) return '';
            const heading = page.querySelector('.jellyfin-tab-button[data-tab="' + tab.id + '"] h3');
            const tabName = heading ? Array.from(heading.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim() : '';
            const section = tab.id === 'media-tags' ? page.querySelector('.jea-nav-leaf.on[data-je-mt-section]') : null;
            const card = control.closest('fieldset');
            return [tabName, section ? section.textContent : card ? JEAdmin.sectionTitle(card) : ''].filter(Boolean).join(' › ');
        }

        function jeAgo(at) {
            const minutes = Math.floor((Date.now() - at) / 60000);
            if (minutes < 1) return 'just now';
            return minutes < 60 ? minutes + ' min ago' : Math.floor(minutes / 60) + ' h ago';
        }

        // A later change to the same setting would be overwritten by undoing an earlier one on its own.
        function jeCanUndoAlone(index) {
            const names = Object.keys(_jeHistory[index].fields);
            return !_jeHistory.slice(index + 1).some((later) => names.some((name) => name in later.fields));
        }

        /**
         * Revert history entries. What is still unsaved is saved first, and `pick` then chooses from the list as it is
         * (oldest first), so an edit made just before the click is not mistaken for another administrator's.
         */
        function jeUndo(pick) {
            return jeRun(async () => {
                await jeSavePending();
                if (_jeHeld.length) {
                    Dashboard.alert({ title: 'Apply or discard first', message: 'Some changes are still waiting for Apply. Apply or discard them, then undo.' });
                    return;
                }
                const entries = pick();
                if (!entries.length) return;
                const changes = {};
                const expected = {};
                // Newest first: the oldest value wins, and the newest is what the server should hold now.
                entries.slice().reverse().forEach((entry) => Object.entries(entry.fields).forEach(([name, field]) => {
                    if (!(name in expected) && field.to !== null) expected[name] = field.to;
                    changes[name] = field.from;
                }));
                try {
                    if (!await jeSend(changes, expected)) return;
                    _jeHistory = _jeHistory.filter((entry) => !entries.includes(entry));
                    _jeUndone = entries.length;
                    _jeProblem = '';
                    const stored = await ApiClient.getPluginConfiguration(pluginId);
                    await jeSyncCustomTabs(Object.keys(changes), stored);
                    await loadConfig();
                    if (entries.some((entry) => entry.media)) jeReloadMediaTags();
                } catch (err) {
                    console.error('[JE] Could not undo:', err);
                    _jeProblem = 'Could not undo: the server refused it or could not be reached.';
                }
            });
        }

        function jeUndoOne(entry) {
            return jeUndo(() => {
                const index = _jeHistory.indexOf(entry);
                if (index < 0) return [];
                if (jeCanUndoAlone(index)) return [entry];
                Dashboard.alert({ title: 'Changed again since', message: 'A later change touched the same setting. Use "Undo this and everything above" on it.' });
                return [];
            });
        }

        async function jeUndoBackTo(entry) {
            await jeAutosave();
            const from = () => (_jeHistory.includes(entry) ? _jeHistory.slice(_jeHistory.indexOf(entry)) : []);
            const entries = from();
            if (!entries.length) return;
            const items = entries.slice().reverse().map((x) => '<li>' + jeEscape(jeDescribe(x)) + '</li>').join('');
            if (await JEAdmin.confirm('Undo these ' + entries.length + ' changes?\n\n<ul>' + items + '</ul>', 'Undo changes')) await jeUndo(from);
        }

        // A list that fills in after the page loaded shows what it can of the stored value; ids of things deleted since
        // are only dropped once the administrator changes the list.
        async function jeListArrived(name) {
            if (!_jeShown) return;
            // It shows a change put back after returning to the page, which still differs from what is stored.
            if (name in _jeAwaited) { delete _jeAwaited[name]; return; }
            const built = await buildConfigFromForm(jeCopy(_jeStored), { refused: [], warnings: [] });
            if (_jeShown) _jeShown[name] = jeCopy(built[name]);
        }

        function jeReloadMediaTags() {
            const tags = window.JellyfinEnhanced && window.JellyfinEnhanced.adminTags;
            const tab = page.querySelector('#media-tags');
            if (tags && tab && tab.classList.contains('active')) tags.mountTab(tab, jeCssVersion);
        }

        // The Media Tags tab saves its own fields; they join the same list.
        JEAdmin.onDocument('je-media-tags-store', (e) => {
            const { type, values, previous } = e.detail || {};
            if (type !== 'saved' || !values) return;
            const fields = {};
            Object.keys(values).forEach((name) => {
                _jeLabels[name] = jeLabel(name);
                _jeStored[name] = jeCopy(values[name]);
                if (_jeShown) _jeShown[name] = jeCopy(values[name]);
                if (previous && name in previous && !JE_SECRET.test(name) && !jeSame(previous[name], values[name])) fields[name] = { from: jeCopy(previous[name]), to: jeCopy(values[name]) };
            });
            if (Object.keys(fields).length) jeRemember(fields, true);
            jeRenderChanges();
        });

        const jeEscape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

        // Names for settings edited by lists rather than one labelled control, and those seen in the Media Tags tab (its
        // labels are only on screen while the section is).
        const _jeLabels = { MdblistRatingsSources: 'MDBList rating sources', Shortcuts: 'Keyboard shortcuts' };

        // The field's own label: from the section definitions, else beside its control.
        function jeLabel(name) {
            const known = JEAdmin.labelOf(name) || _jeLabels[name];
            if (known) return known;
            const control = page.querySelector('[data-je-field="' + name + '"], #' + name.charAt(0).toLowerCase() + name.slice(1) + ', #' + name);
            const row = control && control.closest('[data-field-row]');
            const label = (row && row.querySelector('.je-ta-switch-name, [data-je-label]'))
                || (control && (control.closest('label') || page.querySelector('label[for="' + control.id + '"]')));
            const text = label && label.cloneNode(true);
            if (text) text.querySelectorAll('.material-icons, .material-symbols-rounded, input, select, textarea').forEach((el) => el.remove());
            const shown = text && text.textContent.replace(/\s+/g, ' ').trim();
            return shown && shown.length <= 60 ? shown : name.replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
        }

        function jeValueText(name, value) {
            if (JE_SECRET.test(name)) return '(hidden)';
            if (value === true) return 'on';
            if (value === false) return 'off';
            if (value === null || value === '') return 'empty';
            if (typeof value === 'object' || /^[[{]/.test(String(value))) return '(list)';
            const text = String(value).replace(/\s+/g, ' ');
            return text.length > 30 ? text.slice(0, 29) + '…' : text;
        }

        // The old and new value of the entry's first setting; null when they would not tell the reader anything.
        function jeValues(entry) {
            const name = Object.keys(entry.fields)[0];
            const words = { on: 'On', off: 'Off', empty: 'Empty' };
            const [from, to] = [entry.fields[name].from, entry.fields[name].to].map((value) => {
                const text = jeValueText(name, value);
                return words[text] || text;
            });
            return from === to || to === '(list)' || to === '(hidden)' ? null : [from, to];
        }

        function jeName(entry) {
            const names = Object.keys(entry.fields);
            return jeLabel(names[0]) + (names.length > 1 ? ' (and ' + (names.length - 1) + ' more)' : '');
        }

        function jeDescribe(entry) {
            const values = jeValues(entry);
            return jeName(entry) + ': ' + (values ? values[0] + ' to ' + values[1] : 'changed');
        }

        function jeButton(text, onClick, className) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'je-changes-btn' + (className ? ' ' + className : '');
            button.textContent = text;
            button.addEventListener('click', onClick);
            return button;
        }

        function jeElement(tag, className, text) {
            const element = document.createElement(tag);
            if (className) element.className = className;
            if (text !== undefined) element.textContent = text;
            return element;
        }

        // The corner card announces a change, then shrinks to the History button. Problems stay.
        /** Starts the six seconds the card stays open, and the bar that shows them running out. */
        function jeShrinkLater() {
            clearTimeout(_jeCardTimer);
            const bar = page.querySelector('#jeChangesBar');
            if (bar) {
                bar.classList.remove('je-changes-timing');
                void bar.offsetWidth; // so the bar starts again from full
                bar.classList.add('je-changes-timing');
                // Pointing at the card holds it open; the time starts over on leaving.
                bar.onmouseleave = bar.onfocusout = () => { if (bar.classList.contains('je-changes-timing')) jeShrinkLater(); };
            }
            _jeCardTimer = setTimeout(() => {
                const card = page.querySelector('#jeChangesBar');
                if (card && !card.matches(':hover, :focus-within') && !_jeProblem) {
                    card.classList.remove('je-changes-timing');
                    card.classList.add('je-changes-compact');
                } else if (card) jeShrinkLater();
            }, 6000);
        }

        function jeRenderCard(root) {
            const card = root.querySelector('#jeChangesBar');
            const latest = _jeHistory[_jeHistory.length - 1];
            let title = '';
            let detail = '';
            if (_jeProblem) {
                [title, detail] = ['Needs attention', _jeProblem];
            } else if (latest && _jeUndone) {
                title = _jeUndone === 1 ? 'Change undone' : _jeUndone + ' changes undone';
                detail = 'Undo again reverses ' + jeName(latest);
            } else if (latest) {
                const values = jeValues(latest);
                [title, detail] = [jeName(latest), (values ? values[0] + ' → ' + values[1] : 'Changed') + ' · saved'];
            }
            if (_jeBusy && !_jeProblem) [title, detail] = [title || 'Saving…', title ? 'Saving…' : ''];

            card.hidden = !_jeBusy && !_jeProblem && !latest;
            card.classList.toggle('je-changes-warn', !!_jeProblem);
            card.classList.toggle('je-changes-under', _jeListOpen);
            root.querySelector('#jeChangesIcon').textContent = _jeProblem ? 'priority_high' : _jeBusy ? 'sync' : 'check';
            root.querySelector('#jeChangesText b').textContent = title;
            root.querySelector('#jeChangesText span').textContent = detail;
            root.querySelector('#jeUndoBtn').hidden = !latest;
            root.querySelector('#jeUndoBtn').disabled = !!_jeBusy;
            const toggle = root.querySelector('#jeChangesToggle');
            toggle.hidden = !latest;
            toggle.setAttribute('aria-expanded', String(_jeListOpen));
            toggle.querySelector('.je-changes-count').textContent = _jeHistory.length;

            const key = _jeProblem || (latest ? latest.id + ':' + _jeUndone : '');
            if (key !== _jeCardKey) {
                _jeCardKey = key;
                card.classList.remove('je-changes-compact', 'je-changes-timing');
                clearTimeout(_jeCardTimer);
                if (key && !_jeProblem) jeShrinkLater();
            }
        }

        function jeRow(entry, index) {
            const row = jeElement('div', 'je-changes-row');
            const text = jeElement('div', 'je-changes-what');
            text.appendChild(jeElement('b', '', jeName(entry)));
            text.title = Object.keys(entry.fields).map(jeLabel).join(', ');
            const where = jeElement('small', '', entry.where ? entry.where + ' · ' : '');
            const when = jeElement('time', '', jeAgo(entry.at));
            when.dataset.at = entry.at;
            where.appendChild(when);
            text.appendChild(where);
            const values = jeValues(entry);
            const chips = jeElement('div', 'je-changes-values');
            if (values) chips.append(jeElement('span', 'je-changes-chip', values[0]), ' → ', jeElement('span', 'je-changes-chip je-changes-new', values[1]));
            else chips.appendChild(jeElement('span', 'je-changes-chip je-changes-new', 'Changed'));
            text.appendChild(chips);
            row.appendChild(text);
            if (jeCanUndoAlone(index)) row.appendChild(jeButton('Undo', () => jeUndoOne(entry)));
            if (index < _jeHistory.length - 1) row.appendChild(jeButton('Undo this and everything above', () => jeUndoBackTo(entry), 'je-changes-back'));
            return row;
        }

        function jeRenderChanges() {
            const root = page.querySelector('#jeChanges');
            if (!root) return;
            const part = (id) => root.querySelector('#' + id);

            const held = part('jeHeld');
            held.hidden = !_jeHeld.length;
            part('jeHeldText').textContent = _jeHeld.map(jeLabel).join(', ');
            // One set of Apply and Discard buttons: in the panel while it is open, in the corner otherwise.
            const home = part(_jeListOpen ? 'jePanelHeld' : 'jeStack');
            if (held.parentNode !== home) home.insertBefore(held, home.firstChild);

            jeRenderCard(root);

            part('jePanel').hidden = !_jeListOpen;
            page.classList.toggle('je-history-open', _jeListOpen);
            part('jePanelProblem').hidden = !_jeProblem;
            part('jePanelProblem').textContent = _jeProblem;
            part('jeUndoAllBtn').hidden = !_jeHistory.length;
            part('jeUndoAllBtn').disabled = !!_jeBusy;
            const list = part('jeChangesList');
            list.textContent = '';
            if (!_jeListOpen) return;
            for (let i = _jeHistory.length - 1; i >= 0; i--) list.appendChild(jeRow(_jeHistory[i], i));
            if (!_jeHistory.length) list.appendChild(jeElement('p', 'je-changes-empty', 'Nothing to undo.'));
        }

        function jeOpenHistory(open) {
            _jeListOpen = open;
            jeRenderChanges();
            page.querySelector(open ? '#jePanelClose' : '#jeChangesToggle').focus();
        }

        page.querySelector('#jeUndoBtn').addEventListener('click', () => jeUndo(() => _jeHistory.slice(-1)));
        page.querySelector('#jeUndoAllBtn').addEventListener('click', () => { if (_jeHistory.length) jeUndoBackTo(_jeHistory[0]); });
        page.querySelector('#jeChangesToggle').addEventListener('click', () => jeOpenHistory(!_jeListOpen));
        page.querySelector('#jePanelClose').addEventListener('click', () => jeOpenHistory(false));
        page.querySelector('#jeApplyBtn').addEventListener('click', jeApplyHeld);
        page.querySelector('#jeDiscardBtn').addEventListener('click', () => jeReload(true));
        JEAdmin.onDocument('keydown', (e) => {
            // A dialog or a shortcut being recorded takes Escape first.
            if (e.key === 'Escape' && _jeListOpen && !e.defaultPrevented && !document.querySelector('.jea-dialog')) jeOpenHistory(false);
        });
        setInterval(() => {
            page.querySelectorAll('#jeChangesList time').forEach((when) => { when.textContent = jeAgo(Number(when.dataset.at)); });
        }, 30000);
