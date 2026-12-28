const { test, expect, loadScripts } = require('./helpers/tag-page.cjs');
const cases = require('../fixtures/flush-edges.json');

/** Load production geometry with a fixed logical card and actual quality chips. */
async function setup(page) {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.setContent(`<style>
    .cardBox { container-type: inline-size; width:180px }
    .cardScalable { position:relative; width:180px; height:270px }
    .cardImageContainer { position:absolute; inset:0; border-radius:8px }
    .je-tag-host { position:absolute!important; inset:0 }
    .countIndicator { position:absolute; right:0; top:0; width:30px; height:30px }
    .itemProgressBar { position:absolute; bottom:0; width:100%; height:4px }
  </style><div class="card"><div class="cardBox"><div class="cardScalable"><div class="cardImageContainer"></div><div class="je-tag-host"></div></div><div class="cardText">Fixture</div></div></div>`);
  await page.evaluate(() => { window.JellyfinEnhanced = { pluginConfig:{}, currentSettings:{qualityTagsEnabled:true,tagLayoutSettingsVersion:1,tagEdgeSpacing:'flush',tagLayout:'corners'}, t:k=>k,
    tagPipeline:{registerRenderer(name, renderer){renderer.injectCss?.();},clearProcessed(){},scheduleScan(){}} }; });
  await loadScripts(page, ['core/ui-kit.js','core/tag-renderer-base.js','core/tag-layout.js','tags/tag-layout-styles.js','tags/qualitytags.js']);
  await page.evaluate(() => { JellyfinEnhanced.initializeQualityTags(); });
}

/** Place a controlled quality label, with real Jellyfin-style indicator wrappers. */
const place = async (page, row, text) => (await placeAll(page, [row], text))[0];

/** The same for each row in turn, in one round trip. */
async function placeAll(page, rows, text = '4K') {
  return page.evaluate(({ rows, text }) => rows.map((row) => {
    const JE=JellyfinEnhanced,L=JE.core.tagLayout,host=document.querySelector('.je-tag-host'),surface=host.parentElement;
    surface.querySelectorAll('.cardIndicators,.itemProgressBar').forEach(e=>e.remove());
    if(row.indicator){const box=document.createElement('div');box.className='cardIndicators';box.innerHTML='<div style="position:absolute;width:100%"><div class="countIndicator">2</div></div>';surface.append(box);}
    if(row.progress){const bar=document.createElement('div');bar.className='itemProgressBar';surface.append(bar);}
    JE.currentSettings.tagLayouts={corners:{groups:[{group:'quality',slot:row.slot}]}};
    const group=document.createElement('div');group.className='quality-overlay-container';group.innerHTML=`<span class="quality-overlay-label resolution" data-quality="${text}">${text}</span>`;
    L.invalidateSettings();L.commitGroup(host,'quality',group);
      L.flushFit();
    const chip=host.querySelector('.quality-overlay-label'),b=chip.getBoundingClientRect(),h=host.getBoundingClientRect(),s=getComputedStyle(chip);
    const clear=c=>c==='transparent'||c==='rgba(0, 0, 0, 0)';
    return {indicatorGap:host.dataset.jeIndicatorGap,slot:chip.closest('.je-tag-slot').outerHTML.slice(0,200),edges:(clear(s.borderLeftColor)?1:0)|(clear(s.borderTopColor)?2:0)|(clear(s.borderRightColor)?4:0)|(clear(s.borderBottomColor)?8:0),
      borderColors:[s.borderLeftColor,s.borderTopColor,s.borderRightColor,s.borderBottomColor],
      top:b.top-h.top,bottom:h.bottom-b.bottom,left:b.left-h.left,right:h.right-b.right,hidden:chip.hasAttribute('data-je-overflow'),clip:s.clipPath,
      tl:s.borderTopLeftRadius,tr:s.borderTopRightRadius,bl:s.borderBottomLeftRadius,br:s.borderBottomRightRadius};
  }), {rows,text});
}

test('Flush shares edge masks with native at all nine anchors, indicators and progress bars', async ({ page }) => {
  await setup(page);
  const results=await placeAll(page,cases);
  for(const [i,row] of cases.entries()){
    const result=results[i];
    expect(result.edges,JSON.stringify({row,result})).toBe(row.edges);
    if(row.slot==='tc')expect(result.top).toBeCloseTo(0,2);
    if(row.slot==='bc')expect(result.bottom).toBeCloseTo(row.progress,2);
    if(row.edges&2){expect(result.tl).toBe('0px');expect(result.tr).toBe('0px');}
    if(row.edges&8){expect(result.bl).toBe('0px');expect(result.br).toBe('0px');}
  }
});

test('Flush top centre moves below indicators only when its first chip cannot fit the gap', async ({ page }) => {
  await setup(page);
  const row={slot:'tc',indicator:true,progress:0};
  expect((await place(page,row)).top).toBe(0);
  const wide=await place(page,row,'WWWWWWWWWW');
  expect(wide.top).toBeGreaterThan(30);
  expect(wide.hidden).toBe(false);
  expect(wide.edges&2).toBe(0);
});

/** A top-centre row on a card with a count badge: the status chip alone, or behind a quality chip. */
async function topCentreStatus(page, edge, groups) {
  return page.evaluate(async ({ edge, groups }) => {
    const JE=JellyfinEnhanced,L=JE.core.tagLayout,host=document.querySelector('.je-tag-host'),surface=host.parentElement;
    for(const group of ['quality','status']) L.removeGroup(host,group);
    surface.querySelectorAll('.cardIndicators,.itemProgressBar').forEach(e=>e.remove());
    const box=document.createElement('div');box.className='cardIndicators';box.innerHTML='<div style="position:absolute;width:100%"><div class="countIndicator">2</div></div>';surface.append(box);
    Object.assign(JE.currentSettings,{tagEdgeSpacing:edge,tagLayouts:{corners:{groups:groups.map(group=>({group,slot:'tc'}))}}});
    L.invalidateSettings();
    for(const name of groups){
      const group=document.createElement('div');group.className=name==='status'?'status-overlay-container':'quality-overlay-container';
      group.innerHTML=name==='status'?'<span class="status-tag" style="display:block;width:170px;height:20px">Leaving soon</span>':'<span class="quality-overlay-label resolution" data-quality="4K">4K</span>';
      L.commitGroup(host,name,group);
    }
      L.flushFit();
    const chip=host.querySelector('.status-tag'),b=chip.getBoundingClientRect(),h=host.getBoundingClientRect(),badge=surface.querySelector('.countIndicator').getBoundingClientRect();
    return {top:b.top-h.top,hidden:chip.hasAttribute('data-je-overflow'),zIndex:getComputedStyle(host).zIndex,
      overBadge:b.right>badge.left&&b.bottom>badge.top&&b.top<badge.bottom};
  }, {edge,groups});
}

test('a Flush status tag too wide for the gap stays at the top edge, over the count badge', async ({ page }) => {
  await setup(page);
  // 170px of a 180px card: wider than the gap the 30px count badge leaves.
  const flush=await topCentreStatus(page,'flush',['status']);
  expect(flush.top).toBeCloseTo(0,2);
  expect(flush.hidden).toBe(false);
  expect(flush.overBadge).toBe(true);
  expect(flush.zIndex).toBe('3');
});

test('only a Flush row led by a status tag rides over the count badge', async ({ page }) => {
  await setup(page);
  // Any other wide first chip still moves below the badge.
  const wide=await place(page,{slot:'tc',indicator:true,progress:0},'WWWWWWWWWW');
  expect(wide.top).toBeGreaterThan(30);
  expect(await page.evaluate(()=>getComputedStyle(document.querySelector('.je-tag-host')).zIndex)).not.toBe('3');
  // A status tag behind another chip does not lead the row: the row keeps working around the badge.
  const behind=await topCentreStatus(page,'flush',['quality','status']);
  expect(behind.overBadge).toBe(false);
  // Other edge spacings keep their place under the badge layer.
  for(const edge of ['default','tight']){
    const spaced=await topCentreStatus(page,edge,['status']);
    expect(spaced.zIndex,edge).not.toBe('3');
    expect(spaced.top,edge).toBeGreaterThan(0);
  }
});

/** The count of Jellyfin 12: sized by the page's text, whatever size JE's tags have. */
const COUNT_CSS = `.cardIndicators { position:absolute; top:.225em; right:.225em }
  .cardScalable .cardIndicators > .countIndicator { position:static; box-sizing:border-box; font-size:88%; width:2em; height:2em }`;

test('a tag at the top right stands below the unwatched count: phone, desktop and TV, every size and spacing, resting or not', async ({ page }) => {
  await setup(page);
  await page.addStyleTag({ content: COUNT_CSS });
  for (const [screen, width, text] of [['phone', 390, 14.4], ['desktop', 1400, 14.88], ['TV', 1920, 20]]) {
    await page.setViewportSize({ width, height: 900 });
    const rows = await page.evaluate(text => {
      document.body.style.fontSize = `${text}px`;
      const JE = JellyfinEnhanced, L = JE.core.tagLayout, host = document.querySelector('.je-tag-host'), surface = host.parentElement, out = [];
      surface.querySelectorAll('.cardIndicators').forEach(e => e.remove());
      surface.prepend(Object.assign(document.createElement('div'), { className: 'cardIndicators', innerHTML: '<div class="countIndicator indicator">12</div>' }));
      const base = JE.currentSettings;
      const looks = [{ name: 'settings from before layouts', ...base, tagLayoutSettingsVersion: undefined, tagLayout: undefined, tagEdgeSpacing: undefined, tagLayouts: undefined, qualityTagsPosition: 'top-right' }];
      for (const tagEdgeSpacing of ['default', 'tight', 'flush']) for (const tagScale of ['smaller', 'default', 'larger', 'largest'])
        looks.push({ name: `${tagEdgeSpacing}, ${tagScale}`, ...base, tagEdgeSpacing, tagScale, tagLayouts: { corners: { groups: [{ group: 'quality', slot: 'tr' }] } } });
      for (const { name, ...settings } of looks) {
        JE.currentSettings = settings;
        L.invalidateSettings();
        const group = document.createElement('div');
        group.className = 'quality-overlay-container';
        group.innerHTML = '<span class="quality-overlay-label resolution" data-quality="4K">4K</span>';
        L.commitGroup(host, 'quality', group);
        L.flushFit();
        const chip = host.querySelector('.quality-overlay-label'), count = surface.querySelector('.countIndicator');
        for (const flow of [false, true]) {
          host.toggleAttribute('data-je-flow', flow);
          out.push({ name, flow, legacy: host.dataset.jeLegacy ?? '', slot: chip.closest('.je-tag-slot').dataset.jeSlot, room: chip.getBoundingClientRect().top - count.getBoundingClientRect().bottom });
        }
        host.removeAttribute('data-je-flow');
      }
      JE.currentSettings = base;
      return out;
    }, text);
    expect(rows.map(row => row.slot)).toEqual(Array(26).fill('tr'));
    expect(rows[0].legacy).toBe('1');
    expect(rows.filter(row => row.room < 1).map(row => `${row.name}${row.flow ? ', resting' : ''}: ${row.room.toFixed(1)}`), screen).toEqual([]);
    // It stays near the count too.
    expect(Math.max(...rows.map(row => row.room)), screen).toBeLessThan(20);
  }
});

test('the bar of the bands layout ends beside the unwatched count', async ({ page }) => {
  await setup(page);
  await page.addStyleTag({ content: COUNT_CSS });
  for (const [screen, width, text] of [['phone', 390, 14.4], ['desktop', 1400, 14.88], ['TV', 1920, 20]]) {
    await page.setViewportSize({ width, height: 900 });
    const rooms = await page.evaluate(text => {
      document.body.style.fontSize = `${text}px`;
      const JE = JellyfinEnhanced, L = JE.core.tagLayout, host = document.querySelector('.je-tag-host'), surface = host.parentElement;
      surface.querySelectorAll('.cardIndicators').forEach(e => e.remove());
      surface.prepend(Object.assign(document.createElement('div'), { className: 'cardIndicators', innerHTML: '<div class="countIndicator indicator">12</div>' }));
      return ['smaller', 'default', 'larger', 'largest'].map(tagScale => {
        Object.assign(JE.currentSettings, { tagLayout: 'bands', tagScale, tagLayouts: { bands: { groups: [{ group: 'quality', slot: 'top' }] } } });
        L.invalidateSettings();
        const group = document.createElement('div');
        group.className = 'quality-overlay-container';
        group.innerHTML = '<span class="quality-overlay-label resolution" data-quality="4K">4K</span>';
        L.commitGroup(host, 'quality', group);
        L.flushFit();
        const bar = host.querySelector('.je-tag-slot[data-je-slot="top"]');
        return surface.querySelector('.countIndicator').getBoundingClientRect().left - (bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight));
      });
    }, text);
    expect(rooms.filter(room => room < 1), `${screen}: ${rooms}`).toEqual([]);
  }
});

test('the tag at the middle of a side moves out of the way of a corner stack that reaches it, and stays there otherwise', async ({ page }) => {
  await setup(page);
  // [corner stack, its height, the other corner's height, where the middle tag of 20px belongs on a card of 270px, gap 4px]
  const cases = [['t', 100, 0, 'middle'], ['t', 140, 0, 144], ['b', 140, 0, 106], ['t', 140, 90, 144], ['t', 140, 115, 'as before']];
  // It never goes up under the unwatched count (its lower edge is at 30px): there it stays where it was.
  const counted = [['b', 215, 0, 31], ['b', 220, 0, 'as before']];
  for (const [side, count, list] of [['l', false, cases], ['r', false, cases], ['r', true, counted]]) for (const [corner, height, other, where] of list) {
    const at = await page.evaluate(({ side, count, corner, height, other }) => {
      const JE = JellyfinEnhanced, L = JE.core.tagLayout, host = document.querySelector('.je-tag-host');
      for (const group of ['quality', 'status', 'genre']) L.removeGroup(host, group);
      host.parentElement.querySelectorAll('.cardIndicators').forEach(e => e.remove());
      if (count) host.parentElement.prepend(Object.assign(document.createElement('div'), { className: 'cardIndicators', innerHTML: '<div class="countIndicator">2</div>' }));
      const opposite = corner === 't' ? 'b' : 't';
      JE.currentSettings.tagLayouts = { corners: { groups: [{ group: 'quality', slot: corner + side }, { group: 'genre', slot: opposite + side }, { group: 'status', slot: 'm' + side }] } };
      L.invalidateSettings();
      const put = (name, chip, tall) => {
        if (!tall) return;
        const group = document.createElement('div');
        group.className = `${name}-overlay-container`;
        group.innerHTML = `<span class="${chip}" ${name === 'quality' ? 'data-quality="4K"' : ''} style="display:block;box-sizing:border-box;width:30px;height:${tall}px"></span>`;
        L.commitGroup(host, name, group);
      };
      put('quality', 'quality-overlay-label', height);
      put('genre', 'genre-tag', other);
      put('status', 'status-tag', 20);
      L.flushFit();
      L.flushFit();
      return host.querySelector('.status-tag').getBoundingClientRect().top - host.getBoundingClientRect().top;
    }, { side, count, corner, height, other });
    expect(at, JSON.stringify({ side, count, corner, height, other })).toBeCloseTo(where === 'middle' ? 125 : where === 'as before' ? 135 : where, 0);
  }
});

test('Flush mixed-height centre rows align chips on the touching edge', async ({page}) => {
  await setup(page);
  for (const slot of ['tc', 'bc']) {
    await place(page, {slot,indicator:false,progress:0});
    const rows = await page.evaluate(async slot => {
      const JE=JellyfinEnhanced,host=document.querySelector('.je-tag-host');
      const group=document.createElement('div');group.className='status-overlay-container';
      group.innerHTML='<span class="status-tag" style="display:block;width:40px;height:32px">Added</span>';
      JE.currentSettings.tagLayouts.corners.groups.push({group:'status',slot});JE.core.tagLayout.invalidateSettings();
      JE.core.tagLayout.commitGroup(host,'status',group);
      JE.core.tagLayout.flushFit();
      const h=host.getBoundingClientRect();
      return [...host.querySelectorAll('.quality-overlay-label,.status-tag')].map(c=>{const r=c.getBoundingClientRect();return {top:r.top-h.top,bottom:h.bottom-r.bottom};});
    },slot);
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(slot==='tc'?row.top:row.bottom).toBeCloseTo(0,2);
  }
});


test('scoped presets, Poster, group and label colours keep only inward Flush borders', async ({ page }) => {
  await setup(page);
  await loadScripts(page, ['tags/tag-styles.js']);
  await page.evaluate(() => {
    const card = document.querySelector('.card'), scope = document.createElement('div');
    scope.id = 'jeTaPreviewBody'; scope.setAttribute('data-je-tag-styles-scope', '');
    card.before(scope); scope.append(card);
    card.setAttribute('data-je-poster-colour', ''); card.style.setProperty('--je-tag-border', 'rgb(0, 255, 0)');
  });
  for (const model of [
    { quality: { '*': { border: 'rgba(255, 0, 0, 1)' } } }, // resolved bordered preset / group
    { preset: 'poster' },
    { preset: 'poster', quality: { '*': { border: 'rgba(255, 0, 0, 1)' } } },
    { quality: { '4K': { border: 'rgba(255, 0, 0, 1)' } } },
  ]) for (const order of ['before', 'after']) {
    await page.evaluate(({ model, order }) => {
      document.getElementById('scoped-colours')?.remove();
      const sheet = document.createElement('style'); sheet.id = 'scoped-colours';
      sheet.textContent = JellyfinEnhanced.tagStyles.buildCss(model, '#jeTaPreviewBody');
      if (order === 'before') document.head.prepend(sheet); else document.head.append(sheet);
    }, {model,order});
    const rows = ['tc', 'bc', 'tl', 'tr', 'bl', 'br'].map(slot => ({slot,indicator:false,progress:0,edges: {tc:2,bc:8,tl:3,tr:6,bl:9,br:12}[slot]}));
    for (const [i, result] of (await placeAll(page, rows)).entries()) {
      const row = rows[i];
      expect(result.edges, JSON.stringify({model,order,slot:row.slot,result})).toBe(row.edges);
      const inward = result.borderColors.filter((_,i) => !(row.edges & [1,2,4,8][i]));
      expect(inward).toEqual(inward.map(() => model.quality ? 'rgb(255, 0, 0)' : 'rgb(0, 255, 0)'));
    }
  }
});

// More chips sit directly in the slot; they have no group wrapper.
test('Flush tabs retain edge suppression beside scoped per-genre colours and Poster ancestry', async ({ page }) => {
  await setup(page);
  await loadScripts(page, ['tags/tag-styles.js', 'tags/genretags.js']);
  await page.evaluate(() => {
    JellyfinEnhanced.initializeGenreTags();
    const card = document.querySelector('.card'), scope = document.createElement('div');
    scope.id = 'jeTaPreviewBody'; scope.setAttribute('data-je-tag-styles-scope', '');
    card.before(scope); scope.append(card); card.setAttribute('data-je-poster-colour', '');
    const style = document.createElement('style');
    style.textContent = JellyfinEnhanced.tagStyles.buildCss({ preset: 'poster', quality: { '*': { border: 'rgba(255, 0, 0, 1)' } }, genre: { animation: { background: 'rgba(18, 52, 86, 1)', border: 'rgba(255, 0, 0, 1)' } } }, '#jeTaPreviewBody');
    document.head.append(style);
  });
  for (const slot of ['tl', 'tc', 'tr', 'bl', 'bc', 'br']) {
    const result = await page.evaluate(async slot => {
      const JE = JellyfinEnhanced, L = JE.core.tagLayout, host = document.querySelector('.je-tag-host');
      for (const group of ['quality', 'genre']) L.removeGroup(host, group);
      JE.currentSettings.tagLayouts = { corners: { groups: [{ group: 'genre', slot }] } };
      const group = document.createElement('div'); group.className = 'genre-overlay-container';
      group.innerHTML = '<span class="genre-tag" data-je-genre="animation"><span class="genre-text">Animation</span></span>';
      L.invalidateSettings(); L.commitGroup(host, 'genre', group);
      L.flushFit();
      const s = getComputedStyle(host.querySelector('.genre-tag'));
      return { bg: s.backgroundColor, borders: [s.borderLeftColor, s.borderTopColor, s.borderRightColor, s.borderBottomColor], shadow: s.boxShadow, clip: s.clipPath,
        radii: [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius] };
    }, slot);
    const edges = { tl: 3, tc: 2, tr: 6, bl: 9, bc: 8, br: 12 }[slot];
    expect(result.bg).toBe('rgb(18, 52, 86)');
    // Genre chips sit flat against the edge like every tab: touching sides lose their border and rounding.
    expect(result.shadow).not.toBe('none');
    expect(result.borders).toEqual([1, 2, 4, 8].map(side => edges & side ? 'rgba(0, 0, 0, 0)' : 'rgb(255, 0, 0)'));
    const flat = [edges & 3, edges & 6, edges & 12, edges & 9];
    expect(result.radii.map(radius => radius === '0px')).toEqual(flat.map(Boolean));
    // The name floats outside the chip, so an inward side must not cut it the way a tab's 12px shadow clip would.
    expect(result.clip).not.toContain('-12px');
    await page.evaluate(() => JellyfinEnhanced.core.tagLayout.removeGroup(document.querySelector('.je-tag-host'), 'genre'));
    const tab = await place(page, { slot, indicator: false, progress: 0 });
    expect(tab.borderColors).toEqual([1, 2, 4, 8].map(side => edges & side ? 'rgba(0, 0, 0, 0)' : 'rgb(255, 0, 0)'));
    expect(tab.clip).not.toBe('none');
  }
});

test('Flush lone labels stay visible and mixed centre rows treat +N as an edge chip', async ({ page }) => {
  await setup(page);
  for (const slot of ['tc', 'bc']) for (const mixed of [false, true]) for (const progress of [0, 4]) {
    await place(page, {slot,progress,indicator:false});
    const result = await page.evaluate(async ({slot,mixed}) => {
      const L=JellyfinEnhanced.core.tagLayout, host=document.querySelector('.je-tag-host');
      const group=document.createElement('div');group.className='quality-overlay-container';
      group.innerHTML=(mixed?'<span class="quality-overlay-label">4K</span>':'')+'<span class="quality-overlay-label">'+ 'W'.repeat(100)+'</span>';
      L.commitGroup(host,'quality',group);
      L.flushFit();
      const more=host.querySelector('.je-tag-more'),chip=mixed?more:host.querySelector('.quality-overlay-label'),s=getComputedStyle(chip),b=chip.getBoundingClientRect(),h=host.getBoundingClientRect();
      return {text:more.textContent,hidden:more.hasAttribute('data-je-overflow'),chipHidden:chip.hasAttribute('data-je-overflow'),top:b.top-h.top,bottom:h.bottom-b.bottom,
        border:slot==='tc'?s.borderTopColor:s.borderBottomColor, radius:slot==='tc'?s.borderTopLeftRadius:s.borderBottomLeftRadius,clip:s.clipPath};
    },{slot,mixed});
    expect(result.hidden).toBe(!mixed);expect(result.chipHidden).toBe(false);
    if(mixed)expect(result.text).toBe('+1');
    expect(result.border).toBe('rgba(0, 0, 0, 0)');expect(result.radius).toBe('0px');expect(result.clip).not.toBe('none');
    expect(slot==='tc'?result.top:result.bottom).toBeCloseTo(slot==='tc'?0:progress,2);
  }
});

test('Flush direct overflow chips at corners keep the same side treatment as group chips', async ({page}) => {
  await setup(page);
  for(const slot of ['tl','tr','bl','br']) for(const mixed of [false,true]) {
    await place(page,{slot,progress:0,indicator:false});
    const result=await page.evaluate(({slot,mixed})=>{
      const container=document.querySelector(`[data-je-slot="${slot}"]`);
      if(!mixed)container.replaceChildren();
      const more=document.createElement('span');more.className='je-tag-more';more.textContent='+1';container.append(more);
      const s=getComputedStyle(more);
      return {side:slot.endsWith('l')?s.borderLeftColor:s.borderRightColor,
        edge:slot.startsWith('t')?s.borderTopColor:s.borderBottomColor,clip:s.clipPath};
    },{slot,mixed});
    expect(result.side).toBe('rgba(0, 0, 0, 0)');expect(result.clip).not.toBe('none');
    expect(result.edge==='rgba(0, 0, 0, 0)').toBe(!mixed);
  }
});

test('Flush Rating and Awards keep inner rings at centre and remove only touching sides', async ({page}) => {
  await setup(page);
  await loadScripts(page, ['tags/tag-styles.js']);
  await page.addStyleTag({content:'.rating-tag,.awards-tag{display:block;box-sizing:border-box;width:80px;height:24px;position:relative;border-radius:4px;background:#000}'});
  const slots=['tl','tc','tr','ml','c','mr','bl','bc','br'];
  for(const scoped of [false,true]) for(const group of ['rating','awards']) {
    // The nine placements, one after another on the live card; a copy of each finished card stays for one picture of all.
    const rects=await page.evaluate(({scoped,group,slots})=>{
      const JE=JellyfinEnhanced,L=JE.core.tagLayout;
      const card=document.querySelector('.card');card.id='jeTaPreviewBody';
      if(scoped)card.setAttribute('data-je-tag-styles-scope','');else card.removeAttribute('data-je-tag-styles-scope');
      document.getElementById('ring-colours')?.remove();
      const sheet=document.createElement('style');sheet.id='ring-colours';
      const c={border:'rgba(255, 0, 0, 1)',background:'rgba(0, 0, 0, 1)'};
      sheet.textContent=JE.tagStyles.buildCss(group==='rating'?{rating:{community:c}}:{awards:{oscar:c}},scoped?'#jeTaPreviewBody':undefined);document.head.append(sheet);
      document.getElementById('finished')?.remove();
      const finished=document.createElement('div');finished.id='finished';document.body.append(finished);
      const chipOf=root=>root.querySelector('.'+(group==='rating'?'rating-tag':'awards-tag'));
      const boxOf=(chip,origin)=>{const r=chip.getBoundingClientRect(),o=origin.getBoundingClientRect();return [r.x-o.x,r.y-o.y,r.width,r.height];};
      return slots.map((slot,i)=>{
        const host=document.querySelector('.je-tag-host');
        L.clearCard(host);
        JE.currentSettings.tagLayouts={corners:{groups:[{group,slot}]}};L.invalidateSettings();
        const wrapper=document.createElement('div');wrapper.className=group+'-overlay-container';
        wrapper.innerHTML=group==='rating'?'<span class="rating-tag rating-tag-tmdb"></span>':'<span class="awards-tag" data-je-award="oscar"></span>';
        const nextHost=card.querySelector('.je-tag-host');L.commitGroup(nextHost||card.querySelector('.cardImageContainer'),group,wrapper);
        L.flushFit();
        const copy=card.cloneNode(true);
        copy.style.cssText+=`;position:absolute;width:180px;left:${200+i%3*200}px;top:${Math.floor(i/3)*300}px`;
        finished.append(copy);
        const chip=chipOf(copy),r=chip.getBoundingClientRect();
        return {x:r.x,y:r.y,w:r.width,h:r.height,offset:getComputedStyle(chip).outlineOffset,
          moved:boxOf(chip,copy).map((v,k)=>Math.abs(v-boxOf(chipOf(card),card)[k])).some(d=>d>.01)};
      });
    },{scoped,group,slots});
    for(const rect of rects){expect(rect.offset).toBe('-1px');expect(rect.moved,'the copy lies as the live card does').toBe(false);}
    const screenshot = (await page.screenshot({scale: 'css', clip: {x:0,y:0,width:820,height:900}})).toString('base64');
    const pixels = await page.evaluate(async ({screenshot, rects}) => {
      const image = new Image();
      image.src = `data:image/png;base64,${screenshot}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      // Match Python's ties-to-even rounding at fractional chip boundaries.
      const round = value => {
        const floor = Math.floor(value);
        return value - floor === 0.5 ? floor + (floor % 2) : Math.round(value);
      };
      return rects.map(({x, y, w, h}) => [[x,y+h/2],[x+w/2,y],[x+w-1,y+h/2],[x+w/2,y+h-1]].map(([a,b]) => {
        const [red, green] = context.getImageData(round(a), round(b), 1, 1).data;
        return red > 200 && green < 60;
      }));
    }, {screenshot, rects});
    for(const [i,slot] of slots.entries()){
      const edges={tl:3,tc:2,tr:6,ml:1,c:0,mr:4,bl:9,bc:8,br:12}[slot];
      expect(pixels[i],JSON.stringify({scoped,group,slot,rect:rects[i]})).toEqual([1,2,4,8].map(side=>!(edges&side)));
    }
  }
});

/** A narrow poster with production Status styling at the maintainer's size/gap. */
async function sideStatus(page, row, label = row.label) {
  return page.evaluate(async ({row,label}) => {
    const JE=JellyfinEnhanced,L=JE.core.tagLayout,host=document.querySelector('.je-tag-host');
    for(const group of ['quality','status']) L.removeGroup(host,group);
    Object.assign(JE.currentSettings,{tagScale:'smaller',tagGap:'tight',tagLabelDensity:'compact',tagEdgeSpacing:row.edge,
      tagLayouts:{corners:{groups:[{group:'status',slot:row.slot},{group:'quality',slot:row.opposite?(row.slot==='ml'?'mr':'ml'):'off'}]}}});
    L.invalidateSettings();
    const status=document.createElement('div');status.className='status-overlay-container';
    const badge=document.createElement('span');badge.className='status-tag';badge.textContent=label;status.append(badge);
    L.commitGroup(host,'status',status);
    if(row.opposite){const q=document.createElement('div');q.className='quality-overlay-container';q.innerHTML='<span class="quality-overlay-label">Dolby Vision</span>';L.commitGroup(host,'quality',q);}
      
    const passes=[];
    for(let i=0;i<3;i++){
      L.refreshPresentation(host);L.flushFit();
      const live=host.querySelector('.status-tag'),s=live.closest('[data-je-slot]'),b=live.getBoundingClientRect(),h=host.getBoundingClientRect(),more=s.querySelector('.je-tag-more'),q=host.querySelector('.quality-overlay-label'),qb=q?.getBoundingClientRect();
      passes.push({hidden:live.hasAttribute('data-je-overflow'),slotHidden:s.hasAttribute('data-je-overflow'),moreHidden:!more||more.hasAttribute('data-je-overflow'),
        budget:parseFloat(s.style.getPropertyValue('--je-anchor-width')),width:b.width,left:b.left-h.left,right:h.right-b.right,
        truncated:live.hasAttribute('data-je-fit-width'),ellipsis:getComputedStyle(live).textOverflow,
        overlap:qb?Math.min(b.right,qb.right)-Math.max(b.left,qb.left):0});
    }
    return passes;
  },{row,label});
}

test('Status at middle sides retains its label on a narrow poster and reserves the opposite side at 420', async ({page}) => {
  await setup(page);
  await page.setViewportSize({width:420,height:900});
  await loadScripts(page, ['tags/status-vocabulary.js','tags/statustags.js']);
  await page.evaluate(()=>JellyfinEnhanced.initializeStatusTags());
  const rows=require('../fixtures/side-status-fit.json');
  for(const row of rows) for(const label of [row.label,'W'.repeat(100)]) {
    const passes=await sideStatus(page,row,label);
    for(const p of passes){
      expect(p.hidden,JSON.stringify({row,label,p})).toBe(false);expect(p.slotHidden).toBe(false);expect(p.moreHidden).toBe(true);
      expect(p.budget).toBeCloseTo(row.budget,2);expect(p.width).toBeLessThanOrEqual(row.budget+.02);
      if(row.opposite||label.length===100){expect(p.truncated).toBe(true);expect(p.ellipsis).toBe('ellipsis');}
      if(!row.opposite&&label===row.label)expect(p.width).toBeGreaterThan(90);
      if(row.opposite)expect(p.overlap).toBeLessThanOrEqual(-2.5);
    }
    expect(passes[2]).toEqual(passes[0]);
  }
});

test('all nine anchors retain a lone oversized Status label without a +1 chip',async ({page})=>{
  await setup(page);await page.setViewportSize({width:420,height:900});
  await loadScripts(page, ['tags/status-vocabulary.js','tags/statustags.js']);
  await page.evaluate(()=>JellyfinEnhanced.initializeStatusTags());
  for(const slot of ['tl','tc','tr','ml','c','mr','bl','bc','br']){
    await sideStatus(page,{slot,opposite:false,edge:'flush'},'W'.repeat(100));
    const result=await page.evaluate(()=>{const c=document.querySelector('.status-tag'),s=c.closest('[data-je-slot]'),more=s.querySelector('.je-tag-more');return {hidden:c.hasAttribute('data-je-overflow'),slotHidden:s.hasAttribute('data-je-overflow'),moreVisible:!!more&&!more.hasAttribute('data-je-overflow')};});
    expect(result).toEqual({hidden:false,slotHidden:false,moreVisible:false});
  }
});
