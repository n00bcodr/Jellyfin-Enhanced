(() => {
"use strict";(()=>{var K=/^\d{4}-\d{2}-\d{2}$/;function w(t){if(K.test(t)){let[c=0,d=0,l=0]=t.split("-").map(Number),g=new Date(c,d-1,l);return g.getFullYear()!==c||g.getMonth()!==d-1||g.getDate()!==l?new Date(NaN):g}return new Date(t)}function P(t){let c=w(t);return!K.test(t)&&!Number.isNaN(c.getTime())&&(c.getHours()!==0||c.getMinutes()!==0)}function V(t){let c=w(t);return`${c.getFullYear()}-${String(c.getMonth()+1).padStart(2,"0")}-${String(c.getDate()).padStart(2,"0")}`}function B(t){let c=window.JellyfinEnhanced?.core?.sharedModules?.[t];if(!c)throw new Error(`${t} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return c}function z(t,c){return t[c]}var $e=B("features/calendar/host"),G=z($e,"calendarHost");function H(t,c){try{let d=new URL(t,c);return d.protocol==="http:"||d.protocol==="https:"?d:null}catch{return null}}function Z(t){let c=[];if(!t)return c;for(let d of t.split(`
`)){let l=d.trim();if(!l)continue;let g=l.split("|").map(j=>j.trim()),[i,b]=g;g.length===2&&i&&b&&c.push({jellyfinUrl:i,arrUrl:b})}return c}function Q(t,c,d){if(!c)return null;let l=d.replace(/\/+$/,"").toLowerCase();for(let g of t)if(l===g.jellyfinUrl.replace(/\/+$/,"").toLowerCase())return g.arrUrl.replace(/\/$/,"");return c}function X(){let t=window;if(!t.JellyfinEnhanced)throw new Error("Jellyfin Enhanced must initialize first");return t.JellyfinEnhanced}var ee=()=>X().core?.mediaLanguage?.dateLocale?.();(function(){"use strict";let{JE:t,host:c,P:d}=G(),l=d.state,g=d.STATUS_COLORS,i=t.escapeHtml,b=ee,j=t.cdn.selfhst("svg/sonarr.svg"),v=t.cdn.selfhst("svg/radarr-light-hybrid-light.svg"),R=t.cdn.selfhst("svg/shoko-server.svg");function ne(e,n){let r=new Date(e.getFullYear(),e.getMonth(),e.getDate(),0,0,0,0);if(n==="month"){r.setDate(1),r.setHours(0,0,0,0);let s=new Date(r.getFullYear(),r.getMonth()+1,0,23,59,59,999);return{start:r,end:s}}if(n==="week"){let o=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"].indexOf(l.settings.firstDayOfWeek),f=(r.getDay()-o+7)%7;r.setDate(r.getDate()-f),r.setHours(0,0,0,0);let p=new Date(r);return p.setDate(r.getDate()+6),p.setHours(23,59,59,999),{start:r,end:p}}if(n==="day"){let s=new Date(r);return s.setHours(23,59,59,999),{start:r,end:s}}let a=new Date(r);return a.setDate(r.getDate()+29),a.setHours(23,59,59,999),{start:r,end:a}}function re(e){return new Date(e.getFullYear(),e.getMonth()+1,0).getDate()}function te(e){let r=new Date(e.getFullYear(),e.getMonth(),1).getDay(),s=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"].indexOf(l.settings.firstDayOfWeek);return(r-s+7)%7}function ae(e){let n=new Date;return e.getFullYear()===n.getFullYear()&&e.getMonth()===n.getMonth()&&e.getDate()===n.getDate()}function A(e){let n={CinemaRelease:g.CinemaRelease,DigitalRelease:g.DigitalRelease,PhysicalRelease:g.PhysicalRelease,Episode:g.Episode,Anime:g.Anime},a=(t.themer?.getThemeVariables()||{}).primaryAccent||"#00a4dc";return n[e.releaseType]||a}function F(e){return e.releaseType==="CinemaRelease"?t.t("calendar_cinema_release"):e.releaseType==="DigitalRelease"?t.t("calendar_digital_release"):e.releaseType==="PhysicalRelease"?t.t("calendar_physical_release"):e.releaseType==="Episode"?t.t("calendar_episode"):e.releaseType==="Anime"?t.t("calendar_anime"):t.t("calendar_release")}function O(e){return e&&P(e)?W().format(w(e)):null}let D;function W(){return D||(D=new Intl.DateTimeFormat(b(),{hour:"numeric",minute:"2-digit",hour12:l.settings.timeFormat==="5pm/5:30pm"}),queueMicrotask(()=>{D=void 0})),D}function se(){if(!l.rangeStart||!l.rangeEnd)return new Date(l.currentDate).toLocaleDateString(b(),{month:"long",year:"numeric"});if(l.viewMode==="month")return new Date(l.currentDate).toLocaleDateString(b(),{month:"long",year:"numeric"});let e=l.rangeStart.toLocaleDateString(b(),{month:"short",day:"numeric"}),n=l.rangeEnd.toLocaleDateString(b(),{month:"short",day:"numeric"});if(l.viewMode==="week")return`${e} - ${n}`;if(l.viewMode==="day"){let r=t.t?.("calendar_day")||"Day",a=oe(l.rangeStart);return`${r} \u2022 ${a}`}return`${t.t("calendar_agenda")} \u2022 ${e} <span class="je-calendar-to">${document.documentElement.dir==="rtl"?"\u2190":"\u2192"}</span> ${n}`}function oe(e){let n=new Date(e),r=new Date,a=new Date(r.getFullYear(),r.getMonth(),r.getDate()),s=new Date(n.getFullYear(),n.getMonth(),n.getDate()),o=Math.round((s.getTime()-a.getTime())/864e5);return o===0?t.t?.("calendar_today"):o===-1?t.t?.("calendar_yesterday"):o===1?t.t?.("calendar_tomorrow"):s.toLocaleDateString(b(),{month:"short",day:"numeric"})}function ie(e){return W().format(new Date(2e3,0,1,e))}function le(e){let n=e.title;return e.type==="Series"&&e.subtitle&&(n+=` ${e.subtitle}`),n}function L(e){let n=l.userDataMap?.get(e.id),r=t.t?.("calendar_watchlist")||"Watchlist",a=t.t?.("calendar_watched")||"Watched",s=[];return l.settings.highlightFavorites&&n?.isFavorite&&s.push(`<span class="je-calendar-status-icon je-status-watchlist je-msym-rounded" role="img" title="${r}" aria-label="${r}">bookmark</span>`),l.settings.highlightWatchedSeries&&n?.isWatched&&s.push(`<span class="je-calendar-status-icon je-status-watched je-msym-rounded" role="img" title="${a}" aria-label="${a}">visibility</span>`),s.length?`<span class="je-calendar-status-icons">${s.join("")}</span>`:""}function M(e){let n=e.instanceName||e.source;return!Array.isArray(e.alsoInInstances)||e.alsoInInstances.length===0?n:[n,...e.alsoInInstances].join(", ")}function ce(e){let n=O(e.releaseDate);if(!n)return"";let r=e.releaseDate?w(e.releaseDate):null,a=r&&!Number.isNaN(r.getTime())?r.getTime():null,s=Date.now(),o=a!==null&&a<=s,u=a!==null&&s-a>=1440*60*1e3,f=e.hasFile?"je-calendar-card-time is-available":u?"je-calendar-card-time is-late is-unavailable":o?"je-calendar-card-time is-past is-unavailable":"je-calendar-card-time is-unavailable",p=n?`<span class="je-calendar-card-time-label">${i(n)}</span>`:"";return`<div class="${f}">${p}</div>`}function de(e){let n=O(e.releaseDate);return n?`<span style="opacity: 0.85; font-size: 1em;">${i(n)}</span>`:""}function Y(e){if(!e)return"";let n=H(e,window.location.href);return n?i(n.href.replace(/'/g,"%27").replace(/\\/g,"%5C")):""}function ue(e){if(e.source!=="Shoko"||!e.shokoSeriesId)return null;let n=c.ApiClient,r=Q(Z(t.pluginConfig?.ShokoUrlMappings),t.pluginConfig?.ShokoUrl?.replace(/\/$/,""),n?.serverAddress?n.serverAddress():window.location.origin);return!r||!H(r)?null:`${r}/webui/collection/series/${e.shokoSeriesId}`}function C(e,n,r){let a=`<img src="${n}" alt="${i(e.type)}" class="${r}" />`,s=ue(e);if(!s)return a;let o=t.t?.("calendar_open_in_shoko")||"Open in Shoko";return`<a href="${i(s)}" target="_blank" rel="noopener noreferrer" class="je-calendar-shoko-link" title="${i(o)}" aria-label="${i(o)}" onclick="event.stopPropagation();">${a}</a>`}function J(e){let n=c.ApiClient;if(e.source!=="Shoko"||typeof n>"u")return null;let r=e.itemId||e.itemEpisodeId;return r?n.getImageUrl(r,{type:"Primary",quality:90}):null}function q(e){return Y(e.posterUrl||e.backdropUrl||J(e)||"")}function _(e){return P(e.releaseDate)}function pe(e,n){let r=_(e),a=_(n);return r!==a?r?-1:1:w(e.releaseDate).getTime()-w(n.releaseDate).getTime()}function ge(e,n){if(l.settings.displayMode!=="backdrop")return`background: ${n}20;`;let r=Y(e.backdropUrl||J(e)||e.posterUrl||"");if(!r)return`background: ${n}20;`;let a="rgba(0, 0, 0, 0.6)";return`background-image: linear-gradient(${a}, ${a}), url('${r}'); background-size: cover; background-position: center; background-repeat: no-repeat;`}function fe(e){if(!l.settings.collapseEpisodes)return e;let n=o=>o.type==="Series"&&o.seasonNumber!=null&&o.episodeNumber!=null?`${o.title}|${o.seasonNumber}|${V(o.releaseDate)}`:null,r=new Map;e.forEach(o=>{let u=n(o);u&&r.set(u,[...r.get(u)||[],o])});let a=[],s=new Set;return e.forEach(o=>{let u=n(o),f=u&&r.get(u);if(!f||f.length<2){a.push(o);return}if(s.has(u))return;s.add(u);let p=[...f].sort((m,y)=>(m.episodeNumber??0)-(y.episodeNumber??0));if(l.expandedGroups.has(u))p.forEach((m,y)=>a.push(y===p.length-1?{...m,groupKey:u,groupExpanded:!0}:m));else{let m=p[0];m&&a.push({...m,groupKey:u,groupMembers:p})}}),a}function me(e){let n=r=>r.finaleType==="season"||r.finaleType==="series";return n(e)||!!e.groupMembers?.some(n)}function U(e,n){if(!me(e))return n;let r=t.t("calendar_finale");return n?`${n} \u2022 ${r}`:r}function E(e){let n=e.groupMembers;if(!n?.length)return e.subtitle||"";let r=a=>String(a).padStart(2,"0");return`S${r(e.seasonNumber)}E${r(n[0]?.episodeNumber)}-${r(n[n.length-1]?.episodeNumber)}`}let I=`focusable" role="link" tabindex="0" onkeydown="if (event.key === 'Enter') { event.preventDefault(); this.click(); }"`;function N(e){if(!e.groupKey)return"";let n=!!e.groupExpanded;return`<button class="je-calendar-group-toggle" data-group-key="${i(e.groupKey)}" aria-expanded="${n}" aria-label="${i(`${e.title} ${E(e)}`)}"><span class="material-icons" aria-hidden="true">${n?"expand_less":"expand_more"}</span></button>`}function S(e){let n=i(e.id);return`data-event-id="${n}" data-row="${n}"`}function ye(e){let n=A(e),r=F(e),a=e.source==="Shoko"?R:e.type==="Series"?j:v,s=M(e),o=i(s),u=e.source==="Sonarr"?"je-calendar-sonarr-icon":e.source==="Shoko"?"je-calendar-shoko-icon":"je-calendar-radarr-icon",f=U(e,e.groupMembers?E(e):e.subtitle),p=f?`<span class="je-calendar-event-subtitle">${i(f)}</span>`:"",m=e.hasFile?" je-has-file":"",y=le(e),$=l.settings.displayMode==="backdrop"&&q(e)?" je-has-backdrop":"",h=L(e),T=h?`<div class="je-calendar-event-status-top">${h}</div>`:"",k=de(e),x=e.hasFile&&!e.groupMembers?`<button class="je-calendar-play-btn" title="${t.t?.("jellyseerr_btn_available")}" aria-label="${t.t?.("jellyseerr_btn_available")}" data-event-id="${i(e.id)}"><span class="material-icons" aria-hidden="true">play_arrow</span></button>`:"",we=ge(e,n);return`
      <div class="je-calendar-event${m}${$}" style="border-left-color: ${n}; ${we}" title="${i(y)}" ${S(e)}>
        ${T}
        <span class="je-calendar-event-title ${I}>${i(e.title)}</span>
        ${p}
        <div class="je-calendar-event-type">
          ${C(e,a,u)}
          <span>${r} \u2022 <span class="je-arr-badge" title="${o}">${o}</span></span>
          ${k?` \u2022 ${k}`:""}${x}
        </div>
        ${N(e)}
      </div>
    `}function he(e){let n=A(e),r=F(e),a=e.source==="Shoko"?R:e.type==="Series"?j:v,s=M(e),o=i(s),u=e.source==="Sonarr"?"je-sonarr-icon":e.source==="Shoko"?"je-shoko-icon":"je-radarr-icon",f=U(e,e.groupMembers?E(e):e.subtitle||""),p=O(e.releaseDate),m=e.hasFile?" je-has-file":"",y=[];e.hasFile&&!e.groupMembers&&y.push(`<button class="je-calendar-play-btn" title="${t.t("jellyseerr_btn_available")}" aria-label="${t.t("jellyseerr_btn_available")}" data-event-id="${i(e.id)}"><span class="material-icons" aria-hidden="true">play_arrow</span></button>`);let $=L(e);$&&y.push($);let h="movie";e.releaseType==="CinemaRelease"?h="local_movies":e.releaseType==="DigitalRelease"?h="ondemand_video":e.releaseType==="PhysicalRelease"?h="album":e.releaseType==="Episode"?h="tv_guide":e.releaseType==="Anime"&&(h="animation");let T=f?`<span class="je-calendar-agenda-subtitle">${i(f)}</span>`:"";return`
      <div class="je-calendar-agenda-event${m}" ${S(e)}>
        <div class="je-calendar-agenda-indicators">
          ${y.join("")}
        </div>
        <span class="je-msym-rounded" aria-hidden="true" style="font-size: 20px;">${h}</span>
        <div class="je-calendar-agenda-event-marker" style="background: ${n};"></div>
        <div class="je-calendar-agenda-event-content">
          <div class="je-calendar-agenda-event-title">
            <span class="je-calendar-agenda-title-text ${I}>${i(e.title)}</span>
            ${T}
          </div>
          <div class="je-calendar-agenda-event-meta">
            ${C(e,a,u)}
            <span>${r}</span>
            <span>\u2022</span>
            <span class="je-arr-badge" title="${o}">${o}</span>
            ${p?`<span>\u2022 ${i(p)}</span>`:""}
          </div>
        </div>
        ${N(e)}
      </div>
    `}function be(e){return e.length?e.map(n=>{let r=q(n),a=F(n),s=n.source==="Shoko"?R:n.type==="Series"?j:v,o=M(n),u=i(o),f=n.source==="Sonarr"?"je-calendar-sonarr-icon":n.source==="Shoko"?"je-calendar-shoko-icon":"je-calendar-radarr-icon",p=L(n),m=ce(n),y=n.hasFile&&!n.groupMembers?`<button class="je-calendar-play-btn je-calendar-play-btn-card" title="${t.t?.("jellyseerr_btn_available")}" aria-label="${t.t?.("jellyseerr_btn_available")}" data-event-id="${i(n.id)}"><span class="material-icons" aria-hidden="true">play_arrow</span></button>`:"",$=m||y?`<div class="je-calendar-card-time-row">${m}${y}</div>`:"",h=p?`<div class="je-calendar-card-status-top">${p}</div>`:"",T=A(n),k=U(n,n.groupMembers?E(n):n.subtitle),x=N(n);return r?`
          <div class="je-calendar-card" ${S(n)} style="border-bottom-color: ${T};">
            <div class="je-calendar-card-image-wrap">
              <img referrerpolicy="no-referrer" src="${r}" alt="" class="je-calendar-card-image" loading="lazy" decoding="async">
              ${h}
              ${x}
              <div class="je-calendar-card-overlay">
                ${$}
                <div class="je-calendar-card-title">
                  <span class="je-calendar-card-title-text ${I}>${i(n.title)}</span>
                </div>
                ${k?`<div class="je-calendar-card-subtitle">${i(k)}</div>`:'<div class="je-calendar-card-subtitle"></div>'}
                <div class="je-calendar-card-meta">
                  ${C(n,s,f)}
                  <span>${a}</span>
                  <span>\u2022</span>
                  <span class="je-arr-badge" title="${u}">${u}</span>
                </div>
              </div>
            </div>
          </div>
        `:`
        <div class="je-calendar-card" ${S(n)} style="border-bottom-color: ${T};">
          ${h}
          ${x}
          ${$}
          <div class="je-calendar-card-title">
            <span class="je-calendar-card-title-text ${I}>${i(n.title)}</span>
          </div>
          ${k?`<div class="je-calendar-card-subtitle">${i(k)}</div>`:'<div class="je-calendar-card-subtitle"></div>'}
          <div class="je-calendar-card-meta">
            ${C(n,s,f)}
            <span>${a}</span>
            <span>\u2022</span>
            <span class="je-arr-badge" title="${u}">${u}</span>
          </div>
        </div>
      `}).join(""):""}d.getRangeForView=ne,d.getDaysInMonth=re,d.getFirstDayOfMonth=te,d.isTodayDate=ae,d.formatRangeLabel=se,d.formatHourLabel=ie,d.locale=b,d.renderEvent=ye,d.renderAgendaEvent=he,d.renderCardItems=be,d.collapseEpisodes=fe,d.eventHasTime=_,d.compareEventsWithinDay=pe})();})();
})();
