(() => {
"use strict";(()=>{function W(r){let t=window.JellyfinEnhanced?.core?.sharedModules?.[r];if(!t)throw new Error(`${r} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return t}function E(r,t){return r[t]}var Z=W("features/details-providers/host"),Q=E(Z,"api"),ue=E(Z,"bridge"),Ce=E(Z,"browserTranslator"),Ie=E(Z,"currentUserId"),$e=E(Z,"dashboard"),me=E(Z,"detailsContext");function Ze(r,t){let i=!1;return r.live?.switched(t)??(()=>{i||!t.enabled()||(i=!0,t.start(()=>{}))})}function pe(r){return String(r??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var Qe=6e3;function Gt(r,t,i=()=>{}){let s=new Map,a=0;function m(u){try{u()}catch(y){t(y)}}let g=({press:u})=>u.state!==void 0;function h({takeBack:u},{takeBack:y}){return()=>{m(u),m(y)}}function R(){s.clear(),a=0}async function c(u,y){for(;s.get(u)===y;){let[w]=y;if(!w){s.delete(u);return}let{press:I}=w,S=I.own?i(R):void 0;try{let f=await I.send();if(s.get(u)!==y)return;y.shift(),m(()=>{I.done?.(f)}),S?.()}catch(f){if(s.get(u)!==y)return;y.shift();let A=g(w)&&y.find(g);if(A){A.takeBack=h(A,w),S?.();continue}a=Date.now()+Qe,m(w.takeBack),m(()=>{let U=I.failed(f);U!==""&&S?.(Object(f)),U&&r(U)}),S?.()}}}return{press(u){let y=s.get(u.key),w=y??[],I=w.filter(g).pop();if(I&&I.press.state===u.state)return;let S={press:u,takeBack(){}};w.push(S),s.set(u.key,w);try{S.takeBack=u.show()}catch(f){throw w.pop(),y||s.delete(u.key),f}if(g(S)&&I&&I!==w[0]&&I===w[w.length-2]){w.splice(-2,1),S.takeBack=h(S,I);let f=w.slice(0,-1).filter(g).pop();f&&f.press.state===u.state&&(w.pop(),f.takeBack=h(S,f))}y||c(u.key,w)},unconfirmed:u=>s.get(u)?.filter(g).pop()?.press.state,busy:()=>s.size>0||Date.now()<a,forget:R}}function et(r){let t=r.core??(r.core={});if(t.answerFirst)return t.answerFirst;let{press:i,forget:s,...a}=Gt(m=>{r.toast?.(pe(m),Qe,{failed:!0})},m=>{console.error("\u{1FABC} Jellyfin Enhanced: after a press:",m)},m=>r.stillSaving?.(m));return r.session?.onUserChange?.("answer-first",s),t.answerFirst={...a,press(m){r.session?.checkNow?.("answer-first"),i(m)}}}function tt(r,t,i=new Map){let s=new Map;for(let g of t){let h=g.key;for(;s.has(h);)h+="+";let R=i.get(h);R&&g.touch?.(R),s.set(h,R??g.make())}let a=new Set(s.values());for(let g of[...r.childNodes])a.has(g)||g.remove();let m=r.firstChild;for(let g of a)g===m?m=m.nextSibling:r.insertBefore(g,m);return s}function rt(){let r=[];return{list:()=>r.map(t=>t.change),add(t){let i={change:t,agreed:!1};return r.push(i),{agreed(){i.agreed=!0},drop(){r=r.filter(s=>s!==i)}}},asking(){let t=new Set(r.filter(i=>i.agreed));return(i=()=>!1)=>{r=r.filter(s=>!t.has(s)||i(s.change))}},clear(){r=[]}}}var ne=W("features/details-providers/page"),Le=E(ne,"detailsLease"),Me=E(ne,"hashItemId"),ge=E(ne,"lookupDetailsItem");var _e=E(ne,"sessionLease"),ie=E(ne,"visibleDetailPage");var J=W("features/details-providers/wire"),nt=E(J,"bool"),it=E(J,"decodeDetailsItem");var se=E(J,"errorShape"),O=E(J,"field");var fe=E(J,"isRecord"),ee=E(J,"list"),we=E(J,"num");var _=E(J,"str");var st=E(J,"text");async function ot(r,t,i,s){let a=_(await me(ue("Details page")).own.features?.knownAhead?.(t,"seriesTmdb"));return a?{ProviderIds:{Tmdb:a}}:ge(r,i,!0,s)}var Yt=W("features/shared/details-drawn");var at=E(Yt,"onDetailsDrawn");var Xt=W("features/details-providers/links");var ve=E(Xt,"pathSegment");function lt(){let r=window;if(!r.JellyfinEnhanced)throw new Error("Jellyfin Enhanced must initialize first");return r.JellyfinEnhanced}var Zt=()=>lt().core?.mediaLanguage?.dateLocale?.(),ct=r=>r.toLocaleDateString(Zt(),{day:"numeric",month:"short",year:"numeric"});function De(r){let t=String(r).replace(/<(https?:\/\/[^\s<>]+)>/gi,"$1").replace(/<a\s[^>]*?href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,"[$2]($1)").replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi,"**$2**").replace(/<(em|i)>([\s\S]*?)<\/\1>/gi,"*$2*").replace(/<br\s*\/?>/gi,`
`).replace(/<\/p>\s*<p[^>]*>/gi,`

`),i;do i=t,t=t.replace(/<\/?[a-z][^>]*>/gi,"");while(t!==i);return t}function ut(r){return De(r).replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/g,"$1").replace(/https?:\/\/[^\s<>"]+/g,"").replace(/(\*\*|__|~~|\*|`)/g,"").replace(/(^|\W)_([^_\n]+)_(?=\W|$)/g,"$1$2").replace(/[ \t]+/g," ").replace(/ ?\n ?/g,`
`).trim()}function mt(r){let t=[];for(let i of De(r).matchAll(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g))i[1]!==void 0&&i[2]!==void 0&&t.push({label:i[1],url:i[2]});return t}function pt(r,t,i){if(i.length!==t.length)return r;let s=r,a=[];return t.forEach((m,g)=>{let h=s.toLowerCase(),R=[m.label,i[g]||""].map(u=>u.trim().replace(/[[\]]/g,"")).find(u=>u&&h.includes(u.toLowerCase()));if(!R)return;let c=h.indexOf(R.toLowerCase());a.push(`[${s.substr(c,R.length)}](${m.url})`),s=`${s.slice(0,c)}${a.length-1}${s.slice(c+R.length)}`}),s.replace(/\u0001(\d+)\u0002/g,(m,g)=>a[Number(g)]??"")}function gt(r,t){if(!r)return"";let i=t(De(r)),s="\0JE";for(;i.includes(s);)s+="J";let a=[],m=S=>`${s}${a.push(S)-1}\0`,g=S=>S.replace(/\*\*(.+?)\*\*/g,"<strong>$1</strong>").replace(/__(.+?)__/g,"<strong>$1</strong>").replace(/\*(.+?)\*/g,"<em>$1</em>").replace(/_(.+?)_/g,"<em>$1</em>").replace(/~~(.+?)~~/g,"<del>$1</del>"),h=(S,f)=>`<a is="emby-linkbutton" href="${f}" target="_blank" rel="noopener noreferrer">${S}</a>`;i=i.replace(/`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/(?:(?!&(?:quot|lt|gt);)[^\s<])+)/gi,(S,f,A,U,xe)=>{if(f!==void 0)return m(`<code>${f}</code>`);if(A!==void 0&&U!==void 0)return m(h(g(A),U));let ae=xe??"",te=ae.replace(/(?:&#0*39;|&amp;|[.,;!?)])+$/,"");return m(h(te,te))+ae.slice(te.length)}),i=g(i);let R=i.split(/\r?\n/),c=[],u=!1,y=[],w=!1,I=[];for(let S of R){let f=S.trim();if(f.startsWith("&gt; ")){u||(u=!0,y=[]),y.push(f.substring(5));continue}else u&&(c.push("<blockquote>"+y.join("<br>")+"</blockquote>"),u=!1,y=[]);if(/^[-*]\s+/.test(f)){w||(w=!0,I=[]),I.push("<li>"+f.substring(2)+"</li>");continue}else w&&(c.push("<ul>"+I.join("")+"</ul>"),w=!1,I=[]);let A=/^(#{1,6})\s/.exec(f);if(A?.[1]){let U=/^#+/.exec(f)?.[0].length??A[1].length;c.push(`<h${U}>${f.substring(U+1)}</h${U}>`);continue}if(/^([-*]){3,}$/.test(f)){c.push("<hr>");continue}c.push(f?S:"<br>")}return u&&c.push("<blockquote>"+y.join("<br>")+"</blockquote>"),w&&c.push("<ul>"+I.join("")+"</ul>"),a.reduce((S,f,A)=>S.split(`${s}${A}\0`).join(f),c.join(""))}var dt='<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>';function Ae(r){let t=Math.round(Math.max(0,Math.min(1,r))*100);return`<span class="je-star-icon" aria-hidden="true">
                <svg class="je-star-icon-base" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${dt}</svg>
                <svg class="je-star-icon-fill" style="clip-path: inset(0 ${100-t}% 0 0);" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${dt}</svg>
            </span>`}function ft(r){if(!r)return"";let t=Array.from({length:5},(i,s)=>Ae(Math.max(0,Math.min(1,r-s)))).join("");return`<span class="je-user-star-rating" role="img" aria-label="${pe(r)}/5">${t}</span>`}function he(r){return r?ct(new Date(r)):""}function wt(r){return ee(O(r,"results")).filter(fe).map(t=>({author:_(t.author),created_at:_(t.created_at),content:_(t.content),rating:we(O(t.author_details,"rating"))??null,url:_(t.url)}))}function vt(r){return ee(O(r,"Reviews")).filter(fe).map(t=>{let i=_(t.Content),s=_(t.Summary),a=we(t.Score);return{source:"anilist",author:st(t.Author),created_at:_(t.CreatedAt),content:s?`**${s}**

${i}`:i,rating:a?Number((a/10).toFixed(1)):null,url:_(t.Url)}})}function ht(r){return ee(O(r,"reviews")).filter(fe).map(t=>({userId:_(t.userId)??"",userName:_(t.userName),content:_(t.content),rating:we(t.rating)??null,createdAt:_(t.createdAt),updatedAt:_(t.updatedAt)}))}var oe=(r,t)=>r.replace(/-/g,"")===t.replace(/-/g,"");function Pe(r,t,i){let s=a=>!oe(a.userId,t);return i?r.every(s)?[...r,i]:r.map(a=>s(a)?a:i):r.filter(s)}function bt(r){let t=r.filter(s=>!!s.rating);if(t.length===0)return null;let i=t.reduce((s,a)=>s+a.rating,0)/t.length*2;return{display:Number.isInteger(i)?`${i}`:`${i.toFixed(1)}`,count:t.length}}function yt(r){let[t,i]=r.split("-"),s=(t||"").toLowerCase();if(!s||s==="en")return null;let a=s==="zh"&&/^(tw|hk|mo)$/i.test(i||"");return{server:a?"zt":s,browser:a?"zh-Hant":s}}function xt(r,t){let i=r;if(t)for(let[s,a]of Object.entries(t))i=i.replace(new RegExp(`\\{${s}\\}`,"g"),()=>String(a));return i}function kt(r){let t=null;return()=>{if(t)return t;let i=t=r();return i.catch(()=>{t===i&&(t=null)}),i}}function jt(r,t=10){let i=Math.ceil(t/r),s=[],a=[],m=0;return{take(g){s.push(...(g??[]).slice(0,i)),a.push(...(g??[]).slice(i)),++m===r&&s.push(...a.splice(0))},shown:()=>s.slice(0,t),count:()=>m>=r?s.length:null}}async function St(r){try{let t=Ce();return!window.isSecureContext||!t?!1:await t.availability({sourceLanguage:"en",targetLanguage:r})!=="unavailable"}catch{return!1}}var Ue=new Map;async function Et(r,t){let i=Ce();if(!i)throw new Error("Browser translator unavailable");let s=Ue.get(t)??{users:0,made:i.create({sourceLanguage:"en",targetLanguage:t})};Ue.set(t,s),s.users++;try{let a=await s.made,m=[];for(let g of r.split(`
`))m.push(g.trim()?await a.translate(g):g);return m.join(`
`)}finally{--s.users===0&&(Ue.delete(t),s.made.then(a=>{a.destroy?.()},()=>{}))}}function Rt(r,t,i){return new Promise(s=>{let a=$e();if(a&&typeof a.confirm=="function")try{a.confirm(t,i,s);return}catch(m){console.warn(`${r} Dashboard.confirm threw, falling back:`,m)}s(window.confirm(i?`${i}

${t}`:t))})}function Tt(r,t,i,s){let a=$e();if(a&&typeof a.alert=="function")try{a.alert({title:i||"",message:t||"",callback:s});return}catch(m){console.warn(`${r} Dashboard.alert threw, falling back:`,m)}window.alert(i?`${i}

${t}`:t),s()}var Qt={ArrowRight:.5,ArrowUp:.5,ArrowLeft:-.5,ArrowDown:-.5};function Ct(r,t,i){let s=r.querySelectorAll(".je-star-btn"),a=r.querySelector(".je-star-label"),m=c=>parseInt(c.dataset.value??"0",10),g=c=>{s.forEach(u=>{let y=Math.round(Math.max(0,Math.min(1,c-(m(u)-1)))*100),w=u.querySelector(".je-star-icon-fill");w&&(w.style.clipPath=`inset(0 ${100-y}% 0 0)`)})},h=c=>{t=c,i(c),g(c),a&&(a.textContent=c>0?`${c}/5`:"")},R=(c,u)=>{let y=c.getBoundingClientRect();return u-y.left<y.width/2?m(c)-.5:m(c)};h(t),s.forEach(c=>{c.addEventListener("click",u=>h(u.detail===0?m(c):R(c,u.clientX))),c.addEventListener("mousemove",u=>g(R(c,u.clientX))),c.addEventListener("mouseleave",()=>g(t))}),r.querySelector(".je-star-clear-btn")?.addEventListener("click",()=>h(0)),r.querySelector(".je-review-star-picker")?.addEventListener("keydown",c=>{if(!(c instanceof KeyboardEvent)||c.ctrlKey||c.altKey||c.metaKey||document.documentElement.classList.contains("layout-tv"))return;let u=Qt[c.key];u&&(c.preventDefault(),h(Math.max(0,Math.min(5,t+u))))})}function It({t:r,escapeHtml:t},{start:i,adding:s,unsaved:a},m,g){let h=document.createElement("div");h.className="je-review-form";let R=i?.rating||0;h.innerHTML=`
            ${s?`<h4 class="je-review-form-title">${r("reviews_add")}</h4>`:""}
            <div class="je-review-star-picker" role="radiogroup">
                ${[1,2,3,4,5].map(f=>`<button class="je-star-btn" data-value="${f}" type="button" aria-label="${t(r("reviews_stars",{count:f}))}">${Ae(0)}</button>`).join("")}
                <button class="je-star-clear-btn" type="button" aria-label="${t(r("reviews_stars",{count:0}))}"><span class="material-icons" aria-hidden="true">close</span></button>
                <span class="je-star-label" aria-live="polite"></span>
            </div>
            <textarea class="je-review-textarea" maxlength="2000">${t(i?.content||"")}</textarea>
            <div class="je-review-char-counter"><span class="je-review-char-count">${i?.content?.length||0}</span>/2000</div>
            <div class="je-review-form-btns">
                <button class="je-review-btn je-review-submit-btn" type="button" title="${t(r("elsewhere_settings_save"))}"><span class="material-icons" aria-hidden="true">save</span></button>
                <button class="je-review-btn je-review-cancel-btn" type="button" title="${t(r("elsewhere_settings_cancel"))}"><span class="material-icons" aria-hidden="true">close</span></button>
            </div>
            <div class="je-review-form-error" aria-live="polite"></div>
        `;let c=f=>{let A=h.querySelector(f);if(!A)throw new Error(`Review form is missing ${f}`);return A},u=c(".je-review-textarea"),y=c(".je-review-char-count"),w=c(".je-review-submit-btn"),I=c(".je-review-cancel-btn"),S=c(".je-review-form-error");return Ct(h,R,f=>{R=f}),u.addEventListener("input",()=>{y.textContent=String(u.value.length)}),a&&(S.textContent=r("reviews_form_error_save")),w.addEventListener("click",()=>{let f=u.value.trim();if(!f&&!R){S.textContent=r("reviews_form_error_empty");return}m({content:f,rating:R||null})}),I.addEventListener("click",g),h}function Ne(r,t,i){let s=r.querySelector(".tmdb-reviews-section");s?.open&&t.setAttribute("open","");let a=s?.contains(document.activeElement)?document.activeElement:null,m=s&&a?$t(s,a).indexOf(a):-1,g=s||r.querySelector(".je-ddd-section")||r.querySelector(".streaming-lookup-container")||r.querySelector(".itemExternalLinks")||r.querySelector(".tagline");g?g.after(t):console.error(`${i} Could not find a suitable anchor to insert reviews.`),s?.remove();let h=a&&$t(t,a)[m];h instanceof HTMLElement?h.focus({preventScroll:!0}):a&&be(t)}var $t=(r,t)=>[...r.querySelectorAll(t.tagName)].filter(i=>i.className===t.className&&i.getAttribute("href")===t.getAttribute("href"));function be(r){for(let t of[".je-review-submit-btn",".je-review-edit-btn",".je-review-write-btn","summary"]){let i=r?.querySelector(t);if(i){i.focus({preventScroll:!0});return}}}function ye(r){let t=document.activeElement;return t&&r.contains(t)?()=>{t.isConnected||be(r)}:()=>{}}var Lt=`
                .je-msym-rounded {
                    font-family: 'JE Material Symbols Rounded';
                    font-weight: normal;
                    font-style: normal;
                    line-height: 1;
                    letter-spacing: normal;
                    text-transform: none;
                    display: inline-block;
                    white-space: nowrap;
                    word-wrap: normal;
                    direction: ltr;
                    -webkit-font-feature-settings: 'liga';
                    font-feature-settings: 'liga';
                    -webkit-font-smoothing: antialiased;
                }
                /* Some themes style .detailSection as a grid, and a flex/grid
                   item's default min-width is auto \u2014 so this section's
                   horizontally-scrolling card row can report its full
                   unscrolled width as intrinsic size and blow out past the
                   viewport. width:100%+min-width:0 here and on the swipe
                   container below keep both pinned to the available width. */
                :root { --je-ink: var(--jf-palette-text-primaryChannel, 255 255 255); --je-ground: var(--jf-palette-common-backgroundChannel, 0 0 0); }
                .tmdb-reviews-section { margin: 2em 0 1em 0; display: flex !important; flex-direction: column; width: 100%; min-width: 0;}
                .tmdb-reviews-section summary { cursor: pointer; display: flex; align-items: center; justify-content: space-between; user-select: none; -webkit-user-select: none; -moz-user-select: none; -ms-user-select: none; -webkit-tap-highlight-color: transparent;}
                .tmdb-reviews-section summary::-webkit-details-marker { display: none; }
                .tmdb-reviews-section summary .expand-icon { color: rgba(var(--je-ink) / .8);transition: transform 0.2s ease-in-out;}
                .tmdb-reviews-section[open] summary .expand-icon { transform: rotate(180deg);}
                /* A closed section's buttons keep a size in Chromium: a TV remote is sent to them, cannot go there, and stands still. */
                .layout-tv .tmdb-reviews-section:not([open]) > :not(summary) { display: none; }
                .tmdb-review-swipe-container {
                    display: flex;
                    overflow-x: auto;
                    gap: 1.2em;
                    padding: 1em 0.5em;
                    scroll-snap-type: x mandatory;
                    width: 100%;
                    min-width: 0;
                }
                .tmdb-review-card {
                    flex: 0 0 85%;
                    max-width: 500px;
                    background: rgba(var(--je-ground) / 0.3);
                    border-radius: 8px;
                    border-left: 4px solid rgb(1, 180, 228);
                    padding: 1.5em;
                    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
                    scroll-snap-align: start;
                    display: flex;
                    flex-direction: column;
                }
                .je-anilist-review-card { border-left-color: rgb(61, 180, 242); }
                .je-review-source { color: rgb(1, 180, 228); display: inline-flex; align-items: center; gap: 0.3em; }
                .je-anilist-review-card .je-review-source { color: rgb(61, 180, 242); }
                .je-review-source-logo { width: 1.1em; height: 1.1em; border-radius: 3px; }
                .je-user-review-card {
                    border-left-color: rgb(94, 213, 95);
                    background: rgba(var(--je-ground) / 0.52);
                }
                @media (min-width: 768px) { .tmdb-review-card { flex-basis: 400px; } }
                .tmdb-review-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 1em; }
                .je-user-review-header { align-items: center; gap: 0.75em; }
                .tmdb-review-author-info { display: flex; flex-direction: column; gap: 0.3em; flex: 1; }
                .tmdb-review-author { color: rgb(var(--je-ink)); font-size: 1.1em; font-weight: 600; }
                .tmdb-review-date { color: rgba(var(--je-ink) / .65); font-size: 0.9em; display: flex; align-items: center; gap: 0.4em; }
                .tmdb-review-rating { display: inline-flex; align-items: center; color: #ffd700; background: rgba(255, 215, 0, 0.1); padding: 0.2em 0.5em; border-radius: 4px; gap: 0.2em;}
                .je-user-review-rating {
                    white-space: nowrap;
                    background: rgba(94, 213, 95, 0.12);
                    color: #ffd700;
                }
                .je-user-star-rating { display: inline-flex; align-items: center; gap: 0.02em; }
                .je-star-icon { position: relative; display: inline-block; width: 1em; height: 1em; color: rgba(var(--je-ink) / 0.28); }
                .je-star-icon svg { position: absolute; top: 0; left: 0; width: 100%; height: 100%; display: block; }
                .je-star-icon-fill { color: #ffd700; }
                .je-user-star-rating .je-star-icon { width: 1.05em; height: 1.05em; vertical-align: middle; }
                .tmdb-review-content-wrapper { flex-grow: 1; line-height: 1.7; overflow-y: auto; color: rgb(var(--je-ink)); font-size: 0.95em; }
                .tmdb-review-text { word-wrap: break-word; }
                .tmdb-review-text strong { color: rgb(var(--je-ink)); font-weight: 600; }
                .tmdb-review-text em { font-style: italic; color: rgb(var(--je-ink)); }
                .tmdb-review-text del { text-decoration: line-through; opacity: 0.7; }
                .tmdb-review-text code { background: rgba(var(--je-ink) / 0.1); padding: 2px 6px; border-radius: 3px; font-family: monospace; font-size: 0.9em; color: #ffa500; }
                .tmdb-review-text blockquote { border-left: 3px solid rgb(1, 180, 228); padding-left: 1em; margin: 0.8em 0; color: rgba(var(--je-ink) / .65); font-style: italic; }
                .tmdb-review-text h1, .tmdb-review-text h2, .tmdb-review-text h3, .tmdb-review-text h4, .tmdb-review-text h5, .tmdb-review-text h6 { color: rgb(var(--je-ink)); margin: 0.8em 0 0.4em 0; font-weight: 600; }
                .tmdb-review-text h1 { font-size: 1.5em; }
                .tmdb-review-text h2 { font-size: 1.3em; }
                .tmdb-review-text h3 { font-size: 1.15em; }
                .tmdb-review-text h4, .tmdb-review-text h5, .tmdb-review-text h6 { font-size: 1.05em; }
                .tmdb-review-text ul, .tmdb-review-text ol { margin: 0.5em 0; padding-left: 1.5em; }
                .tmdb-review-text li { margin: 0.3em 0; }
                .tmdb-review-text hr { border: none; border-top: 1px solid rgba(var(--je-ink) / 0.2); margin: 1em 0; }
                .tmdb-review-text a { color: rgb(1, 180, 228); text-decoration: underline; }
                .tmdb-review-text a:hover { color: rgb(50, 200, 250); }
                /* emby-linkbutton gives links button padding, margin and weight, which breaks line spacing */
                .tmdb-review-text a[is="emby-linkbutton"] { display: inline !important; padding: 0 !important; margin: 0 !important; min-width: 0 !important; font-weight: inherit !important; vertical-align: baseline !important; }
                .tmdb-review-toggle { color: rgb(1, 180, 228); font-weight: bold; cursor: pointer; text-decoration: underline; margin-left: 0.3em; }
                .je-review-translate { display: inline-flex; align-items: center; gap: 0.3em; margin-top: 0.5em; color: rgb(1, 180, 228); font-size: 0.9em; cursor: pointer; }
                .je-review-translate .je-msym-rounded { font-size: 1.3em; }
                .je-review-translate-label { text-decoration: underline; }

                /* User avatar */
                .je-user-avatar-wrapper { flex-shrink: 0; }
                .je-user-avatar { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; border: 2px solid rgb(94, 213, 95); display: block; }

                /* Action bar */
                .je-review-action-bar { padding: 0.5em 0.5em 0; display: flex; gap: 0.75em; } .je-review-unavailable { opacity: 0.75; font-size: 0.9em; }
                .je-user-review-actions { display: flex; gap: 0.5em; flex-shrink: 0; }

                /* Shared button style */
                .je-review-btn {
                    background: rgba(var(--je-ink) / 0.08);
                    border: 1px solid rgba(var(--je-ink) / 0.15);
                    border-radius: 6px;
                    color: rgb(var(--je-ink));
                    cursor: pointer;
                    font-size: 0.85em;
                    padding: 0.35em 0.9em;
                    transition: background 0.15s;
                }
                .je-review-btn:hover { background: rgba(var(--je-ink) / 0.15); }
                .je-review-write-btn { border-color: rgb(94, 213, 95); color: rgb(94, 213, 95); }
                .je-review-write-btn:hover { background: rgba(94, 213, 95, 0.15); }
                .je-review-edit-btn, .je-review-delete-btn, .je-review-submit-btn, .je-review-cancel-btn {
                    width: 2.4em;
                    height: 2.4em;
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    padding: 0;
                }
                .je-review-edit-btn .material-icons, .je-review-delete-btn .material-icons, .je-review-submit-btn .material-icons, .je-review-cancel-btn .material-icons, .je-star-clear-btn .material-icons { font-size: 18px; }
                .je-review-edit-btn { border-color: rgb(94, 213, 95); color: rgb(94, 213, 95); }
                .je-review-delete-btn { border-color: rgb(244, 67, 54); color: rgb(244, 67, 54); }
                .je-review-delete-btn:hover { background: rgba(244, 67, 54, 0.15); }

                /* Inline review form */
                .je-review-form-placeholder { padding: 0 0.5em; }
                .je-review-form {
                    background: rgba(var(--je-ground) / 0.4);
                    border: 1px solid rgba(94, 213, 95, 0.4);
                    border-radius: 8px;
                    padding: 1.2em;
                    margin: 0.75em 0;
                    display: flex;
                    flex-direction: column;
                    gap: 0.75em;
                }
                .je-review-form-title { margin: 0; font-size: 1em; color: rgb(var(--je-ink)); font-weight: 600; }
                .je-review-star-picker { display: flex; align-items: center; gap: 0.3em; }
                .je-star-btn {
                    display: inline-flex;
                    align-items: center;
                    background: none;
                    border: none;
                    cursor: pointer;
                    padding: 0;
                    line-height: 1;
                    transition: transform 0.1s;
                }
                .je-star-btn .je-star-icon { width: 1.6em; height: 1.6em; pointer-events: none; }
                .je-star-btn:hover { transform: scale(1.2); }
                .je-star-clear-btn {
                    background: rgba(var(--je-ink) / 0.08);
                    border: 1px solid rgba(var(--je-ink) / 0.15);
                    border-radius: 6px;
                    cursor: pointer;
                    color: rgba(var(--je-ink) / 0.7);
                    width: 2.2em;
                    height: 2.2em;
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    padding: 0;
                }
                .je-star-clear-btn:hover { background: rgba(var(--je-ink) / 0.15); }
                .je-star-label { color: #ffd700; font-size: 0.9em; margin-left: 0.25em; min-width: 2.5em; }
                .je-review-textarea {
                    width: 100%;
                    min-height: 100px;
                    resize: vertical;
                    background: rgba(var(--je-ink) / 0.06);
                    border: 1px solid rgba(var(--je-ink) / 0.15);
                    border-radius: 6px;
                    color: rgb(var(--je-ink));
                    font-size: 0.95em;
                    padding: 0.6em 0.8em;
                    box-sizing: border-box;
                    font-family: inherit;
                    line-height: 1.5;
                }
                .je-review-textarea:focus { outline: none; border-color: rgb(94, 213, 95); }
                .je-review-char-counter { font-size: 0.8em; color: rgba(var(--je-ink) / 0.4); text-align: right; }
                .je-review-form-btns { display: flex; gap: 0.75em; }
                .je-review-submit-btn { border-color: rgb(94, 213, 95); color: rgb(94, 213, 95); }
                .je-review-submit-btn:hover { background: rgba(94, 213, 95, 0.15); }
                .je-review-submit-btn:disabled { opacity: 0.5; cursor: not-allowed; }
                .je-review-form-error { color: rgb(244, 67, 54); font-size: 0.85em; min-height: 1em; }

                /* Average user rating chip in item details */
                .je-avg-user-rating-chip .starIcon { color: #e91e8c !important; }
                /* Remove the padding coming from using critic rating container */
                .je-avg-user-rating-chip { padding-left: 0 !important; }
                /* Remove the % added by ElegantFin Theme */
                .mediaInfoCriticRating.mediaInfoItem.je-avg-user-rating-chip::after {
                    content: "";
                }
            `;var d=ue("Reviews"),Fe=me(d),He=350,Mt=()=>!!(d.pluginConfig.ShowReviews&&d.pluginConfig.TmdbEnabled),Oe=()=>!!d.pluginConfig.ShowUserReviews,_t=()=>!!d.pluginConfig.ShowAnilistReviews;function er(r){let t="\u{1FABC} Jellyfin Enhanced: Reviews:",i=new WeakMap,s=new WeakMap,a=new WeakMap,m=rt(),g=new Map,h=new Map,R=()=>{m.clear(),g.clear(),h.clear(),document.querySelectorAll(".tmdb-reviews-section, .je-avg-user-rating-chip").forEach(e=>e.remove()),i=new WeakMap,s=new WeakMap};r(R),r(d.session?.onUserChange("details-reviews",R));let c=e=>d.escapeHtml(e),u=e=>gt(e,c);async function y(e,n){try{if(n!=="Series"&&n!=="Movie"&&n!=="Season"&&n!=="Episode"||!d.pluginConfig.SpoilerBlurEnabled||d.pluginConfig.SpoilerStripReviews===!1)return!1;Fe.peer("spoilerBlur")||await d.loader?.ensure?.(["spoiler-guard"]);let o=Fe.peer("spoilerBlur");if(!o)return console.warn(`${t} Spoiler Guard did not load; suppressing reviews fail-closed.`),!0;if(typeof o.whenLoaded=="function"&&await o.whenLoaded(),typeof o.isLoadOk=="function"&&!o.isLoadOk())return console.warn(`${t} Spoiler Guard state load failed; suppressing reviews fail-closed.`),!0;if(typeof o.getUserPrefs=="function"&&(o.getUserPrefs()||{}).HideReviews===!1)return!1;if(n==="Movie"){let p=o.isMovieInScope;if(typeof p!="function")throw new TypeError("Spoiler Guard movie scope unavailable");return await p.call(o,e?.Id||"")}let l=n==="Series"?e?.Id||"":e?.SeriesId||"";return!!(o.isEnabledFor&&o.isEnabledFor(l))}catch(o){return console.warn(`${t} Spoiler Guard check failed; suppressing reviews:`,o),!0}}function w(e){try{let n=e||ie()||document;n.querySelector(".tmdb-reviews-section")?.remove(),n.querySelector(".je-avg-user-rating-chip")?.remove()}catch(n){console.warn(`${t} removeReviewsSection failed:`,n)}}function I(e,n){let o=n==="Series"?"tv":"movie",l=ve(e),p=`/${o}/${l}/reviews?language=en-US&page=1`,b=`${Q().getUrl(`/JellyfinEnhanced/tmdb/${o}/${l}/reviews`)}?language=en-US&page=1`;return d.core.api.fetch(b,{cacheKey:`tmdb:${p}`}).then(wt).catch($=>(console.error(`${t} Failed to fetch reviews.`,$),null))}let S=e=>parseInt(e?.ProviderIds?.AniList||e?.ProviderIds?.Anilist||"",10)||0;function f(e){let n=`anilistId=${e}`;return d.core.api.fetch(`${Q().getUrl("/JellyfinEnhanced/anilist/reviews")}?${n}`,{cacheKey:`anilist:${n}`}).then(vt).catch(o=>(console.error(`${t} Failed to fetch AniList reviews.`,o),null))}function A(e,n,o){if(o!=="Movie"&&o!=="Series")return[];let l=_t()?S(e):0;return[...Mt()?[I(n.split(":")[0]??"",o)]:[],...l?[f(l)]:[]]}let U=e=>e.split(":").map(ve).join(":");function xe(e,n){return d.core.api.plugin(`/reviews/${n}/${U(e)}`,m.list().some(o=>o.title===le({apiMediaType:n,tmdbKey:e}))?{skipCache:!0}:void 0).then(ht).catch(o=>(console.error(`${t} Failed to fetch user reviews.`,o),null))}async function ae(e,n,o,l){try{return await d.core.api.plugin(`/reviews/${n}/${U(e)}`,{method:"POST",body:{content:o,rating:l||null},skipRetry:!0})}catch(p){let b=se(p);throw new Error(b.responseMessage||b.message)}}async function te(e,n){await d.core.api.plugin(`/reviews/${n}/${U(e)}`,{method:"DELETE",skipRetry:!0})}async function Dt(e,n,o){let l=(e||"").replace(/-/g,"");try{await d.core.api.plugin(`/reviews/admin/${ve(l)}/${o}/${U(n)}`,{method:"DELETE",skipRetry:!0})}catch(p){throw se(p).status===404?new Error("No matching review to delete (it may have already been removed)."):p}}let ke=new Set;function q(e,n,o){let l;try{l=d.t(e,o)}catch(p){console.warn(`${t} JE.t('${e}') threw, using fallback:`,p),l=null}return!l||l===e?(ke.has(e)||(ke.add(e),console.warn(`${t} Missing translation key '${e}', using inline fallback.`)),xt(n,o)):l}let je=e=>`<span class="tmdb-review-toggle">${d.t(e)}</span>`;function Se(e,n){let o=e.length>He;return u(o&&!n?e.substring(0,He):e)+(o?je(n?"reviews_read_less":"reviews_read_more"):"")}function At(e){let n=document.createElement("div");n.className="tmdb-review-card";let o=e.source==="anilist";o&&n.classList.add("je-anilist-review-card"),n.dataset.fullContent=e.content||"";let l=e.content||d.t("reviews_no_text"),p=he(e.created_at),b=e.rating?`<span class="tmdb-review-rating">${d.icon(d.IconName.STAR)} ${e.rating}</span>`:"";n.innerHTML=`
                <div class="tmdb-review-header">
                    <div class="tmdb-review-author-info">
                        <strong class="tmdb-review-author">${c(e.author||d.t("reviews_anonymous"))}</strong>
                        <span class="tmdb-review-date">${c(p)}</span>
                    </div>
                    ${b}
                </div>
                <div class="tmdb-review-content-wrapper">
                    <p class="tmdb-review-text"></p>
                </div>
            `;let $=e.url||"",C=o?/^https:\/\/anilist\.co\//.test($)?$:"":/^https:\/\/www\.themoviedb\.org\//.test($)?$:"",L=C?d.helpers.createExternalLink(C,{className:"je-review-source",resetStyle:!0}):Object.assign(document.createElement("span"),{className:"je-review-source"}),k=document.createElement("img");k.src=d.cdn.url("mdblist-logos",o?"anilist.png":"tmdb.png"),k.alt="",k.className="je-review-source-logo",k.loading="lazy",L.append(k,o?"AniList":"TMDB");let x=n.querySelector(".tmdb-review-date");p&&x?.append(Object.assign(document.createElement("span"),{textContent:"\xB7"})),x?.append(L);let F=n.querySelector(".tmdb-review-text");return F&&(F.innerHTML=Se(l,!1)),Nt(n,e.content||""),n}function Pt(){let e="";try{e=localStorage.getItem(`${Ie()}-language`)||""}catch{}return yt(e||document.documentElement.lang||"")}let qe=()=>kt(()=>d.core.api.plugin("/translate/languages",{skipRetry:!0}).then(e=>ee(O(e,"languages")).filter(n=>typeof n=="string"))),Be=qe();function Ut(e){let n=se(e);if(n.status===429||n.responseCode==="translation_rate_limited"){let o=n.retryAfterSeconds;return o!==void 0&&o>0?d.t("reviews_translate_rate_limited_wait",{seconds:o}):d.t("reviews_translate_rate_limited")}return n.responseCode==="translation_refused"?d.t("reviews_translate_refused"):d.t("reviews_translate_failed")}function Nt(e,n){if(!d.pluginConfig.ReviewTranslationEnabled||!n.trim())return;let o=Pt();o&&Promise.all([St(o.browser),d.pluginConfig.ReviewTranslationServer?Be().then(l=>l.includes(o.server),l=>(console.warn(`${t} Translation languages unavailable; asking again on the next render.`,l),!1)):!1]).then(([l,p])=>{if(!l&&!p)return;let b=e.querySelector(".tmdb-review-text"),$=b?.parentElement;if(!b||!$)return;let C=document.createElement("span");C.className="je-review-translate";let L=Object.assign(document.createElement("span"),{className:"je-msym-rounded",textContent:"translate"});L.setAttribute("aria-hidden","true");let k=Object.assign(document.createElement("span"),{className:"je-review-translate-label"});C.append(L,k);let x=T=>{k.textContent=d.t(T)};x("reviews_translate"),$.appendChild(C);let F=async T=>{if(l)try{return await Et(T,o.browser)}catch(K){if(!p)throw K}let D=await d.core.api.plugin("/translate",{method:"POST",body:{text:T,target:o.server},skipRetry:!0}),P=_(O(D,"text"));if(P===void 0)throw new Error("Invalid translation response");return P},G=async()=>{let T=mt(n),[D,P]=await Promise.all([F(ut(n)),T.length?F(T.map(K=>K.label.replace(/\s+/g," ")).join(`
`)):""]);return T.length?pt(D,T,P.split(`
`)):D},z=T=>{b.innerHTML=Se(T,b.classList.contains("expanded"))},j=!1;C.addEventListener("click",async()=>{if(!j){if(e.dataset.showTranslated==="1"){e.dataset.showTranslated="0",z(n),x("reviews_translate");return}if(e.dataset.translatedContent===void 0){j=!0,x("reviews_translating");let T=_e(d.session);try{e.dataset.translatedContent=await G()}catch(D){x("reviews_translate"),T()&&d.toast(Ut(D),void 0,{failed:!0});return}finally{j=!1}}e.dataset.showTranslated="1",z(e.dataset.translatedContent??""),x("reviews_show_original")}})})}function Ft(e,n,o,l){let p=document.createElement("div");p.className="tmdb-review-card je-user-review-card";let b=e.content||"",$=he(e.updatedAt)||he(e.createdAt),C=e.rating?`<span class="tmdb-review-rating je-user-review-rating">${ft(e.rating)}</span>`:"",L=Q().getUrl("/UserImage",{userId:e.userId}),k=oe(e.userId,n.id),x=!k&&n.isAdmin,F=q("reviews_edit","Edit"),G=q("reviews_delete","Delete"),z=q("reviews_admin_delete","Delete as admin"),j="";k?j=`
                <div class="je-user-review-actions">
                    <button class="je-review-btn je-review-edit-btn" title="${c(F)}"><span class="material-icons" aria-hidden="true">edit</span></button>
                    <button class="je-review-btn je-review-delete-btn" title="${c(G)}"><span class="material-icons" aria-hidden="true">delete</span></button>
                </div>`:x&&(j=`
                <div class="je-user-review-actions">
                    <button class="je-review-btn je-review-delete-btn je-review-admin-delete-btn" title="${c(z)}"><span class="material-icons" aria-hidden="true">delete</span></button>
                </div>`),p.innerHTML=`
                <div class="tmdb-review-header je-user-review-header">
                    <div class="je-user-review-avatar-wrapper">
                        <img class="je-user-avatar" src="${c(L)}" alt="">
                    </div>
                    <div class="tmdb-review-author-info">
                        <strong class="tmdb-review-author">${c(e.userName||d.t("reviews_user"))}</strong>
                        <span class="tmdb-review-date">${c($)}</span>
                    </div>
                    ${C}
                    ${j}
                </div>
                ${b.length>0?`
                <div class="tmdb-review-content-wrapper">
                    <p class="tmdb-review-text"></p>
                </div>`:""}
            `;let T=p.querySelector(".je-user-avatar");T&&(T.onerror=()=>{T.style.display="none"});let D=p.querySelector(".tmdb-review-text");return D&&(D.innerHTML=Se(b,!1)),p.dataset.fullContent=b,k?(p.querySelector(".je-review-edit-btn")?.addEventListener("click",()=>o(e)),p.querySelector(".je-review-delete-btn")?.addEventListener("click",()=>l(e))):x&&p.querySelector(".je-review-admin-delete-btn")?.addEventListener("click",()=>l(e)),p}function ze(e,n){let o=bt(n);if(e.querySelector(".je-avg-user-rating-chip")?.remove(),!o)return;let l=document.createElement("div");l.className="mediaInfoCriticRating mediaInfoItem je-avg-user-rating-chip",l.title=q("reviews_avg_rating_tooltip","Average rating from {count} user(s)",{count:o.count}),l.innerHTML=`<span class="je-msym-rounded starIcon" aria-hidden="true" style="color:#e91e8c;">person_heart</span>${c(o.display)}`;let p=e.querySelector(".mediaInfoCriticRating")||e.querySelector(".starRatingContainer");p?.parentNode?p.parentNode.insertBefore(l,p.nextSibling):e.querySelector(".mediaInfoItems")?.appendChild(l)}let Ke=e=>`${d.t("reviews_title",{count:e})} <i class="material-icons expand-icon" aria-hidden="true">expand_more</i>`;function Ht(e){w(e),Ne(e,Object.assign(document.createElement("details"),{className:"detailSection tmdb-reviews-section",innerHTML:`<summary class="sectionTitle focusable">${Ke("\u2026")}</summary>`}),t)}let le=({apiMediaType:e,tmdbKey:n})=>`${e}:${n}`,Ee=e=>[...document.querySelectorAll(".tmdb-reviews-section")].map(n=>a.get(n)).filter(n=>n?.title===e);function We(e,n,o,l,p){let b=le(e),$=`review:${b}:${n}`,C={};h.set($,C);let L=()=>{for(let x of Ee(b))x?.draw()},k=null;et(d).press({key:$,show(){return k=m.add({title:b,userId:n,review:o}),L(),()=>{k?.drop(),L()}},send:l,done(){k?.agreed();for(let x of Ee(b))x&&(x.users=Pe(x.users,n,o));Ve(e)},failed:x=>p(x,h.get($)===C)})}function Ve({tmdbKey:e}){let n=Fe.peer("invalidateUserReviewTagCache");typeof n=="function"&&n(e)}function Ot(e,n,o,l,p,b){let $=o===null,{tmdbKey:C,apiMediaType:L}=p,k=le(p),x=()=>m.list().reduce((v,M)=>M.title===k?Pe(v,M.userId,M.review):v,de.users),F=()=>x().find(v=>oe(v.userId,b.id)),G=_e(d.session),z,j=document.createElement("details");j.className="detailSection tmdb-reviews-section";let T=Le(d.session,Me()||"",l),D=()=>j.isConnected&&T.current();d.currentSettings?.reviewsExpandedByDefault&&j.setAttribute("open","");let P=document.createElement("summary");P.className="sectionTitle focusable",j.appendChild(P);let K=document.createElement("div");K.className="je-review-action-bar",$&&K.appendChild(Object.assign(document.createElement("div"),{className:"je-review-unavailable",textContent:q("reviews_user_unavailable","User reviews couldn't be loaded. Leave this page and open it again to try once more.")}));let X=document.createElement("button");X.className="je-review-btn je-review-write-btn",X.textContent=d.t("reviews_add"),j.appendChild(K);let Y=document.createElement("div");Y.className="je-review-form-placeholder",j.appendChild(Y);let ce=document.createElement("div");ce.className="tmdb-review-swipe-container";let Te=(v=!1)=>{if(!D())return;let M=F(),H=It(d,{start:g.get(k)??M??null,adding:!M,unsaved:v},N=>{D()&&Wt(N)},()=>{let N=ye(j);g.delete(k),Y.replaceChildren(),N()});Y.replaceChildren(H),j.setAttribute("open",""),(!v||j.contains(document.activeElement?.closest(".je-review-edit-btn, .je-review-write-btn")??null))&&H.querySelector(v?".je-review-submit-btn":".je-review-textarea")?.focus({preventScroll:v})},Wt=v=>{let M=F(),H=new Date().toISOString(),N=ye(j);g.delete(k),Y.replaceChildren(),We(p,b.id,{userId:b.id,userName:M?.userName??b.name,...v,createdAt:M?.createdAt??H,updatedAt:H},()=>ae(C,L,v.content,v.rating),(V,B)=>{if(console.warn(`${t} Review not saved:`,V),!B)return null;g.set(k,v);for(let re of Ee(k))re?.writeAgain();return d.t("reviews_form_error_save")}),N()},Vt=async v=>{if(!D())return;let M=oe(v.userId,b.id),H=v.userName||d.t("reviews_user"),N=M?q("reviews_delete_title","Delete review"):q("reviews_admin_delete_title","Delete review (admin)"),V=M?q("reviews_delete_confirm","Delete your review for this item?"):q("reviews_admin_delete_confirm","Delete this review by {user}? This cannot be undone.",{user:H});!await Rt(t,V,N)||!D()||(We(p,v.userId,null,()=>M?te(C,L):Dt(v.userId,C,L),B=>{console.error(`${t} Delete failed`,B);let re=q("reviews_delete_error_title","Delete failed"),Jt=q("reviews_delete_error_body","Could not delete the review: {err}",{err:se(B).message||"Unknown error"});return Tt(t,Jt,re,()=>{document.activeElement===document.body&&be(l.querySelector(".tmdb-reviews-section"))}),D()&&Ge(l),null}),D()&&M&&X.focus({preventScroll:!0}))},de={title:k,users:o??[],draw(){let v=x(),M=ye(j),H=Oe()&&!$&&!F(),N=e.count();H?X.parentNode||K.append(X):X.remove();let V=Ke(N===null?"\u2026":v.length+Number(N));P.dataset.count!==V&&(P.innerHTML=P.dataset.count=V),z=tt(ce,[...v.map(B=>({key:`user ${JSON.stringify(B)}`,make:()=>Ft(B,b,()=>Te(),Vt)})),...e.shown().map((B,re)=>({key:`outside ${re}`,make:()=>At(B)}))],z),M(),j.isConnected&&ze(l,v)},writeAgain(){Y.firstChild||Te(!0)}};a.set(j,de),de.draw();for(let v of n)v.then(()=>{G()&&j.isConnected&&de.draw()});j.appendChild(ce),X.addEventListener("click",()=>{Y.querySelector(".je-review-form")?Y.replaceChildren():Te()}),ce.addEventListener("click",v=>{let M=v.target;if(!(M instanceof Element)||!M.classList.contains("tmdb-review-toggle"))return;let H=M.parentElement,N=H?.closest(".tmdb-review-card");if(!H||!N)return;let V=(N.dataset.showTranslated==="1"?N.dataset.translatedContent:N.dataset.fullContent)||"",B=H.classList.toggle("expanded");H.innerHTML=B?u(V)+je("reviews_read_less"):u(V.substring(0,He))+je("reviews_read_more")}),j.addEventListener("toggle",()=>{if(D())try{let v=d.currentSettings=d.currentSettings||d.loadSettings?.()||{};v.reviewsExpandedByDefault!==j.open&&(v.reviewsExpandedByDefault=j.open,typeof d.saveUserSettings=="function"&&d.saveUserSettings("settings.json",v))}catch(v){console.error(`${t} Failed to persist reviews expanded state`,v)}}),Ne(l,j,t),ze(l,x())}async function qt(e,n,o){if(!e)return null;if(n==="Movie"||n==="Series"){let p=e.ProviderIds.Tmdb;return p?{tmdbKey:p,apiMediaType:n==="Movie"?"movie":"tv"}:null}if(n!=="Season"&&n!=="Episode")return null;let l=e.SeriesProviderIds.Tmdb;if(!l&&e.SeriesId)try{l=(await o(e.SeriesId))?.ProviderIds.Tmdb}catch{}return!l||e.IndexNumber==null?null:n==="Season"?{tmdbKey:`${l}:s${e.IndexNumber}`,apiMediaType:"tv"}:e.ParentIndexNumber==null?null:{tmdbKey:`${l}:s${e.ParentIndexNumber}:e${e.IndexNumber}`,apiMediaType:"tv"}}async function Bt(){let e=Q(),n=null;try{n=e.getCurrentUser?await e.getCurrentUser():null}catch{n=null}return{id:_(O(n,"Id"))||e.getCurrentUserId()||"",name:_(O(n,"Name")),isAdmin:nt(O(O(n,"Policy"),"IsAdministrator"))===!0}}async function Je(e,n,o=!1){let l=Me(),p=Ie();if(!l||!p)return;let b=Le(d.session,l,e),$={};s.set(e,$);let C=()=>b.current()&&s.get(e)===$,L=await ge(d.helpers,l,!0,p);if(!C())return;let k=L?.Type;if(!L||!k){w(e),i.delete(e);return}if(await y(L,k)){C()&&(w(e),i.delete(e));return}if(!C()||!o&&i.get(e)?.current()&&e.querySelector(".tmdb-reviews-section"))return;let x=await qt(L,k,P=>n(p,P,l));if(!x||!k||!C())return;let F=A(L,x.tmdbKey,k),G=jt(F.length),z=F.map(P=>P.then(K=>{G.take(K)}));o||Ht(e);let j=m.asking(),[T,D]=await Promise.all([Oe()?xe(x.tmdbKey,x.apiMediaType):Promise.resolve([]),Bt(),...o==="whole"?z:[]]);!C()||o&&e.querySelector(".je-review-form")||(T&&j(P=>P.title!==le(x)),Ot(G,z,T,e,x,D),T?i.set(e,{current:b.current,item:L}):i.delete(e),Ve(x))}async function Ge(e,n="users"){try{await Je(ie()||e,async(o,l)=>it(await Q().getItem(o,l)),n)}catch(o){console.error(`${t} Failed to refresh reviews:`,o)}}async function Ye(e){if(e){i.get(e)?.current()||(w(e),i.delete(e));try{await Je(e,(n,o,l)=>ot(d.helpers,l,o,n))}catch(n){console.error(`${t} Error processing page:`,n)}}}function Xe(){let e=ie();for(let n of document.querySelectorAll(".tmdb-reviews-section, .je-avg-user-rating-chip"))e?.contains(n)||n.remove();return e}async function zt(){let e=Xe();if(!e)return;let n=i.get(e);n?.current()&&await y(n.item,n.item.Type)&&i.get(e)===n?(w(e),i.delete(e)):await Ye(ie())}let Re=new AbortController;r(()=>{Re.abort()}),window.addEventListener("je:spoiler-state-changed",()=>{s=new WeakMap,setTimeout(()=>{Re.signal.aborted||zt()},0)},{signal:Re.signal});function Kt(){let e="tmdb-reviews-enhanced-styles";if(document.getElementById(e))return;let n=document.createElement("style");n.id=e,n.textContent=Lt,document.head.appendChild(n),r(()=>{n.remove()})}return Kt(),r(at(d.helpers,e=>{Ye(e)})),({config:e,settings:n,answers:o,words:l})=>{if(n.has("reviewsExpandedByDefault"))for(let b of document.querySelectorAll(".tmdb-reviews-section"))b.open=!!d.currentSettings?.reviewsExpandedByDefault;if(!e.size&&!o&&!l)return;Be=qe(),l&&ke.clear();let p=Xe();p&&Ge(p,"whole")}}d.initializeReviewsScript=Ze(d,{name:"reviews",config:["ShowReviews","ShowUserReviews","ShowAnilistReviews","ReviewTranslation*"],settings:["reviewsExpandedByDefault"],answers:!0,words:!0,enabled:()=>Mt()||Oe()||_t(),busy:()=>!!document.querySelector(".je-review-form"),start:er});})();
})();
