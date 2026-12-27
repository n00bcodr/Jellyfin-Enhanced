(() => {
"use strict";(()=>{function pe(e){if(/^\d{4}-\d{2}-\d{2}$/.test(e)){let[a=0,n=0,t=0]=e.split("-").map(Number),s=new Date(a,n-1,t);return s.getFullYear()!==a||s.getMonth()!==n-1||s.getDate()!==t?new Date(NaN):s}return new Date(e)}function me(e){let a=window.JellyfinEnhanced?.core?.sharedModules?.[e];if(!a)throw new Error(`${e} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return a}function ge(e,a){return e[a]}var Ye=me("features/calendar/host"),fe=ge(Ye,"calendarHost");function S(e){return String(e??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var ye='class="je-not-updated" role="status" style="margin: 0 0 1em; opacity: 0.8;"',he=(e,a="")=>e===null?`<p ${ye} hidden></p>`:`<p ${ye}>${S(e)} ${a}</p>`;var Ge=e=>e.key==="Enter"||e.key===" "||e.code==="Space"||e.keyCode===13||e.keyCode===195;function we(){window.addEventListener("keydown",ve,!0),window.addEventListener("keyup",te,!0)}function te(){window.removeEventListener("keydown",ve,!0),window.removeEventListener("keyup",te,!0)}function ve(e){if(!e.repeat){te();return}Ge(e)&&(e.preventDefault(),e.stopImmediatePropagation())}var ne=e=>e.getAttribute("aria-disabled")==="true";function Xe(e){ne(e.currentTarget)&&(e.preventDefault(),e.stopImmediatePropagation())}function ae(e,a){e.addEventListener("click",Xe,!0),a?(e.setAttribute("aria-disabled","true"),we()):e.removeAttribute("aria-disabled")}var be="je-page-chrome-css",Qe=`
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
`;function Ze(){if(document.getElementById(be))return;let e=document.createElement("style");e.id=be,e.textContent=Qe,document.head.appendChild(e)}function et({title:e,icon:a,image:n,count:t}){Ze();let s=n?`<img class="je-page-icon" alt="" src="${S(n)}">`:a?`<span class="material-icons je-page-icon" aria-hidden="true">${S(a)}</span>`:"",l=t===void 0?"":`<span class="je-page-count">${S(t)}</span>`;return`<h1 class="je-page-title">${s}<span class="je-page-name">${S(e)}</span>${l}</h1>`}var tt=(e,a="")=>`<button type="button" class="je-page-refresh" title="${S(e)}" aria-label="${S(e)}" ${a}><i class="material-icons" aria-hidden="true">refresh</i></button>`,nt=(e,a="")=>`<div class="je-page-topbar">${et(e)}<div class="je-page-actions">${a}</div></div>`;function xe(e){let a=document.createElement("template");return a.innerHTML=e,a.content.firstElementChild}function $e(e,...a){let n=xe(nt(e));return n.lastElementChild?.append(...a),n}var Ee="je-page-refresh-spin",je=800,Me=new WeakMap;function at(e,a){let n=Date.now(),t={};Me.set(e,t),e.classList.add(Ee);let s=()=>{setTimeout(()=>{Me.get(e)===t&&e.classList.remove(Ee)},je-(Date.now()-n)%je)};a.then(s,s)}function rt(e,a){if(ne(e))return;ae(e,!0);let n=a(),t=()=>{ae(e,!1)};at(e,n),n.then(t,t)}function ke(e,a){let n=xe(tt(e));return n.addEventListener("click",()=>{rt(n,a)}),n}function X(e,a,n=new Map){let t=new Map;for(let m of a){let d=m.key;for(;t.has(d);)d+="+";let i=n.get(d);i&&m.touch?.(i),t.set(d,i??m.make())}let s=new Set(t.values());for(let m of[...e.childNodes])s.has(m)||m.remove();let l=e.firstChild;for(let m of s)m===l?l=l.nextSibling:e.insertBefore(m,l);return t}var re="data-row",W=e=>document.importNode(e,!0),Ce=e=>`${e.tagName}.${e.classList[0]??""}`;function ot(e,a,n){for(let{name:t,value:s}of n.attributes)if(a.getAttribute(t)!==s){if(t==="class"){for(let l of a.classList)n.classList.contains(l)||e.classList.remove(l);e.classList.add(...n.classList)}else e.setAttribute(t,s);t==="value"&&e instanceof HTMLInputElement&&e.value!==s&&(e.value=s)}for(let{name:t}of[...a.attributes])n.hasAttribute(t)||e.removeAttribute(t)}var Te=e=>e.firstElementChild?.hasAttribute(re)??null;function st(e,a,n){let t=new Map,s=new Map;[...a.children].forEach((l,m)=>{let d=e.children[m],i=l.getAttribute(re)??"";d instanceof HTMLElement&&(t.set(i,l),s.set(i,d))}),X(e,[...n.children].map(l=>{let m=l.getAttribute(re)??"";return{key:m,make:()=>W(l),touch:d=>{let i=t.get(m);i&&oe(d,i,l)}}}),s)}function oe(e,a,n){if(a.isEqualNode(n))return e;if(Ce(a)!==Ce(n)||n.tagName==="IMG"){let i=W(n);return e.replaceWith(i),i}ot(e,a,n);let t=Te(a),s=Te(n);if(t&&s===!1)return e.replaceChildren(...[...n.childNodes].map(W)),e;if(t||t===null&&s)return st(e,a,n),e;let l=[...a.childNodes],m=[...n.childNodes],d=[...e.childNodes];m.forEach((i,$)=>{let h=l[$],M=d[$];!h||!M?e.insertBefore(W(i),d[l.length]??null):h instanceof Element&&i instanceof Element&&M instanceof Element?oe(M,h,i):h.isEqualNode(i)||M.replaceWith(W(i))});for(let i of d.slice(m.length,l.length))i.remove();return e}function De(e,a,n){let t=a.firstElementChild;if(!t)throw new Error("Nothing to draw");return{html:e,parsed:t,live:n?oe(n.live,n.parsed,t):W(t)}}function _e(e,a){let n=()=>{let s=a().firstElementChild;if(!s)throw new Error("Nothing to draw");return s},t;return{html:e,live:document.adoptNode(n()),get parsed(){return t??(t=n())}}}var Le="1200px";function se(e,a,n,{step:t=48,first:s=t,atLeast:l=0,there:m=0}={}){let d=m,i=_=>{let C=document.createDocumentFragment();for(let P of a.slice(d,d+_))C.appendChild(n(P));return d=Math.min(a.length,d+_),C},$=typeof window.IntersectionObserver=="function";if(m){for(;e.children.length>m;)e.lastElementChild?.remove();$||e.append(i(a.length))}else e.replaceChildren(i($?Math.max(s,l):a.length));if(d>=a.length)return()=>{};let h=document.createElement("div");h.style.gridColumn="1 / -1",h.setAttribute("aria-hidden","true"),h.style.setProperty("overflow-anchor","none"),h.style.height="1000000px",e.appendChild(h);let M=()=>{let _=e.getBoundingClientRect().top-e.scrollTop;h.style.height=`${Math.round((h.getBoundingClientRect().top-_)/d*(a.length-d))}px`},A=!1,D=new IntersectionObserver(_=>{if(!(A||!_.some(C=>C.isIntersecting))){if(h.before(i(t)),D.unobserve(h),d>=a.length){h.remove();return}M(),D.observe(h)}},{rootMargin:`${Le} 0px`,scrollMargin:`${Le} 0px`});return M(),D.observe(h),()=>{A=!0,D.disconnect()}}var He=4,it=200,dt=40,lt={list:56,cards:180};function Ie(e,a,n,t=it){let s=0;for(;s<e.length&&t<window.innerHeight;s+=a)t+=dt+Math.max(...e.slice(s,s+a).map(l=>l.entries))*lt[n?"cards":"list"];return s+1}var U=(e,a,n)=>({key:e,entries:a,write:n});function q(e){return{html:e,parse(){let a=document.createElement("template");return a.innerHTML=e,a.content}}}function ie({html:e,parse:a},n){return n?.html===e?n:n?De(e,a(),n):_e(e,a)}function Se(){let e=null,a="",n=new Map,t=new Map,s=()=>{};function l({key:d,write:i}){let $=ie(i(),t.get(d));return t.set(d,$),$.live}function m(){s(),s=()=>{},e=null,n=new Map,t.clear()}return{clear:m,show(d,i,$,h){(d!==e||h!==a)&&m();let M=[...n.keys()],A=h==="cards",D=e?[...d.children].filter(c=>!c.hasAttribute("aria-hidden")):[],_=i.length===M.length&&M.every((c,j)=>c===i[j]?.key);e=d,a=h,n=new Map(i.map(c=>[c.key,c]));for(let c of t.keys())n.has(c)||t.delete(c);let C=({key:c})=>l(n.get(c));if(!D.length){s(),s=se(d,i,C,{step:He,first:Ie(i,$,A)});return}let P=D.map(c=>c.getBoundingClientRect()),O=new Map(i.map(({key:c},j)=>[c,j+1])),R=c=>Math.max(0,...c.map(j=>O.get(j)??0)),B=R(M.slice(0,P.findIndex(({bottom:c})=>c>0)+1)),N=Math.max(0,B-1),K=(N?P[M.indexOf(i[N]?.key??"")]:d.getBoundingClientRect())?.top,H=Math.min(i.length,Math.max(R(M.filter((c,j)=>(P[j]?.top??1/0)<window.innerHeight)),N+Ie(i.slice(N),$,A,K))),Q=({key:c,write:j})=>{let z=t.get(c);return z?.live.parentNode===d&&z.html===j().html};for(let c=i[H];c&&Q(c);c=i[H])H++;if(_&&H===D.length){i.slice(0,H).forEach(l);return}s(),X(d,i.slice(0,H).map(c=>({key:c.key,make:()=>l(c),touch:()=>{l(c)}})),new Map([...t].map(([c,{live:j}])=>[c,j]))),s=se(d,i,C,{step:He,there:H})}}}(function(){"use strict";let{JE:e,ctx:a,P:n}=fe(),t=n.state,s=n.STATUS_COLORS,l=n.filterEvents,m=n.groupEventsByDate,d=n.getRangeForView,i=n.getDaysInMonth,$=n.getFirstDayOfMonth,h=n.isTodayDate,M=n.formatRangeLabel,A=n.formatHourLabel,D=n.locale,_=()=>{let r=new Intl.DateTimeFormat(D(),{weekday:"short"});return Array.from({length:7},(o,u)=>r.format(new Date(2026,1,1+u)))},C=n.renderEvent,P=n.renderAgendaEvent,O=n.renderCardItems,R=n.compareEventsWithinDay,B=n.collapseEpisodes;function N(){return window.matchMedia?window.matchMedia("(max-width: 768px)").matches:!1}function K(){let r=document.querySelector(".je-calendar-sidebar"),o=document.querySelector(".je-calendar-sidebar-toggle");!r||!o||(r.classList.toggle("is-collapsed",!!t.sidebarCollapsed),o.setAttribute("aria-expanded",t.sidebarCollapsed?"false":"true"))}function H(r){t.sidebarCollapsed=!!r,K()}function Q(){typeof t.sidebarCollapsed!="boolean"&&(t.sidebarCollapsed=N()),H(!t.sidebarCollapsed)}function c(){document.querySelectorAll(".je-calendar-mode-btn").forEach(o=>{let u=o.dataset.mode;o.classList.toggle("active",u===t.settings.displayMode),o.setAttribute("aria-pressed",String(u===t.settings.displayMode))})}let j=()=>({html:`<div class="je-calendar-empty">${e.t("calendar_no_releases")}</div>`});function z(){let r=new Date(t.currentDate);r.setHours(0,0,0,0),r.setDate(1);let o=i(r),u=$(r),w=l(t.events),T=a.peer("hiddenContent");T&&(w=T.filterCalendarEvents(w));let f=m(w);if(w.length===0)return j();let v=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"],y=v.indexOf(t.settings.firstDayOfWeek),k=[...v.slice(y),...v.slice(0,y)],b=_(),p='<div class="je-calendar-month">';p+='<div class="je-calendar-weekdays">',k.forEach(g=>{p+=`<div class="je-calendar-weekday">${e.escapeHtml(b[v.indexOf(g)]??"")}</div>`}),p+="</div>",p+='<div class="je-calendar-month-grid"></div></div>';let E=[];if(u){let g='<div class="je-calendar-day je-calendar-day-placeholder" style="opacity: 0.3;"></div>';E.push(U(`before ${r.getFullYear()}-${r.getMonth()}`,0,()=>q(`<div style="display: contents">${g.repeat(u)}</div>`)))}for(let g=1;g<=o;g++){let x=r.getFullYear(),I=String(r.getMonth()+1).padStart(2,"0"),J=String(g).padStart(2,"0"),F=`${x}-${I}-${J}`,L=f[F]||[];L.sort(R),L=B(L);let G=new Date(x,r.getMonth(),g),Ue=h(G)?" je-calendar-today":"",Ke=e.escapeHtml(b[G.getDay()]??"");E.push(U(F,L.length,()=>q(`
        <div class="je-calendar-day${Ue}">
          <div class="je-calendar-day-header">
            <span class="je-calendar-day-number">${g}</span>
            <span class="je-calendar-month-day-name">${Ke}</span>
          </div>
          <div class="${t.settings.displayMode==="cards"?"je-calendar-day-cards":"je-calendar-events-list"}">
            ${t.settings.displayMode==="cards"?O(L):L.map(ze=>C(ze)).join("")}
          </div>
        </div>
      `)))}return{html:p,list:".je-calendar-month-grid",days:E}}function Ae(){let{start:r}=d(t.currentDate,"week"),o=l(t.events),u=a.peer("hiddenContent");u&&(o=u.filterCalendarEvents(o));let w=m(o);if(o.length===0)return j();let T=_(),f=[];for(let v=0;v<7;v++){let y=new Date(r);y.setDate(r.getDate()+v);let k=y.getFullYear(),b=String(y.getMonth()+1).padStart(2,"0"),p=String(y.getDate()).padStart(2,"0"),E=`${k}-${b}-${p}`,g=w[E]||[];g.sort(R),g=B(g);let x=h(y)?" je-calendar-today":"";f.push(U(E,g.length,()=>q(`
        <div class="je-calendar-day${x}">
          <div class="je-calendar-day-header">
            <span class="je-calendar-day-number">${y.getDate()}</span>
            <span class="je-calendar-day-name">${e.escapeHtml(T[y.getDay()]??"")}</span>
          </div>
          <div class="${t.settings.displayMode==="cards"?"je-calendar-day-cards":"je-calendar-events-list"}">
            ${t.settings.displayMode==="cards"?O(g):g.map(I=>C(I)).join("")}
          </div>
        </div>
      `)))}return{html:'<div class="je-calendar-grid"></div>',list:".je-calendar-grid",days:f}}function Pe(){let r=l(t.events),o=a.peer("hiddenContent");o&&(r=o.filterCalendarEvents(r));let u=m(r),w=Object.keys(u).sort();return w.length===0?j():{html:'<div class="je-calendar-agenda"></div>',list:".je-calendar-agenda",days:w.map(f=>{let[v="0",y="1",k="1"]=f.split("-"),b=new Date(parseInt(v),parseInt(y)-1,parseInt(k)),p=g=>b.toLocaleDateString(D(),g),E=u[f]||[];return E.sort(R),E=B(E),U(f,E.length,()=>q(`
        <div class="je-calendar-agenda-row">
          <div class="je-calendar-agenda-date">
            <div>${p({weekday:"short"})}, ${p({month:"short",day:"numeric"})}</div>
          </div>
          <div class="je-calendar-agenda-events">
            ${E.map(g=>P(g)).join("")}
          </div>
        </div>
      `))})}}function Oe(){let r=l(t.events),o=a.peer("hiddenContent");o&&(r=o.filterCalendarEvents(r));let u=m(r),w=new Date(t.currentDate),T=`${w.getFullYear()}-${String(w.getMonth()+1).padStart(2,"0")}-${String(w.getDate()).padStart(2,"0")}`,f=u[T]||[];if(f.sort(R),f=B(f),f.length===0)return j();if(t.settings.displayMode==="cards")return{html:`
        <div class="je-calendar-dayline je-calendar-day-cards">
          ${O(f)}
        </div>
      `};let v={allDay:[],hours:new Map};f.forEach(b=>{let p=pe(b.releaseDate);if(Number.isNaN(p.getTime())){v.allDay.push(b);return}if(!!(p.getHours()===0&&p.getMinutes()===0)){v.allDay.push(b);return}let g=p.getHours();v.hours.has(g)||v.hours.set(g,[]),v.hours.get(g)?.push(b)});let y='<div class="je-calendar-day-hours">';for(let b=0;b<24;b+=1){let p=v.hours.get(b);if(!p||p.length===0)continue;let E=t.settings.displayMode==="cards"?"je-calendar-hour-events je-calendar-day-cards":"je-calendar-hour-events";y+=`
        <div class="je-calendar-hour-row">
          <div class="je-calendar-hour-label">${A(b)}</div>
          <div class="${E}">
            ${t.settings.displayMode==="cards"?O(p):p.map(g=>C(g)).join("")}
          </div>
        </div>
      `}let k=e.t?.("calendar_all_day")||"All day";if(v.allDay.length){let b=v.allDay,p=t.settings.displayMode==="cards"?"je-calendar-hour-events je-calendar-day-cards":"je-calendar-hour-events";y+=`
        <div class="je-calendar-hour-row">
          <div class="je-calendar-hour-label">${k}</div>
          <div class="${p}">
            ${t.settings.displayMode==="cards"?O(b):b.map(E=>C(E)).join("")}
          </div>
        </div>
      `}return y+="</div>",{html:y}}let de=()=>`<button type="button" class="je-calendar-nav-btn je-calendar-nav-today" onclick="window.JellyfinEnhanced.calendarPage.refresh(); event.stopPropagation();">${e.t("calendar_retry")}</button>`,Z=()=>t.settings.forceOnlyRequested||t.activeFilters.has("Requests");function Re(){return t.isLoading||!t.events.length&&t.error||Z()&&t.requestError?null:t.notUpdated??(Z()&&t.requestsNotUpdated?e.t("requests_requests_load_failed"):null)}function Ne(){if(t.error&&!t.events.length||t.requestError&&Z()){let r=!t.error&&t.requestsNoAccount?"":de();return{html:`<div class="je-calendar-error" role="alert">${e.escapeHtml(t.error||t.requestError||"")}${r}</div>`}}return t.viewMode==="week"?Ae():t.viewMode==="agenda"?Pe():t.viewMode==="day"?Oe():z()}function Fe(){let r=t.activeFilters.size>0,o=(x,I,J,F,L,G)=>`<button type="button" class="je-calendar-legend-item ${x}" aria-pressed="${I}" onclick="window.JellyfinEnhanced.calendarPage.${J}; event.stopPropagation();">
          <span class="je-msym-rounded" aria-hidden="true" style="${F?`color: ${F}; `:""}font-size: 18px;">${L}</span>
          <span>${G}</span>
        </button>`,u=(x,I,J,F)=>{if(!n.offersFilter(x))return"";let L=t.activeFilters.has(x);return o(L?"active":r?"inactive":"",L,`toggleFilter('${x}')`,I,J,F)},w=u("Requests","#6f63f2","download",e.t?.("requests_requests")||"Requests"),T=u("Watchlist","#ffd700; font-variation-settings: 'FILL' 1","bookmark",e.t("calendar_watchlist")),f=u("Watched","#64b5f6","visibility",e.t("calendar_watched")),v=t.activeFilters.size>=2,{showUnmonitored:y,collapseEpisodes:k}=t.settings,b=o(`je-calendar-unmonitored-toggle ${y?"active":r?"inactive":""}`,!!y,"toggleShowUnmonitored()","#ff9800",y?"visibility":"visibility_off",e.t?.("calendar_include_unmonitored")||"Unmonitored"),p=o(k?"active":"",!!k,"toggleCollapseEpisodes()","",k?"unfold_less":"unfold_more",e.t("calendar_collapse_episodes")),E=(x,I)=>`<button type="button" class="je-calendar-filter-btn ${t.filterMatchMode===x?"active":""}" aria-pressed="${t.filterMatchMode===x}" data-filter-mode="${x}" ${v?"":'disabled aria-disabled="true"'}>${I}</button>`;return`
      <div class="je-calendar-legend">
        ${`
      <div class="je-calendar-filter-controls">
        <div class="je-calendar-filter-toggle ${v?"":"is-disabled"}" role="group" aria-label="${e.escapeHtml(e.t("calendar_filter_mode"))}">
          ${E("any",e.t("calendar_filter_any"))}
          ${E("all",e.t("calendar_filter_all"))}
        </div>
        <button type="button" class="je-calendar-filter-invert ${t.filterInvert?"active":""} ${r?"":"is-disabled"}" aria-pressed="${!!t.filterInvert}" data-filter-invert="true" ${r?"":'disabled aria-disabled="true"'}>${e.t("calendar_filter_not")}</button>
      </div>`}
        ${u("CinemaRelease",s.CinemaRelease,"local_movies",e.t("calendar_cinema_release"))}
        ${u("DigitalRelease",s.DigitalRelease,"ondemand_video",e.t("calendar_digital_release"))}
        ${u("PhysicalRelease",s.PhysicalRelease,"album",e.t("calendar_physical_release"))}
        ${u("Episode",s.Episode,"tv_guide",e.t("calendar_episode"))}
        ${u("Anime",s.Anime,"animation",e.t("calendar_anime"))}
        ${u("Available","#4caf50","check_circle",e.t?.("jellyseerr_btn_available")||"Available")}
        ${w}
        ${T}
        ${f}
        ${b}
        ${p}
      </div>
    `}function le(){let r=document.getElementById("je-calendar-page");if(!r){r=document.createElement("div"),r.id="je-calendar-page",r.className="page type-interior mainAnimatedPage hide",r.setAttribute("data-title",e.t("calendar_title")),r.setAttribute("data-backbutton","true"),r.setAttribute("data-url","#/calendar"),r.setAttribute("data-type","custom"),r.innerHTML=`
        <div data-role="content">
          <div class="content-primary je-calendar-page">
            <div id="je-calendar-container" style="padding-top: 5em; padding-left: 0.5em; padding-right: 0.5em;"></div>
          </div>
        </div>
      `;let o=document.querySelector(".mainAnimatedPages");o?o.appendChild(r):document.body.appendChild(r)}return r}function qe(){let r=e.t("calendar_loading");return t.viewMode==="month"||t.viewMode==="week"?[t.viewMode==="month"?35:7,{minWidth:"max(150px, 12%)",height:"20em",label:r}]:[8,{minWidth:"100%",height:"6em",label:r}]}let Y=null;function Be(r){let o=e.t("calendar_title");if(!r&&Y?.text===o)return Y.row;let u=$e({title:o,icon:"calendar_today"},ke(e.t("common_refresh"),()=>n.loadAllData()));return r||Y?.row.replaceWith(u),Y={text:o,row:u},u}let V=null,ee=Se();e.session?.onUserChange("calendar-page-days",()=>{V=null,ee.clear()});let We=()=>t.viewMode==="agenda"?1:window.innerWidth>1340?7:Math.max(1,Math.floor(window.innerWidth/158)),ce=r=>[r.getAttribute("onclick")??r.classList[0],r.dataset.groupKey??r.closest("[data-event-id]")?.dataset.eventId,r.dataset.mode,r.dataset.filterMode].join("|");function Ve(r){let o=document.activeElement;if(!(o instanceof HTMLElement)||o===r||!r.contains(o))return null;let u=ce(o);return()=>{let w=[...r.querySelectorAll("button, a[href], [tabindex]")];(w.find(f=>ce(f)===u)??w.find(f=>f.classList.contains("je-calendar-nav-today")))?.focus({preventScroll:!0})}}function Je(r){ue();let o;if(r)t._customTabContainer=r,o=r;else if(t._customTabContainer&&document.contains(t._customTabContainer)&&window.location.hash.indexOf("userpluginsettings")===-1)o=t._customTabContainer;else{t._customTabContainer=null;let p=le();if(o=document.getElementById("je-calendar-container"),!p||!o)return}typeof t.sidebarCollapsed!="boolean"&&(t.sidebarCollapsed=N());let u=`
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
      </div>`,w=t.isLoading?{html:e.core.ui.skeletonGridHtml(...qe())}:Ne(),T=`
        <div class="je-calendar-layout">
          <div class="je-calendar-main">
            ${he(Re(),de())}${w.html}
          </div>
          <aside class="je-calendar-sidebar${t.sidebarCollapsed?" is-collapsed":""}">
            <button type="button" class="je-calendar-sidebar-toggle" aria-expanded="${t.sidebarCollapsed?"false":"true"}" aria-controls="je-calendar-sidebar-content" aria-label="${e.escapeHtml(e.t("discovery_filters"))}">
              <span class="material-icons je-calendar-sidebar-toggle-icon" aria-hidden="true">expand_more</span>
            </button>
            <div class="je-calendar-sidebar-content" id="je-calendar-sidebar-content">
              ${Fe().replace('je-calendar-legend"','je-calendar-legend je-calendar-legend-vertical"')}
            </div>
          </aside>
        </div>`,f=V?.container===o&&V.parts.every(({live:p})=>p.parentNode===o)?V.parts:[],v=Ve(o),y=[q(u),q(T)].map((p,E)=>ie(p,f[E]));V={container:o,parts:y};let k=Be(!f.length);f.length||o.replaceChildren(k,...y.map(({live:p})=>p));let b=w.list&&o.querySelector(w.list);b&&w.days?ee.show(b,w.days,We(),t.viewMode==="agenda"?"list":t.settings.displayMode||"list"):ee.clear(),o.contains(document.activeElement)||v?.(),y[1]!==f[1]&&K()}function ue(){let r=document.querySelectorAll(".je-calendar-page, .content-primary.je-calendar-page");r.length&&r.forEach(o=>{o.classList.remove("je-view-day","je-view-week","je-view-month","je-view-agenda"),o.classList.remove("je-display-list","je-display-backdrop","je-display-cards"),t.viewMode&&o.classList.add(`je-view-${t.viewMode}`),t.settings.displayMode&&o.classList.add(`je-display-${t.settings.displayMode}`)})}n.updateDisplayModeButtons=c,n.toggleSidebarCollapsed=Q,n.renderPage=Je,n.syncPageModeClasses=ue,n.createPageContainer=le})();})();
})();
