(() => {
"use strict";(()=>{function L(e){let l=window.JellyfinEnhanced?.core?.sharedModules?.[e];if(!l)throw new Error(`${e} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return l}function P(e,l){return e[l]}var R=L("features/bookmarks/host");var H=P(R,"bookmarksHost");var N=P(R,"readItems");function y(e,l){let _=e.querySelector(l);if(!_)throw new Error("Missing bookmark control: "+l);return _}var z=L("features/bookmarks/lifetime"),F=P(z,"createLifetime");var{ctx:I,getApi:B}=H();function K(e){let l=F(I,"library-replacements");l.listen(document,"viewshow",l.cancelPending,!0);let _=I.own.bookmarksLibrary=I.own.bookmarksLibrary||{};if(!e?.pluginConfig?.BookmarksEnabled)return;let b=e.escapeHtml,q="\u{1FABC} Jellyfin Enhanced: Bookmarks Library:",$="Movie,Series,Episode,Video,MusicVideo",M=500,O=o=>o.LocationType!=="Virtual";async function T(o,m){let i=B(),r=new URLSearchParams({userId:i.getCurrentUserId()||"",...m}).toString();return N(await e.core.api.fetch(i.getUrl(`${o}?${r}`)))}async function D(o){let m=[],i=new Set;for(let r=0;;r+=M){let u=await T("Items",{Recursive:"true",Fields:"ProviderIds",SortBy:"DateCreated",SortOrder:"Descending",...o,Limit:String(M),EnableTotalRecordCount:"false",StartIndex:String(r)}),d=u.filter(p=>!i.has(p.Id));for(let p of d)i.add(p.Id),m.push(p);if(u.length<M||d.length===0)break}return m.filter(O)}let E=async o=>(await T(`Shows/${encodeURIComponent(o)}/Episodes`,{Fields:"ProviderIds"})).filter(O);async function U({name:o,tmdbId:m,tvdbId:i,mediaType:r,seasonNumber:u=null,episodeNumber:d=null}){if(!m&&!i)return[];let p=a=>!!m&&a.ProviderIds?.Tmdb===String(m)||!!i&&a.ProviderIds?.Tvdb===String(i),v=async(a,t={})=>(await D({IncludeItemTypes:a,...t})).filter(p),x=r==="tv"&&d!=null,k=a=>a.ParentIndexNumber===u&&a.IndexNumber===d,j=x?"Episode":r==="tv"?"Series":r==="movie"?"Movie":$;if(o){let a=(await T("Items",{Recursive:"true",Fields:"ProviderIds",SearchTerm:o,IncludeItemTypes:j,Limit:"50",EnableTotalRecordCount:"false"})).filter(t=>O(t)&&p(t)&&(!x||k(t)));if(a.length)return a}if(r!=="tv")return v(j);let C=await v("Series");if(!x)return C;let g=[];for(let a of C)g.push(...(await E(a.Id)).filter(k));if(g.length>0||!i)return g;let S=u!=null?{ParentIndexNumber:String(u),IndexNumber:String(d)}:{};return(await v("Episode",S)).filter(k)}function A(o){let m=l.current(),i=B();if(!i)return;let r=document.createElement("div"),u=()=>m()&&r.isConnected;r.className="je-bm-library-modal-overlay",r.innerHTML=`
      <div class="je-bm-library-modal-container je-replacement-modal-container">
        <button class="je-bm-library-modal-close" aria-label="${e.escapeHtml(e.t("awards_close"))}">\xD7</button>
        <div class="je-bm-library-modal-content" style="padding: 28px;">
          <div class="je-bookmarks-modal-header">
            <span class="material-icons" aria-hidden="true" style="font-size: 48px; color: #4caf50; flex-shrink: 0;">find_replace</span>
            <div style="flex: 1;">
              <h2 class="je-modal-title">${e.t("bookmark_find_replacement")}</h2>
              <p class="je-modal-subtitle">${e.escapeHtml(e.t("bookmark_migrate_subtitle",{count:o.bookmarks.length}))}</p>
            </div>
          </div>

          <div class="je-modal-warning-box">
            <div class="je-modal-warning-label">${e.escapeHtml(e.t("bookmark_old_item"))}</div>
            <div class="je-modal-item-name">${b(o.details.name||e.t("requests_unknown"))}</div>
            <div class="je-modal-item-meta">TMDB: ${b(o.details.tmdbId||"\u2013")} \u2022 ${b(e.t("bookmark_item_id"))}: ${b(o.details.itemId.substring(0,16))}...</div>
          </div>

          <form class="je-replacement-search">
            <input type="search" class="je-input" placeholder="${e.t("bookmark_search_library")}" aria-label="${e.t("bookmark_search_library")}">
            <button type="submit" class="je-btn-action" title="${e.t("bookmark_search_library")}">
              <span class="material-icons" aria-hidden="true" style="font-size: 18px;">search</span>
            </button>
          </form>

          <div class="je-replacement-section-title">${e.escapeHtml(e.t("bookmark_select_replacement"))}</div>
          <div class="je-replacement-options"></div>
        </div>
        <div class="je-modal-actions-padded">
          <button class="je-modal-btn-cancel-alt je-bookmark-btn-cancel">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">close</span>
            <span>${e.escapeHtml(e.t("remove_confirm_cancel"))}</span>
          </button>
          <button class="je-modal-btn-submit je-bookmark-btn-submit" disabled>
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">swap_horiz</span>
            <span>${e.t("bookmark_migrate")}</span>
          </button>
        </div>
      </div>
    `,document.body.appendChild(r);let d=y(r,".je-replacement-options"),p=y(r,".je-bookmark-btn-submit"),v=y(r,".je-replacement-search input");v.value=o.details.name||"";let x=[],k=null,j=0;function C(t){if(x=t??[],k=null,p.disabled=!0,!t||t.length===0){d.innerHTML=`<div class="replacement-option-meta">${e.t(t?"bookmark_no_replacement":"bookmark_search_failed")}</div>`;return}d.innerHTML=t.map((n,c)=>{let s=i.getImageUrl(n.Id,{type:"Primary",maxWidth:120,tag:n.ImageTags?.Primary}),h=[n.Type==="Episode"?`${n.SeriesName||""} S${n.ParentIndexNumber??"?"}:E${n.IndexNumber??"?"}`:"",n.ProductionYear].filter(Boolean).join(" \u2022 ");return`
          <button type="button" class="replacement-option" data-item-index="${Number(c)}">
            ${s?`<img src="${b(s)}" alt="">`:'<div class="replacement-option-placeholder"></div>'}
            <div class="replacement-option-info">
              <div class="replacement-option-name">${b(n.Name)}</div>
              <div class="replacement-option-meta">${b(h)}</div>
              <div class="replacement-option-meta">${b(e.t("bookmark_item_id"))}: ${b(n.Id.substring(0,16))}...</div>
            </div>
            <span class="material-icons replacement-option-check" aria-hidden="true">${n.Type==="Series"?"chevron_right":"check_circle"}</span>
          </button>
        `}).join("")}async function g(t){let n=++j;C([]),d.textContent="\u2026";let c;try{c=await t()}catch(s){console.error(`${q} Failed to search the library:`,s),c=null}n===j&&u()&&C(c)}g(()=>U(o.details));let S=l.modal(r);y(r,".je-bm-library-modal-close").addEventListener("click",S),y(r,".je-bookmark-btn-cancel").addEventListener("click",S),y(r,".je-replacement-search").addEventListener("submit",t=>{if(t.preventDefault(),!u())return;let n=v.value.trim();n&&g(async()=>(await T("Items",{Recursive:"true",SearchTerm:n,IncludeItemTypes:$,Limit:"50",EnableTotalRecordCount:"false"})).filter(O))}),d.addEventListener("click",t=>{if(!u())return;let n=t.target instanceof Element?t.target.closest(".replacement-option"):null;if(!n)return;let c=x[Number(n.dataset.itemIndex)];if(c){if(c.Type==="Series"){let{seasonNumber:s,episodeNumber:w}=o.details,h=f=>f.ParentIndexNumber===s&&f.IndexNumber===w;g(async()=>(await E(c.Id)).sort((f,V)=>Number(h(V))-Number(h(f))));return}k=c,d.querySelectorAll(".replacement-option").forEach(s=>{s.classList.toggle("selected",s===n),s.setAttribute("aria-pressed",String(s===n))}),p.disabled=!1}}),p.addEventListener("click",()=>{u()&&k&&a(k)});async function a(t){let{tmdbId:n=null,tvdbId:c=null}=o.details,s=t.Type==="Episode",w=t.Name||"";S();try{let h=await I.own.bookmarks.syncBookmarks(o.bookmarks,{itemId:t.Id,tmdbId:n,tvdbId:c,name:w,mediaType:t.Type==="Movie"?"movie":s?"tv":(t.Type||"").toLowerCase(),seasonNumber:s?t.ParentIndexNumber??null:null,episodeNumber:s?t.IndexNumber??null:null},0,{replaceOriginals:!0,failure:"bookmark_migration_failed",async complete(){let f=await I.own.bookmarks.itemDetails(t.Id);if(!f)throw new Error("Could not load the selected item");return w=f.name||"",{...f,tmdbId:f.tmdbId||n,tvdbId:f.tvdbId||c}}});m()&&e.toast(e.t("bookmark_migrated").replace("{count}",String(h.length)).replace("{name}",()=>b(w||e.t("requests_unknown"))),4e3)}catch(h){console.error("Migration failed:",h)}}}Object.assign(_,{findAndOfferReplacement:A})}K(I.core);})();
})();
