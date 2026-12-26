(() => {
"use strict";(()=>{function ge(e){if(/^\d{4}-\d{2}-\d{2}$/.test(e)){let[a=0,n=0,t=0]=e.split("-").map(Number),o=new Date(a,n-1,t);return o.getFullYear()!==a||o.getMonth()!==n-1||o.getDate()!==t?new Date(NaN):o}return new Date(e)}function me(e){let a=window.JellyfinEnhanced?.core?.sharedModules?.[e];if(!a)throw new Error(`${e} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return a}function fe(e,a){return e[a]}var Ye=me("features/calendar/host"),ye=fe(Ye,"calendarHost");function I(e){return String(e??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var he='class="je-not-updated" role="status" style="margin: 0 0 1em; opacity: 0.8;"',we=(e,a="")=>e===null?`<p ${he} hidden></p>`:`<p ${he}>${I(e)} ${a}</p>`;var Ge=e=>e.key==="Enter"||e.key===" "||e.keyCode===195;function ve(){window.addEventListener("keydown",be,!0),window.addEventListener("keyup",ne,!0)}function ne(){window.removeEventListener("keydown",be,!0),window.removeEventListener("keyup",ne,!0)}function be(e){if(!e.repeat){ne();return}Ge(e)&&(e.preventDefault(),e.stopImmediatePropagation())}var ae=e=>e.getAttribute("aria-disabled")==="true";function Xe(e){ae(e.currentTarget)&&(e.preventDefault(),e.stopImmediatePropagation())}function re(e,a){e.addEventListener("click",Xe,!0),a?(e.setAttribute("aria-disabled","true"),ve()):e.removeAttribute("aria-disabled")}var Ee="je-page-chrome-css",Qe=`
.je-page-topbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; margin: 0 0 20px; }
.je-page-title { display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 48px; margin: 0; font-size: 32px; font-weight: 700; line-height: 1.25; letter-spacing: normal; }
.je-page-title .material-icons.je-page-icon { font-size: 36px; opacity: 0.85; flex: none; }
.je-page-title img.je-page-icon { height: 40px; width: auto; flex: none; filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.4)); }
.je-page-name { min-width: 0; overflow-wrap: anywhere; }
.je-page-count { font-size: 17px; font-weight: 400; opacity: 0.6; }
.je-page-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; margin-inline-start: auto; }
.je-page-refresh { background: none; border: 0; cursor: pointer; color: inherit; opacity: 0.75; padding: 8px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
.je-page-refresh:hover:not([aria-disabled="true"]), .je-page-refresh:focus-visible { opacity: 1; background: color-mix(in srgb, currentColor 10%, transparent); }
.je-page-refresh[aria-disabled="true"] { cursor: default; }
.je-page-refresh .material-icons { font-size: 22px; }
.je-page-refresh.je-page-refresh-spin .material-icons { animation: je-page-spin 0.8s linear infinite; }
@keyframes je-page-spin { to { transform: rotate(360deg); } }
.je-page-state { text-align: center; padding: 32px 16px; font-size: 15px; opacity: 0.7; }
.je-page-state button { margin-top: 12px; background: none; color: inherit; border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 6px; padding: 6px 16px; cursor: pointer; font: inherit; }
.je-page-state button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
@media (max-width: 600px) { .je-page-topbar { margin-bottom: 14px; } .je-page-title { font-size: 26px; min-height: 40px; } .je-page-title .material-icons.je-page-icon { font-size: 30px; } .je-page-title img.je-page-icon { height: 32px; } }
@media (prefers-reduced-motion: reduce) { .je-page-refresh.je-page-refresh-spin .material-icons { animation: none; } }
`;function Ze(){if(document.getElementById(Ee))return;let e=document.createElement("style");e.id=Ee,e.textContent=Qe,document.head.appendChild(e)}function et({title:e,icon:a,image:n,count:t}){Ze();let o=n?`<img class="je-page-icon" alt="" src="${I(n)}">`:a?`<span class="material-icons je-page-icon" aria-hidden="true">${I(a)}</span>`:"",l=t===void 0?"":`<span class="je-page-count">${I(t)}</span>`;return`<h1 class="je-page-title">${o}<span class="je-page-name">${I(e)}</span>${l}</h1>`}var tt=(e,a="")=>`<button type="button" class="je-page-refresh" title="${I(e)}" aria-label="${I(e)}" ${a}><i class="material-icons" aria-hidden="true">refresh</i></button>`,nt=(e,a="")=>`<div class="je-page-topbar">${et(e)}<div class="je-page-actions">${a}</div></div>`;function $e(e){let a=document.createElement("template");return a.innerHTML=e,a.content.firstElementChild}function ke(e,...a){let n=$e(nt(e));return n.lastElementChild?.append(...a),n}var je="je-page-refresh-spin",Me=800,xe=new WeakMap;function at(e,a){let n=Date.now(),t={};xe.set(e,t),e.classList.add(je);let o=()=>{setTimeout(()=>{xe.get(e)===t&&e.classList.remove(je)},Me-(Date.now()-n)%Me)};a.then(o,o)}function rt(e,a){if(ae(e))return;re(e,!0);let n=a(),t=()=>{re(e,!1)};at(e,n),n.then(t,t)}function Ce(e,a){let n=$e(tt(e));return n.addEventListener("click",()=>{rt(n,a)}),n}function X(e,a,n=new Map){let t=new Map;for(let g of a){let d=g.key;for(;t.has(d);)d+="+";let i=n.get(d);i&&g.touch?.(i),t.set(d,i??g.make())}let o=new Set(t.values());for(let g of[...e.childNodes])o.has(g)||g.remove();let l=e.firstChild;for(let g of o)g===l?l=l.nextSibling:e.insertBefore(g,l);return t}var se="data-row",V=e=>document.importNode(e,!0),Te=e=>`${e.tagName}.${e.classList[0]??""}`;function st(e,a,n){for(let{name:t,value:o}of n.attributes)if(a.getAttribute(t)!==o){if(t==="class"){for(let l of a.classList)n.classList.contains(l)||e.classList.remove(l);e.classList.add(...n.classList)}else e.setAttribute(t,o);t==="value"&&e instanceof HTMLInputElement&&e.value!==o&&(e.value=o)}for(let{name:t}of[...a.attributes])n.hasAttribute(t)||e.removeAttribute(t)}var De=e=>e.firstElementChild?.hasAttribute(se)??null;function ot(e,a,n){let t=new Map,o=new Map;[...a.children].forEach((l,g)=>{let d=e.children[g],i=l.getAttribute(se)??"";d instanceof HTMLElement&&(t.set(i,l),o.set(i,d))}),X(e,[...n.children].map(l=>{let g=l.getAttribute(se)??"";return{key:g,make:()=>V(l),touch:d=>{let i=t.get(g);i&&oe(d,i,l)}}}),o)}function oe(e,a,n){if(a.isEqualNode(n))return e;if(Te(a)!==Te(n)||n.tagName==="IMG"){let i=V(n);return e.replaceWith(i),i}st(e,a,n);let t=De(a),o=De(n);if(t&&o===!1)return e.replaceChildren(...[...n.childNodes].map(V)),e;if(t||t===null&&o)return ot(e,a,n),e;let l=[...a.childNodes],g=[...n.childNodes],d=[...e.childNodes];g.forEach((i,x)=>{let h=l[x],M=d[x];!h||!M?e.insertBefore(V(i),d[l.length]??null):h instanceof Element&&i instanceof Element&&M instanceof Element?oe(M,h,i):h.isEqualNode(i)||M.replaceWith(V(i))});for(let i of d.slice(g.length,l.length))i.remove();return e}function _e(e,a,n){let t=a.firstElementChild;if(!t)throw new Error("Nothing to draw");return{html:e,parsed:t,live:n?oe(n.live,n.parsed,t):V(t)}}function Le(e,a){let n=()=>{let o=a().firstElementChild;if(!o)throw new Error("Nothing to draw");return o},t;return{html:e,live:document.adoptNode(n()),get parsed(){return t??(t=n())}}}var He="1200px";function ie(e,a,n,{step:t=48,first:o=t,atLeast:l=0,there:g=0}={}){let d=g,i=_=>{let k=document.createDocumentFragment();for(let A of a.slice(d,d+_))k.appendChild(n(A));return d=Math.min(a.length,d+_),k},x=typeof window.IntersectionObserver=="function";if(g){for(;e.children.length>g;)e.lastElementChild?.remove();x||e.append(i(a.length))}else e.replaceChildren(i(x?Math.max(o,l):a.length));if(d>=a.length)return()=>{};let h=document.createElement("div");h.style.gridColumn="1 / -1",h.setAttribute("aria-hidden","true"),h.style.setProperty("overflow-anchor","none"),h.style.height="1000000px",e.appendChild(h);let M=()=>{let _=e.getBoundingClientRect().top-e.scrollTop;h.style.height=`${Math.round((h.getBoundingClientRect().top-_)/d*(a.length-d))}px`},S=!1,D=new IntersectionObserver(_=>{if(!(S||!_.some(k=>k.isIntersecting))){if(h.before(i(t)),D.unobserve(h),d>=a.length){h.remove();return}M(),D.observe(h)}},{rootMargin:`${He} 0px`,scrollMargin:`${He} 0px`});return M(),D.observe(h),()=>{S=!0,D.disconnect()}}var Ie=4,it=200,dt=40,lt={list:56,cards:180};function Se(e,a,n,t=it){let o=0;for(;o<e.length&&t<window.innerHeight;o+=a)t+=dt+Math.max(...e.slice(o,o+a).map(l=>l.entries))*lt[n?"cards":"list"];return o+1}var K=(e,a,n)=>({key:e,entries:a,write:n});function q(e){return{html:e,parse(){let a=document.createElement("template");return a.innerHTML=e,a.content}}}function de({html:e,parse:a},n){return n?.html===e?n:n?_e(e,a(),n):Le(e,a)}function Ae(){let e=null,a="",n=new Map,t=new Map,o=()=>{};function l({key:d,write:i}){let x=de(i(),t.get(d));return t.set(d,x),x.live}function g(){o(),o=()=>{},e=null,n=new Map,t.clear()}return{clear:g,show(d,i,x,h){(d!==e||h!==a)&&g();let M=[...n.keys()],S=h==="cards",D=e?[...d.children].filter(c=>!c.hasAttribute("aria-hidden")):[],_=i.length===M.length&&M.every((c,j)=>c===i[j]?.key);e=d,a=h,n=new Map(i.map(c=>[c.key,c]));for(let c of t.keys())n.has(c)||t.delete(c);let k=({key:c})=>l(n.get(c));if(!D.length){o(),o=ie(d,i,k,{step:Ie,first:Se(i,x,S)});return}let A=D.map(c=>c.getBoundingClientRect()),P=new Map(i.map(({key:c},j)=>[c,j+1])),O=c=>Math.max(0,...c.map(j=>P.get(j)??0)),B=O(M.slice(0,A.findIndex(({bottom:c})=>c>0)+1)),R=Math.max(0,B-1),z=(R?A[M.indexOf(i[R]?.key??"")]:d.getBoundingClientRect())?.top,H=Math.min(i.length,Math.max(O(M.filter((c,j)=>(A[j]?.top??1/0)<window.innerHeight)),R+Se(i.slice(R),x,S,z))),Q=({key:c,write:j})=>{let Y=t.get(c);return Y?.live.parentNode===d&&Y.html===j().html};for(let c=i[H];c&&Q(c);c=i[H])H++;if(_&&H===D.length){i.slice(0,H).forEach(l);return}o(),X(d,i.slice(0,H).map(c=>({key:c.key,make:()=>l(c),touch:()=>{l(c)}})),new Map([...t].map(([c,{live:j}])=>[c,j]))),o=ie(d,i,k,{step:Ie,there:H})}}}(function(){"use strict";let{JE:e,ctx:a,P:n}=ye(),t=n.state,o=n.STATUS_COLORS,l=n.filterEvents,g=n.groupEventsByDate,d=n.getRangeForView,i=n.getDaysInMonth,x=n.getFirstDayOfMonth,h=n.isTodayDate,M=n.formatRangeLabel,S=n.formatHourLabel,D=n.locale,_=()=>{let r=new Intl.DateTimeFormat(D(),{weekday:"short"});return Array.from({length:7},(s,u)=>r.format(new Date(2026,1,1+u)))},k=n.renderEvent,A=n.renderAgendaEvent,P=n.renderCardItems,O=n.compareEventsWithinDay,B=n.collapseEpisodes;function R(){return window.matchMedia?window.matchMedia("(max-width: 768px)").matches:!1}function z(){let r=document.querySelector(".je-calendar-sidebar"),s=document.querySelector(".je-calendar-sidebar-toggle");!r||!s||(r.classList.toggle("is-collapsed",!!t.sidebarCollapsed),s.setAttribute("aria-expanded",t.sidebarCollapsed?"false":"true"))}function H(r){t.sidebarCollapsed=!!r,z()}function Q(){typeof t.sidebarCollapsed!="boolean"&&(t.sidebarCollapsed=R()),H(!t.sidebarCollapsed)}function c(){document.querySelectorAll(".je-calendar-mode-btn").forEach(s=>{let u=s.dataset.mode;s.classList.toggle("active",u===t.settings.displayMode),s.setAttribute("aria-pressed",String(u===t.settings.displayMode))})}let j=()=>({html:`<div class="je-calendar-empty">${e.t("calendar_no_releases")}</div>`});function Y(){let r=new Date(t.currentDate);r.setHours(0,0,0,0),r.setDate(1);let s=i(r),u=x(r),v=l(t.events),C=a.peer("hiddenContent");C&&(v=C.filterCalendarEvents(v));let f=g(v);if(v.length===0)return j();let b=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"],w=b.indexOf(t.settings.firstDayOfWeek),$=[...b.slice(w),...b.slice(0,w)],y=_(),p='<div class="je-calendar-month">';p+='<div class="je-calendar-weekdays">',$.forEach(m=>{p+=`<div class="je-calendar-weekday">${e.escapeHtml(y[b.indexOf(m)]??"")}</div>`}),p+="</div>",p+='<div class="je-calendar-month-grid"></div></div>';let E=[];if(u){let m='<div class="je-calendar-day je-calendar-day-placeholder" style="opacity: 0.3;"></div>';E.push(K(`before ${r.getFullYear()}-${r.getMonth()}`,0,()=>q(`<div style="display: contents">${m.repeat(u)}</div>`)))}for(let m=1;m<=s;m++){let U=r.getFullYear(),T=String(r.getMonth()+1).padStart(2,"0"),N=String(m).padStart(2,"0"),W=`${U}-${T}-${N}`,L=f[W]||[];L.sort(O),L=B(L);let F=new Date(U,r.getMonth(),m),te=h(F)?" je-calendar-today":"",Ke=e.escapeHtml(y[F.getDay()]??"");E.push(K(W,L.length,()=>q(`
        <div class="je-calendar-day${te}">
          <div class="je-calendar-day-header">
            <span class="je-calendar-day-number">${m}</span>
            <span class="je-calendar-month-day-name">${Ke}</span>
          </div>
          <div class="${t.settings.displayMode==="cards"?"je-calendar-day-cards":"je-calendar-events-list"}">
            ${t.settings.displayMode==="cards"?P(L):L.map(ze=>k(ze)).join("")}
          </div>
        </div>
      `)))}return{html:p,list:".je-calendar-month-grid",days:E}}function Pe(){let{start:r}=d(t.currentDate,"week"),s=l(t.events),u=a.peer("hiddenContent");u&&(s=u.filterCalendarEvents(s));let v=g(s);if(s.length===0)return j();let C=_(),f=[];for(let b=0;b<7;b++){let w=new Date(r);w.setDate(r.getDate()+b);let $=w.getFullYear(),y=String(w.getMonth()+1).padStart(2,"0"),p=String(w.getDate()).padStart(2,"0"),E=`${$}-${y}-${p}`,m=v[E]||[];m.sort(O),m=B(m);let U=h(w)?" je-calendar-today":"";f.push(K(E,m.length,()=>q(`
        <div class="je-calendar-day${U}">
          <div class="je-calendar-day-header">
            <span class="je-calendar-day-number">${w.getDate()}</span>
            <span class="je-calendar-day-name">${e.escapeHtml(C[w.getDay()]??"")}</span>
          </div>
          <div class="${t.settings.displayMode==="cards"?"je-calendar-day-cards":"je-calendar-events-list"}">
            ${t.settings.displayMode==="cards"?P(m):m.map(T=>k(T)).join("")}
          </div>
        </div>
      `)))}return{html:'<div class="je-calendar-grid"></div>',list:".je-calendar-grid",days:f}}function Oe(){let r=l(t.events),s=a.peer("hiddenContent");s&&(r=s.filterCalendarEvents(r));let u=g(r),v=Object.keys(u).sort();return v.length===0?j():{html:'<div class="je-calendar-agenda"></div>',list:".je-calendar-agenda",days:v.map(f=>{let[b="0",w="1",$="1"]=f.split("-"),y=new Date(parseInt(b),parseInt(w)-1,parseInt($)),p=m=>y.toLocaleDateString(D(),m),E=u[f]||[];return E.sort(O),E=B(E),K(f,E.length,()=>q(`
        <div class="je-calendar-agenda-row">
          <div class="je-calendar-agenda-date">
            <div>${p({weekday:"short"})}, ${p({month:"short",day:"numeric"})}</div>
          </div>
          <div class="je-calendar-agenda-events">
            ${E.map(m=>A(m)).join("")}
          </div>
        </div>
      `))})}}function Re(){let r=l(t.events),s=a.peer("hiddenContent");s&&(r=s.filterCalendarEvents(r));let u=g(r),v=new Date(t.currentDate),C=`${v.getFullYear()}-${String(v.getMonth()+1).padStart(2,"0")}-${String(v.getDate()).padStart(2,"0")}`,f=u[C]||[];if(f.sort(O),f=B(f),f.length===0)return j();if(t.settings.displayMode==="cards")return{html:`
        <div class="je-calendar-dayline je-calendar-day-cards">
          ${P(f)}
        </div>
      `};let b={allDay:[],hours:new Map};f.forEach(y=>{let p=ge(y.releaseDate);if(Number.isNaN(p.getTime())){b.allDay.push(y);return}if(!!(p.getHours()===0&&p.getMinutes()===0)){b.allDay.push(y);return}let m=p.getHours();b.hours.has(m)||b.hours.set(m,[]),b.hours.get(m)?.push(y)});let w='<div class="je-calendar-day-hours">';for(let y=0;y<24;y+=1){let p=b.hours.get(y);if(!p||p.length===0)continue;let E=t.settings.displayMode==="cards"?"je-calendar-hour-events je-calendar-day-cards":"je-calendar-hour-events";w+=`
        <div class="je-calendar-hour-row">
          <div class="je-calendar-hour-label">${S(y)}</div>
          <div class="${E}">
            ${t.settings.displayMode==="cards"?P(p):p.map(m=>k(m)).join("")}
          </div>
        </div>
      `}let $=e.t?.("calendar_all_day")||"All day";if(b.allDay.length){let y=b.allDay,p=t.settings.displayMode==="cards"?"je-calendar-hour-events je-calendar-day-cards":"je-calendar-hour-events";w+=`
        <div class="je-calendar-hour-row">
          <div class="je-calendar-hour-label">${$}</div>
          <div class="${p}">
            ${t.settings.displayMode==="cards"?P(y):y.map(E=>k(E)).join("")}
          </div>
        </div>
      `}return w+="</div>",{html:w}}let le=()=>`<button type="button" class="je-calendar-nav-btn je-calendar-nav-today" onclick="window.JellyfinEnhanced.calendarPage.refresh(); event.stopPropagation();">${e.t("calendar_retry")}</button>`,Z=()=>t.settings.forceOnlyRequested||t.activeFilters.has("Requests");function Ne(){return t.isLoading||!t.events.length&&t.error||Z()&&t.requestError?null:t.notUpdated??(Z()&&t.requestsNotUpdated?e.t("requests_requests_load_failed"):null)}function Fe(){if(t.error&&!t.events.length||t.requestError&&Z()){let r=!t.error&&t.requestsNoAccount?"":le();return{html:`<div class="je-calendar-error" role="alert">${e.escapeHtml(t.error||t.requestError||"")}${r}</div>`}}return t.viewMode==="week"?Pe():t.viewMode==="agenda"?Oe():t.viewMode==="day"?Re():Y()}function qe(){let r=t.activeFilters.size>0,s=(T,N,W,L,F,te)=>`<button type="button" class="je-calendar-legend-item ${T}" aria-pressed="${N}" onclick="window.JellyfinEnhanced.calendarPage.${W}; event.stopPropagation();">
          <span class="je-msym-rounded" aria-hidden="true" style="${L?`color: ${L}; `:""}font-size: 18px;">${F}</span>
          <span>${te}</span>
        </button>`,u=(T,N,W,L)=>{let F=t.activeFilters.has(T);return s(F?"active":r?"inactive":"",F,`toggleFilter('${T}')`,N,W,L)},C=!!e.pluginConfig?.JellyseerrEnabled&&!t.settings.forceOnlyRequested?u("Requests","#6f63f2","download",e.t?.("requests_requests")||"Requests"):"",f=t.settings.highlightFavorites?u("Watchlist","#ffd700; font-variation-settings: 'FILL' 1","bookmark",e.t("calendar_watchlist")):"",b=t.settings.highlightWatchedSeries?u("Watched","#64b5f6","visibility",e.t("calendar_watched")):"",w=t.activeFilters.size>=2,{showUnmonitored:$,collapseEpisodes:y}=t.settings,p=s(`je-calendar-unmonitored-toggle ${$?"active":r?"inactive":""}`,!!$,"toggleShowUnmonitored()","#ff9800",$?"visibility":"visibility_off",e.t?.("calendar_include_unmonitored")||"Unmonitored"),E=s(y?"active":"",!!y,"toggleCollapseEpisodes()","",y?"unfold_less":"unfold_more",e.t("calendar_collapse_episodes")),m=(T,N)=>`<button type="button" class="je-calendar-filter-btn ${t.filterMatchMode===T?"active":""}" aria-pressed="${t.filterMatchMode===T}" data-filter-mode="${T}" ${w?"":'disabled aria-disabled="true"'}>${N}</button>`;return`
      <div class="je-calendar-legend">
        ${`
      <div class="je-calendar-filter-controls">
        <div class="je-calendar-filter-toggle ${w?"":"is-disabled"}" role="group" aria-label="${e.escapeHtml(e.t("calendar_filter_mode"))}">
          ${m("any",e.t("calendar_filter_any"))}
          ${m("all",e.t("calendar_filter_all"))}
        </div>
        <button type="button" class="je-calendar-filter-invert ${t.filterInvert?"active":""} ${r?"":"is-disabled"}" aria-pressed="${!!t.filterInvert}" data-filter-invert="true" ${r?"":'disabled aria-disabled="true"'}>${e.t("calendar_filter_not")}</button>
      </div>`}
        ${u("CinemaRelease",o.CinemaRelease,"local_movies",e.t("calendar_cinema_release"))}
        ${u("DigitalRelease",o.DigitalRelease,"ondemand_video",e.t("calendar_digital_release"))}
        ${u("PhysicalRelease",o.PhysicalRelease,"album",e.t("calendar_physical_release"))}
        ${u("Episode",o.Episode,"tv_guide",e.t("calendar_episode"))}
        ${e.pluginConfig?.ShokoConfigured?u("Anime",o.Anime,"animation",e.t("calendar_anime")):""}
        ${u("Available","#4caf50","check_circle",e.t?.("jellyseerr_btn_available")||"Available")}
        ${C}
        ${f}
        ${b}
        ${p}
        ${E}
      </div>
    `}function ce(){let r=document.getElementById("je-calendar-page");if(!r){r=document.createElement("div"),r.id="je-calendar-page",r.className="page type-interior mainAnimatedPage hide",r.setAttribute("data-title",e.t("calendar_title")),r.setAttribute("data-backbutton","true"),r.setAttribute("data-url","#/calendar"),r.setAttribute("data-type","custom"),r.innerHTML=`
        <div data-role="content">
          <div class="content-primary je-calendar-page">
            <div id="je-calendar-container" style="padding-top: 5em; padding-left: 0.5em; padding-right: 0.5em;"></div>
          </div>
        </div>
      `;let s=document.querySelector(".mainAnimatedPages");s?s.appendChild(r):document.body.appendChild(r)}return r}function Be(){let r=e.t("calendar_loading");return t.viewMode==="month"||t.viewMode==="week"?[t.viewMode==="month"?35:7,{minWidth:"max(150px, 12%)",height:"20em",label:r}]:[8,{minWidth:"100%",height:"6em",label:r}]}let G=null;function We(r){let s=e.t("calendar_title");if(!r&&G?.text===s)return G.row;let u=ke({title:s,icon:"calendar_today"},Ce(e.t("common_refresh"),()=>n.loadAllData()));return r||G?.row.replaceWith(u),G={text:s,row:u},u}let J=null,ee=Ae();e.session?.onUserChange("calendar-page-days",()=>{J=null,ee.clear()});let Ve=()=>t.viewMode==="agenda"?1:window.innerWidth>1340?7:Math.max(1,Math.floor(window.innerWidth/158)),ue=r=>[r.getAttribute("onclick")??r.classList[0],r.dataset.groupKey??r.closest("[data-event-id]")?.dataset.eventId,r.dataset.mode,r.dataset.filterMode].join("|");function Je(r){let s=document.activeElement;if(!(s instanceof HTMLElement)||s===r||!r.contains(s))return null;let u=ue(s);return()=>{let v=[...r.querySelectorAll("button, a[href], [tabindex]")];(v.find(f=>ue(f)===u)??v.find(f=>f.classList.contains("je-calendar-nav-today")))?.focus({preventScroll:!0})}}function Ue(r){pe();let s;if(r)t._customTabContainer=r,s=r;else if(t._customTabContainer&&document.contains(t._customTabContainer)&&window.location.hash.indexOf("userpluginsettings")===-1)s=t._customTabContainer;else{t._customTabContainer=null;let p=ce();if(s=document.getElementById("je-calendar-container"),!p||!s)return}typeof t.sidebarCollapsed!="boolean"&&(t.sidebarCollapsed=R());let u=`
      <div class="je-calendar-header">
        <h2 class="je-calendar-title">${M()}</h2>
        <div class="je-calendar-actions je-calendar-actions-center">
          <div class="je-calendar-nav">
            <div class="je-calendar-nav-group">
              <button class="je-calendar-nav-btn" onclick="window.JellyfinEnhanced.calendarPage.shiftPeriod('prev'); event.stopPropagation();" aria-label="${e.escapeHtml(e.t("header_previous_page"))}">\u2039</button>
              <button class="je-calendar-nav-btn je-calendar-nav-today" onclick="window.JellyfinEnhanced.calendarPage.goToday(); event.stopPropagation();">${e.t("calendar_today")}</button>
              <button class="je-calendar-nav-btn" onclick="window.JellyfinEnhanced.calendarPage.shiftPeriod('next'); event.stopPropagation();" aria-label="${e.escapeHtml(e.t("header_next_page"))}">\u203A</button>
            </div>
          </div>
        </div>
        <div class="je-calendar-actions je-calendar-actions-right">
          <div class="je-calendar-nav">
            <button class="je-calendar-view-btn ${t.viewMode==="day"?"active":""}" aria-pressed="${t.viewMode==="day"}" onclick="window.JellyfinEnhanced.calendarPage.setViewMode('day'); event.stopPropagation();">${e.t?.("calendar_day")||"Day"}</button>
            <button class="je-calendar-view-btn ${t.viewMode==="week"?"active":""}" aria-pressed="${t.viewMode==="week"}" onclick="window.JellyfinEnhanced.calendarPage.setViewMode('week'); event.stopPropagation();">${e.t("calendar_week")}</button>
            <button class="je-calendar-view-btn ${t.viewMode==="month"?"active":""}" aria-pressed="${t.viewMode==="month"}" onclick="window.JellyfinEnhanced.calendarPage.setViewMode('month'); event.stopPropagation();">${e.t("calendar_month")}</button>
            <button class="je-calendar-view-btn ${t.viewMode==="agenda"?"active":""}" aria-pressed="${t.viewMode==="agenda"}" onclick="window.JellyfinEnhanced.calendarPage.setViewMode('agenda'); event.stopPropagation();">${e.t("calendar_agenda")}</button>
            <div class="je-calendar-mode-toggle ${t.viewMode==="agenda"?"is-disabled":""}" role="group" aria-label="${e.escapeHtml(e.t("calendar_display_mode"))}">
              <button type="button" class="je-calendar-mode-btn ${t.settings.displayMode==="list"?"active":""}" title="${e.escapeHtml(e.t("calendar_display_list"))}" aria-label="${e.escapeHtml(e.t("calendar_display_list"))}" data-mode="list" aria-pressed="${t.settings.displayMode==="list"}" ${t.viewMode==="agenda"?'disabled aria-disabled="true"':""}>
                <span class="material-icons" aria-hidden="true">view_list</span>
              </button>
              <button type="button" class="je-calendar-mode-btn ${t.settings.displayMode==="backdrop"?"active":""}" title="${e.escapeHtml(e.t("calendar_display_backdrop"))}" aria-label="${e.escapeHtml(e.t("calendar_display_backdrop"))}" data-mode="backdrop" aria-pressed="${t.settings.displayMode==="backdrop"}" ${t.viewMode==="agenda"?'disabled aria-disabled="true"':""}>
                <span class="material-icons" aria-hidden="true">image</span>
              </button>
              <button type="button" class="je-calendar-mode-btn ${t.settings.displayMode==="cards"?"active":""}" title="${e.escapeHtml(e.t("calendar_display_cards"))}" aria-label="${e.escapeHtml(e.t("calendar_display_cards"))}" data-mode="cards" aria-pressed="${t.settings.displayMode==="cards"}" ${t.viewMode==="agenda"?'disabled aria-disabled="true"':""}>
                <span class="material-icons" aria-hidden="true">view_module</span>
              </button>
            </div>
          </div>
        </div>
      </div>`,v=t.isLoading?{html:e.core.ui.skeletonGridHtml(...Be())}:Fe(),C=`
        <div class="je-calendar-layout">
          <div class="je-calendar-main">
            ${we(Ne(),le())}${v.html}
          </div>
          <aside class="je-calendar-sidebar${t.sidebarCollapsed?" is-collapsed":""}">
            <button type="button" class="je-calendar-sidebar-toggle" aria-expanded="${t.sidebarCollapsed?"false":"true"}" aria-controls="je-calendar-sidebar-content" aria-label="${e.escapeHtml(e.t("discovery_filters"))}">
              <span class="material-icons je-calendar-sidebar-toggle-icon" aria-hidden="true">expand_more</span>
            </button>
            <div class="je-calendar-sidebar-content" id="je-calendar-sidebar-content">
              ${qe().replace('je-calendar-legend"','je-calendar-legend je-calendar-legend-vertical"')}
            </div>
          </aside>
        </div>`,f=J?.container===s&&J.parts.every(({live:p})=>p.parentNode===s)?J.parts:[],b=Je(s),w=[q(u),q(C)].map((p,E)=>de(p,f[E]));J={container:s,parts:w};let $=We(!f.length);f.length||s.replaceChildren($,...w.map(({live:p})=>p));let y=v.list&&s.querySelector(v.list);y&&v.days?ee.show(y,v.days,Ve(),t.viewMode==="agenda"?"list":t.settings.displayMode||"list"):ee.clear(),s.contains(document.activeElement)||b?.(),w[1]!==f[1]&&z()}function pe(){let r=document.querySelectorAll(".je-calendar-page, .content-primary.je-calendar-page");r.length&&r.forEach(s=>{s.classList.remove("je-view-day","je-view-week","je-view-month","je-view-agenda"),s.classList.remove("je-display-list","je-display-backdrop","je-display-cards"),t.viewMode&&s.classList.add(`je-view-${t.viewMode}`),t.settings.displayMode&&s.classList.add(`je-display-${t.settings.displayMode}`)})}n.updateDisplayModeButtons=c,n.toggleSidebarCollapsed=Q,n.renderPage=Ue,n.syncPageModeClasses=pe,n.createPageContainer=ce})();})();
})();
