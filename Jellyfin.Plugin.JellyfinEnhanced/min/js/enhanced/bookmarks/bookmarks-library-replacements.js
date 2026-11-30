(() => {
"use strict";(()=>{function L(o){let c=window.JellyfinEnhanced?.core?.sharedModules?.[o];if(!c)throw new Error(`${o} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return c}function I(o,c){return o[c]}var B=L("features/bookmarks/host");var F=I(B,"bookmarksHost");var N=I(B,"readItems");function b(o,c){let x=o.querySelector(c);if(!x)throw new Error("Missing bookmark control: "+c);return x}var W=L("features/bookmarks/lifetime"),D=I(W,"createLifetime");var{ctx:g,host:se,getApi:q}=F();function Q(o){let c=D(g,"library-replacements");c.listen(document,"viewshow",c.cancelPending,!0);let x=c.timeout,P=g.own.bookmarksLibrary=g.own.bookmarksLibrary||{};if(!o?.pluginConfig?.BookmarksEnabled)return;let A=(...e)=>{let s=P.renderBookmarksLibrary;if(!s)throw new Error("Missing bookmark module: renderBookmarksLibrary");return s(...e)},k=o.escapeHtml,T="🪼 Jellyfin Enhanced: Bookmarks Library:",$="Movie,Series,Episode,Video,MusicVideo",M=500,E=e=>e.LocationType!=="Virtual";async function O(e,s){let m=q(),a=new URLSearchParams({userId:m.getCurrentUserId()||"",...s}).toString();return N(await o.core.api.fetch(m.getUrl(`${e}?${a}`)))}async function z(e){let s=[],m=new Set;for(let a=0;;a+=M){let t=await O("Items",{Recursive:"true",Fields:"ProviderIds",SortBy:"DateCreated",SortOrder:"Descending",...e,Limit:String(M),StartIndex:String(a)}),d=t.filter(i=>!m.has(i.Id));for(let i of d)m.add(i.Id),s.push(i);if(t.length<M||d.length===0)break}return s.filter(E)}let R=async e=>(await O(`Shows/${encodeURIComponent(e)}/Episodes`,{Fields:"ProviderIds"})).filter(E);async function U({tmdbId:e,tvdbId:s,mediaType:m,seasonNumber:a=null,episodeNumber:t=null}){if(!e&&!s)return[];let d=u=>!!e&&u.ProviderIds?.Tmdb===String(e)||!!s&&u.ProviderIds?.Tvdb===String(s),i=async(u,v={})=>(await z({IncludeItemTypes:u,...v})).filter(d);if(m==="movie")return i("Movie");if(m!=="tv")return i($);let f=await i("Series");if(t==null)return f;let w=u=>u.ParentIndexNumber===a&&u.IndexNumber===t,h=[];for(let u of f)h.push(...(await R(u.Id)).filter(w));if(h.length>0||!s)return h;let y=a!=null?{ParentIndexNumber:String(a),IndexNumber:String(t)}:{};return(await i("Episode",y)).filter(w)}async function V(e,s){let m=c.current();s.disabled=!0;let a;try{a=await U(e.details)}catch(t){console.error(`${T} Failed to search for replacement:`,t),a=null}m()&&(K(e,a),s.disabled=!1)}function K(e,s){let m=c.current(),a=q();if(!a)return;let t=document.createElement("div"),d=()=>m()&&t.isConnected;t.className="je-bm-library-modal-overlay",t.style.cssText="position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.9); z-index: 10000; display: flex; align-items: center; justify-content: center; opacity: 0; transition: opacity 0.2s;",t.innerHTML=`
      <div class="je-bm-library-modal-container je-replacement-modal-container">
        <button class="je-bm-library-modal-close">×</button>
        <div class="je-bm-library-modal-content" style="padding: 28px;">
          <div class="je-bookmarks-modal-header">
            <span class="material-icons" aria-hidden="true" style="font-size: 48px; color: #4caf50; flex-shrink: 0;">find_replace</span>
            <div style="flex: 1;">
              <h2 class="je-modal-title">${o.t("bookmark_find_replacement")}</h2>
              <p class="je-modal-subtitle">Migrate ${e.bookmarks.length} bookmark(s) from the old item to a new version</p>
            </div>
          </div>

          <div class="je-modal-warning-box">
            <div class="je-modal-warning-label">Old Item (Missing)</div>
            <div class="je-modal-item-name">${k(e.details.name)}</div>
            <div class="je-modal-item-meta">TMDB: ${k(e.details.tmdbId||"N/A")} • Item ID: ${k(e.details.itemId.substring(0,16))}...</div>
          </div>

          <form class="je-replacement-search">
            <input type="search" class="je-input" placeholder="${o.t("bookmark_search_library")}" aria-label="${o.t("bookmark_search_library")}">
            <button type="submit" class="je-btn-action" title="${o.t("bookmark_search_library")}">
              <span class="material-icons" aria-hidden="true" style="font-size: 18px;">search</span>
            </button>
          </form>

          <div class="je-replacement-section-title">Select Replacement:</div>
          <div class="je-replacement-options"></div>
        </div>
        <div class="je-modal-actions-padded">
          <button class="je-modal-btn-cancel-alt je-bookmark-btn-cancel">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">close</span>
            <span>Cancel</span>
          </button>
          <button class="je-modal-btn-submit je-bookmark-btn-submit" disabled>
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">swap_horiz</span>
            <span>${o.t("bookmark_migrate")}</span>
          </button>
        </div>
      </div>
    `,document.body.appendChild(t);let i=b(t,".je-replacement-options"),f=b(t,".je-bookmark-btn-submit"),w=b(t,".je-replacement-search input");w.value=e.details.name||"";let h=[],y=null,u=0;function v(r){if(h=r??[],y=null,f.disabled=!0,!r||r.length===0){i.innerHTML=`<div class="replacement-option-meta">${o.t(r?"bookmark_no_replacement":"bookmark_search_failed")}</div>`;return}i.innerHTML=r.map((n,p)=>{let l=a.getImageUrl(n.Id,{type:"Primary",maxWidth:120,tag:n.ImageTags?.Primary}),C=[n.Type==="Episode"?`${n.SeriesName||""} S${n.ParentIndexNumber??"?"}:E${n.IndexNumber??"?"}`:"",n.ProductionYear].filter(Boolean).join(" • ");return`
          <button type="button" class="replacement-option" data-item-index="${Number(p)}">
            ${l?`<img src="${k(l)}" alt="">`:'<div class="replacement-option-placeholder"></div>'}
            <div class="replacement-option-info">
              <div class="replacement-option-name">${k(n.Name)}</div>
              <div class="replacement-option-meta">${k(C)}</div>
              <div class="replacement-option-meta">Item ID: ${k(n.Id.substring(0,16))}...</div>
            </div>
            <span class="material-icons replacement-option-check" aria-hidden="true">${n.Type==="Series"?"chevron_right":"check_circle"}</span>
          </button>
        `}).join("")}async function H(r){let n=++u;v([]),i.textContent="…";let p;try{p=await r()}catch(l){console.error(`${T} Failed to search the library:`,l),p=null}n===u&&d()&&v(p)}v(s);let j=c.modal(t);b(t,".je-bm-library-modal-close").addEventListener("click",j),b(t,".je-bookmark-btn-cancel").addEventListener("click",j),t.addEventListener("click",r=>{r.target===t&&j()}),b(t,".je-replacement-search").addEventListener("submit",r=>{if(r.preventDefault(),!d())return;let n=w.value.trim();n&&H(async()=>(await O("Items",{Recursive:"true",SearchTerm:n,IncludeItemTypes:$,Limit:"50"})).filter(E))}),i.addEventListener("click",r=>{if(!d())return;let n=r.target instanceof Element?r.target.closest(".replacement-option"):null;if(!n)return;let p=h[Number(n.dataset.itemIndex)];if(p){if(p.Type==="Series"){let{seasonNumber:l,episodeNumber:_}=e.details,C=S=>S.ParentIndexNumber===l&&S.IndexNumber===_;H(async()=>(await R(p.Id)).sort((S,Y)=>Number(C(Y))-Number(C(S))));return}y=p,i.querySelectorAll(".replacement-option").forEach(l=>{l.classList.toggle("selected",l===n),l.setAttribute("aria-pressed",String(l===n))}),f.disabled=!1}}),f.addEventListener("click",async()=>{if(d()&&y){f.disabled=!0,b(f,"span:last-child").textContent="Migrating...";try{let r=await g.own.bookmarks.itemDetails(y.Id);if(!d())return;if(!r)throw new Error("Could not load the selected item");let n={...r,tmdbId:r.tmdbId||e.details.tmdbId||null,tvdbId:r.tvdbId||e.details.tvdbId||null},p=await g.own.bookmarks.syncBookmarks(e.bookmarks,n,0,{replaceOriginals:!0});if(!d())return;d()&&o.toast(o.t("bookmark_migrated").replace("{count}",String(p.length)).replace("{name}",()=>k(r.name||"")),4e3),j();let l=document.querySelector(".sections.bookmarks");l&&x(()=>A(l),500)}catch(r){console.error("Migration failed:",r),d()&&o.toast(o.t("bookmark_migration_failed"),3e3),f.disabled=!1,b(f,"span:last-child").textContent=o.t("bookmark_migrate")}}}),x(()=>t.style.opacity="1",10)}Object.assign(P,{findAndOfferReplacement:V})}Q(g.core);})();
})();
