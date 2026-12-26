(() => {
"use strict";(()=>{function W(r){let t=window.JellyfinEnhanced?.core?.sharedModules?.[r];if(!t)throw new Error(`${r} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return t}function E(r,t){return r[t]}var Z=W("features/details-providers/host"),Q=E(Z,"api"),ue=E(Z,"bridge"),Ce=E(Z,"browserTranslator"),Ie=E(Z,"currentUserId"),$e=E(Z,"dashboard"),me=E(Z,"detailsContext");function Ze(r,t){let i=!1;return r.live?.switched(t)??(()=>{i||!t.enabled()||(i=!0,t.start(()=>{}))})}function pe(r){return String(r??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var Qe=6e3;function Gt(r,t){let i=new Map,s=0;function l(g){try{g()}catch(a){t(a)}}let u=({press:g})=>g.state!==void 0;function f({takeBack:g},{takeBack:a}){return()=>{l(g),l(a)}}async function b(g,a){for(;i.get(g)===a;){let[m]=a;if(!m){i.delete(g);return}let{press:S}=m;try{let j=await S.send();if(i.get(g)!==a)return;a.shift(),l(()=>{S.done?.(j)})}catch(j){if(i.get(g)!==a)return;a.shift();let $=u(m)&&a.find(u);if($){$.takeBack=f($,m);continue}s=Date.now()+Qe,l(m.takeBack),l(()=>{let _=S.failed(j);_&&r(_)})}}}return{press(g){let a=i.get(g.key),m=a??[],S=m.filter(u).pop();if(S&&S.press.state===g.state)return;let j={press:g,takeBack(){}};m.push(j),i.set(g.key,m);try{j.takeBack=g.show()}catch($){throw m.pop(),a||i.delete(g.key),$}if(u(j)&&S&&S!==m[0]&&S===m[m.length-2]){m.splice(-2,1),j.takeBack=f(j,S);let $=m.slice(0,-1).filter(u).pop();$&&$.press.state===g.state&&(m.pop(),$.takeBack=f(j,$))}a||b(g.key,m)},unconfirmed:g=>i.get(g)?.filter(u).pop()?.press.state,busy:()=>i.size>0||Date.now()<s,forget(){i.clear(),s=0}}}function et(r){let t=r.core??(r.core={});if(t.answerFirst)return t.answerFirst;let{press:i,forget:s,...l}=Gt(u=>{r.toast?.(pe(u),Qe,{failed:!0})},u=>{console.error("\u{1FABC} Jellyfin Enhanced: after a press:",u)});return r.session?.onUserChange?.("answer-first",s),t.answerFirst={...l,press(u){r.session?.checkNow?.("answer-first"),i(u)}}}function tt(r,t,i=new Map){let s=new Map;for(let f of t){let b=f.key;for(;s.has(b);)b+="+";let g=i.get(b);g&&f.touch?.(g),s.set(b,g??f.make())}let l=new Set(s.values());for(let f of[...r.childNodes])l.has(f)||f.remove();let u=r.firstChild;for(let f of l)f===u?u=u.nextSibling:r.insertBefore(f,u);return s}function rt(){let r=[];return{list:()=>r.map(t=>t.change),add(t){let i={change:t,agreed:!1};return r.push(i),{agreed(){i.agreed=!0},drop(){r=r.filter(s=>s!==i)}}},asking(){let t=new Set(r.filter(i=>i.agreed));return(i=()=>!1)=>{r=r.filter(s=>!t.has(s)||i(s.change))}},clear(){r=[]}}}var ne=W("features/details-providers/page"),Le=E(ne,"detailsLease"),Me=E(ne,"hashItemId"),ge=E(ne,"lookupDetailsItem");var _e=E(ne,"sessionLease"),ie=E(ne,"visibleDetailPage");var J=W("features/details-providers/wire"),nt=E(J,"bool"),it=E(J,"decodeDetailsItem");var se=E(J,"errorShape"),F=E(J,"field");var fe=E(J,"isRecord"),ee=E(J,"list"),we=E(J,"num");var M=E(J,"str");var st=E(J,"text");async function ot(r,t,i,s){let l=M(await me(ue("Details page")).own.features?.knownAhead?.(t,"seriesTmdb"));return l?{ProviderIds:{Tmdb:l}}:ge(r,i,!0,s)}var Yt=W("features/shared/details-drawn");var at=E(Yt,"onDetailsDrawn");var Xt=W("features/details-providers/links");var ve=E(Xt,"pathSegment");function lt(){let r=window;if(!r.JellyfinEnhanced)throw new Error("Jellyfin Enhanced must initialize first");return r.JellyfinEnhanced}var Zt=()=>lt().core?.mediaLanguage?.dateLocale?.(),ct=r=>r.toLocaleDateString(Zt(),{day:"numeric",month:"short",year:"numeric"});function De(r){let t=String(r).replace(/<(https?:\/\/[^\s<>]+)>/gi,"$1").replace(/<a\s[^>]*?href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,"[$2]($1)").replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi,"**$2**").replace(/<(em|i)>([\s\S]*?)<\/\1>/gi,"*$2*").replace(/<br\s*\/?>/gi,`
`).replace(/<\/p>\s*<p[^>]*>/gi,`

`),i;do i=t,t=t.replace(/<\/?[a-z][^>]*>/gi,"");while(t!==i);return t}function ut(r){return De(r).replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/g,"$1").replace(/https?:\/\/[^\s<>"]+/g,"").replace(/(\*\*|__|~~|\*|`)/g,"").replace(/(^|\W)_([^_\n]+)_(?=\W|$)/g,"$1$2").replace(/[ \t]+/g," ").replace(/ ?\n ?/g,`
`).trim()}function mt(r){let t=[];for(let i of De(r).matchAll(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g))i[1]!==void 0&&i[2]!==void 0&&t.push({label:i[1],url:i[2]});return t}function pt(r,t,i){if(i.length!==t.length)return r;let s=r,l=[];return t.forEach((u,f)=>{let b=s.toLowerCase(),g=[u.label,i[f]||""].map(m=>m.trim().replace(/[[\]]/g,"")).find(m=>m&&b.includes(m.toLowerCase()));if(!g)return;let a=b.indexOf(g.toLowerCase());l.push(`[${s.substr(a,g.length)}](${u.url})`),s=`${s.slice(0,a)}${l.length-1}${s.slice(a+g.length)}`}),s.replace(/\u0001(\d+)\u0002/g,(u,f)=>l[Number(f)]??"")}function gt(r,t){if(!r)return"";let i=t(De(r)),s="\0JE";for(;i.includes(s);)s+="J";let l=[],u=_=>`${s}${l.push(_)-1}\0`,f=_=>_.replace(/\*\*(.+?)\*\*/g,"<strong>$1</strong>").replace(/__(.+?)__/g,"<strong>$1</strong>").replace(/\*(.+?)\*/g,"<em>$1</em>").replace(/_(.+?)_/g,"<em>$1</em>").replace(/~~(.+?)~~/g,"<del>$1</del>"),b=(_,x)=>`<a is="emby-linkbutton" href="${x}" target="_blank" rel="noopener noreferrer">${_}</a>`;i=i.replace(/`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/(?:(?!&(?:quot|lt|gt);)[^\s<])+)/gi,(_,x,H,q,xe)=>{if(x!==void 0)return u(`<code>${x}</code>`);if(H!==void 0&&q!==void 0)return u(b(f(H),q));let ae=xe??"",te=ae.replace(/(?:&#0*39;|&amp;|[.,;!?)])+$/,"");return u(b(te,te))+ae.slice(te.length)}),i=f(i);let g=i.split(/\r?\n/),a=[],m=!1,S=[],j=!1,$=[];for(let _ of g){let x=_.trim();if(x.startsWith("&gt; ")){m||(m=!0,S=[]),S.push(x.substring(5));continue}else m&&(a.push("<blockquote>"+S.join("<br>")+"</blockquote>"),m=!1,S=[]);if(/^[-*]\s+/.test(x)){j||(j=!0,$=[]),$.push("<li>"+x.substring(2)+"</li>");continue}else j&&(a.push("<ul>"+$.join("")+"</ul>"),j=!1,$=[]);let H=/^(#{1,6})\s/.exec(x);if(H?.[1]){let q=/^#+/.exec(x)?.[0].length??H[1].length;a.push(`<h${q}>${x.substring(q+1)}</h${q}>`);continue}if(/^([-*]){3,}$/.test(x)){a.push("<hr>");continue}a.push(x?_:"<br>")}return m&&a.push("<blockquote>"+S.join("<br>")+"</blockquote>"),j&&a.push("<ul>"+$.join("")+"</ul>"),l.reduce((_,x,H)=>_.split(`${s}${H}\0`).join(x),a.join(""))}var dt='<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>';function Ae(r){let t=Math.round(Math.max(0,Math.min(1,r))*100);return`<span class="je-star-icon" aria-hidden="true">
                <svg class="je-star-icon-base" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${dt}</svg>
                <svg class="je-star-icon-fill" style="clip-path: inset(0 ${100-t}% 0 0);" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${dt}</svg>
            </span>`}function ft(r){if(!r)return"";let t=Array.from({length:5},(i,s)=>Ae(Math.max(0,Math.min(1,r-s)))).join("");return`<span class="je-user-star-rating" role="img" aria-label="${pe(r)}/5">${t}</span>`}function he(r){return r?ct(new Date(r)):""}function wt(r){return ee(F(r,"results")).filter(fe).map(t=>({author:M(t.author),created_at:M(t.created_at),content:M(t.content),rating:we(F(t.author_details,"rating"))??null,url:M(t.url)}))}function vt(r){return ee(F(r,"Reviews")).filter(fe).map(t=>{let i=M(t.Content),s=M(t.Summary),l=we(t.Score);return{source:"anilist",author:st(t.Author),created_at:M(t.CreatedAt),content:s?`**${s}**

${i}`:i,rating:l?Number((l/10).toFixed(1)):null,url:M(t.Url)}})}function ht(r){return ee(F(r,"reviews")).filter(fe).map(t=>({userId:M(t.userId)??"",userName:M(t.userName),content:M(t.content),rating:we(t.rating)??null,createdAt:M(t.createdAt),updatedAt:M(t.updatedAt)}))}var oe=(r,t)=>r.replace(/-/g,"")===t.replace(/-/g,"");function Pe(r,t,i){let s=l=>!oe(l.userId,t);return i?r.every(s)?[...r,i]:r.map(l=>s(l)?l:i):r.filter(s)}function bt(r){let t=r.filter(s=>!!s.rating);if(t.length===0)return null;let i=t.reduce((s,l)=>s+l.rating,0)/t.length*2;return{display:Number.isInteger(i)?`${i}`:`${i.toFixed(1)}`,count:t.length}}function yt(r){let[t,i]=r.split("-"),s=(t||"").toLowerCase();if(!s||s==="en")return null;let l=s==="zh"&&/^(tw|hk|mo)$/i.test(i||"");return{server:l?"zt":s,browser:l?"zh-Hant":s}}function xt(r,t){let i=r;if(t)for(let[s,l]of Object.entries(t))i=i.replace(new RegExp(`\\{${s}\\}`,"g"),()=>String(l));return i}function kt(r){let t=null;return()=>{if(t)return t;let i=t=r();return i.catch(()=>{t===i&&(t=null)}),i}}function jt(r,t=10){let i=Math.ceil(t/r),s=[],l=[],u=0;return{take(f){s.push(...(f??[]).slice(0,i)),l.push(...(f??[]).slice(i)),++u===r&&s.push(...l.splice(0))},shown:()=>s.slice(0,t),count:()=>u>=r?s.length:null}}async function Et(r){try{let t=Ce();return!window.isSecureContext||!t?!1:await t.availability({sourceLanguage:"en",targetLanguage:r})!=="unavailable"}catch{return!1}}var Ue=new Map;async function St(r,t){let i=Ce();if(!i)throw new Error("Browser translator unavailable");let s=Ue.get(t)??{users:0,made:i.create({sourceLanguage:"en",targetLanguage:t})};Ue.set(t,s),s.users++;try{let l=await s.made,u=[];for(let f of r.split(`
`))u.push(f.trim()?await l.translate(f):f);return u.join(`
`)}finally{--s.users===0&&(Ue.delete(t),s.made.then(l=>{l.destroy?.()},()=>{}))}}function Rt(r,t,i){return new Promise(s=>{let l=$e();if(l&&typeof l.confirm=="function")try{l.confirm(t,i,s);return}catch(u){console.warn(`${r} Dashboard.confirm threw, falling back:`,u)}s(window.confirm(i?`${i}

${t}`:t))})}function Tt(r,t,i,s){let l=$e();if(l&&typeof l.alert=="function")try{l.alert({title:i||"",message:t||"",callback:s});return}catch(u){console.warn(`${r} Dashboard.alert threw, falling back:`,u)}window.alert(i?`${i}

${t}`:t),s()}var Qt={ArrowRight:.5,ArrowUp:.5,ArrowLeft:-.5,ArrowDown:-.5};function Ct(r,t,i){let s=r.querySelectorAll(".je-star-btn"),l=r.querySelector(".je-star-label"),u=a=>parseInt(a.dataset.value??"0",10),f=a=>{s.forEach(m=>{let S=Math.round(Math.max(0,Math.min(1,a-(u(m)-1)))*100),j=m.querySelector(".je-star-icon-fill");j&&(j.style.clipPath=`inset(0 ${100-S}% 0 0)`)})},b=a=>{t=a,i(a),f(a),l&&(l.textContent=a>0?`${a}/5`:"")},g=(a,m)=>{let S=a.getBoundingClientRect();return m-S.left<S.width/2?u(a)-.5:u(a)};b(t),s.forEach(a=>{a.addEventListener("click",m=>b(m.detail===0?u(a):g(a,m.clientX))),a.addEventListener("mousemove",m=>f(g(a,m.clientX))),a.addEventListener("mouseleave",()=>f(t))}),r.querySelector(".je-star-clear-btn")?.addEventListener("click",()=>b(0)),r.querySelector(".je-review-star-picker")?.addEventListener("keydown",a=>{if(!(a instanceof KeyboardEvent)||a.ctrlKey||a.altKey||a.metaKey||document.documentElement.classList.contains("layout-tv"))return;let m=Qt[a.key];m&&(a.preventDefault(),b(Math.max(0,Math.min(5,t+m))))})}function It({t:r,escapeHtml:t},{start:i,adding:s,unsaved:l},u,f){let b=document.createElement("div");b.className="je-review-form";let g=i?.rating||0;b.innerHTML=`
            ${s?`<h4 class="je-review-form-title">${r("reviews_add")}</h4>`:""}
            <div class="je-review-star-picker" role="radiogroup">
                ${[1,2,3,4,5].map(x=>`<button class="je-star-btn" data-value="${x}" type="button" aria-label="${t(r("reviews_stars",{count:x}))}">${Ae(0)}</button>`).join("")}
                <button class="je-star-clear-btn" type="button"><span class="material-icons" aria-hidden="true">close</span></button>
                <span class="je-star-label" aria-live="polite"></span>
            </div>
            <textarea class="je-review-textarea" maxlength="2000">${t(i?.content||"")}</textarea>
            <div class="je-review-char-counter"><span class="je-review-char-count">${i?.content?.length||0}</span>/2000</div>
            <div class="je-review-form-btns">
                <button class="je-review-btn je-review-submit-btn" type="button"><span class="material-icons" aria-hidden="true">save</span></button>
                <button class="je-review-btn je-review-cancel-btn" type="button"><span class="material-icons" aria-hidden="true">close</span></button>
            </div>
            <div class="je-review-form-error" aria-live="polite"></div>
        `;let a=x=>{let H=b.querySelector(x);if(!H)throw new Error(`Review form is missing ${x}`);return H},m=a(".je-review-textarea"),S=a(".je-review-char-count"),j=a(".je-review-submit-btn"),$=a(".je-review-cancel-btn"),_=a(".je-review-form-error");return Ct(b,g,x=>{g=x}),m.addEventListener("input",()=>{S.textContent=String(m.value.length)}),l&&(_.textContent=r("reviews_form_error_save")),j.addEventListener("click",()=>{let x=m.value.trim();if(!x&&!g){_.textContent=r("reviews_form_error_empty");return}u({content:x,rating:g||null})}),$.addEventListener("click",f),b}function Ne(r,t,i){let s=r.querySelector(".tmdb-reviews-section");s?.open&&t.setAttribute("open","");let l=s?.contains(document.activeElement)?document.activeElement:null,u=s&&l?$t(s,l).indexOf(l):-1,f=s||r.querySelector(".je-ddd-section")||r.querySelector(".streaming-lookup-container")||r.querySelector(".itemExternalLinks")||r.querySelector(".tagline");f?f.after(t):console.error(`${i} Could not find a suitable anchor to insert reviews.`),s?.remove();let b=l&&$t(t,l)[u];b instanceof HTMLElement?b.focus({preventScroll:!0}):l&&be(t)}var $t=(r,t)=>[...r.querySelectorAll(t.tagName)].filter(i=>i.className===t.className&&i.getAttribute("href")===t.getAttribute("href"));function be(r){for(let t of[".je-review-submit-btn",".je-review-edit-btn",".je-review-write-btn","summary"]){let i=r?.querySelector(t);if(i){i.focus({preventScroll:!0});return}}}function ye(r){let t=document.activeElement;return t&&r.contains(t)?()=>{t.isConnected||be(r)}:()=>{}}var Lt=`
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
            `;var d=ue("Reviews"),He=me(d),Fe=350,Mt=()=>!!(d.pluginConfig.ShowReviews&&d.pluginConfig.TmdbEnabled),qe=()=>!!d.pluginConfig.ShowUserReviews,_t=()=>!!d.pluginConfig.ShowAnilistReviews;function er(r){let t="\u{1FABC} Jellyfin Enhanced: Reviews:",i=new WeakMap,s=new WeakMap,l=new WeakMap,u=rt(),f=new Map,b=new Map,g=()=>{u.clear(),f.clear(),b.clear(),document.querySelectorAll(".tmdb-reviews-section, .je-avg-user-rating-chip").forEach(e=>e.remove()),i=new WeakMap,s=new WeakMap};r(g),r(d.session?.onUserChange("details-reviews",g));let a=e=>d.escapeHtml(e),m=e=>gt(e,a);async function S(e,n){try{if(n!=="Series"&&n!=="Movie"&&n!=="Season"&&n!=="Episode"||!d.pluginConfig.SpoilerBlurEnabled||d.pluginConfig.SpoilerStripReviews===!1)return!1;He.peer("spoilerBlur")||await d.loader?.ensure?.(["spoiler-guard"]);let o=He.peer("spoilerBlur");if(!o)return console.warn(`${t} Spoiler Guard did not load; suppressing reviews fail-closed.`),!0;if(typeof o.whenLoaded=="function"&&await o.whenLoaded(),typeof o.isLoadOk=="function"&&!o.isLoadOk())return console.warn(`${t} Spoiler Guard state load failed; suppressing reviews fail-closed.`),!0;if(typeof o.getUserPrefs=="function"&&(o.getUserPrefs()||{}).HideReviews===!1)return!1;if(n==="Movie"){let p=o.isMovieInScope;if(typeof p!="function")throw new TypeError("Spoiler Guard movie scope unavailable");return await p.call(o,e?.Id||"")}let c=n==="Series"?e?.Id||"":e?.SeriesId||"";return!!(o.isEnabledFor&&o.isEnabledFor(c))}catch(o){return console.warn(`${t} Spoiler Guard check failed; suppressing reviews:`,o),!0}}function j(e){try{let n=e||ie()||document;n.querySelector(".tmdb-reviews-section")?.remove(),n.querySelector(".je-avg-user-rating-chip")?.remove()}catch(n){console.warn(`${t} removeReviewsSection failed:`,n)}}function $(e,n){let o=n==="Series"?"tv":"movie",c=ve(e),p=`/${o}/${c}/reviews?language=en-US&page=1`,v=`${Q().getUrl(`/JellyfinEnhanced/tmdb/${o}/${c}/reviews`)}?language=en-US&page=1`;return d.core.api.fetch(v,{cacheKey:`tmdb:${p}`}).then(wt).catch(C=>(console.error(`${t} Failed to fetch reviews.`,C),null))}let _=e=>parseInt(e?.ProviderIds?.AniList||e?.ProviderIds?.Anilist||"",10)||0;function x(e){let n=`anilistId=${e}`;return d.core.api.fetch(`${Q().getUrl("/JellyfinEnhanced/anilist/reviews")}?${n}`,{cacheKey:`anilist:${n}`}).then(vt).catch(o=>(console.error(`${t} Failed to fetch AniList reviews.`,o),null))}function H(e,n,o){if(o!=="Movie"&&o!=="Series")return[];let c=_t()?_(e):0;return[...Mt()?[$(n.split(":")[0]??"",o)]:[],...c?[x(c)]:[]]}let q=e=>e.split(":").map(ve).join(":");function xe(e,n){return d.core.api.plugin(`/reviews/${n}/${q(e)}`,u.list().some(o=>o.title===le({apiMediaType:n,tmdbKey:e}))?{skipCache:!0}:void 0).then(ht).catch(o=>(console.error(`${t} Failed to fetch user reviews.`,o),null))}async function ae(e,n,o,c){try{return await d.core.api.plugin(`/reviews/${n}/${q(e)}`,{method:"POST",body:{content:o,rating:c||null},skipRetry:!0})}catch(p){let v=se(p);throw new Error(v.responseMessage||v.message)}}async function te(e,n){await d.core.api.plugin(`/reviews/${n}/${q(e)}`,{method:"DELETE",skipRetry:!0})}async function Dt(e,n,o){let c=(e||"").replace(/-/g,"");try{await d.core.api.plugin(`/reviews/admin/${ve(c)}/${o}/${q(n)}`,{method:"DELETE",skipRetry:!0})}catch(p){throw se(p).status===404?new Error("No matching review to delete (it may have already been removed)."):p}}let ke=new Set;function O(e,n,o){let c;try{c=d.t(e,o)}catch(p){console.warn(`${t} JE.t('${e}') threw, using fallback:`,p),c=null}return!c||c===e?(ke.has(e)||(ke.add(e),console.warn(`${t} Missing translation key '${e}', using inline fallback.`)),xt(n,o)):c}let je=e=>`<span class="tmdb-review-toggle">${d.t(e)}</span>`;function Ee(e,n){let o=e.length>Fe;return m(o&&!n?e.substring(0,Fe):e)+(o?je(n?"reviews_read_less":"reviews_read_more"):"")}function At(e){let n=document.createElement("div");n.className="tmdb-review-card";let o=e.source==="anilist";o&&n.classList.add("je-anilist-review-card"),n.dataset.fullContent=e.content||"";let c=e.content||d.t("reviews_no_text"),p=he(e.created_at),v=e.rating?`<span class="tmdb-review-rating">${d.icon(d.IconName.STAR)} ${e.rating}</span>`:"";n.innerHTML=`
                <div class="tmdb-review-header">
                    <div class="tmdb-review-author-info">
                        <strong class="tmdb-review-author">${a(e.author||d.t("reviews_anonymous"))}</strong>
                        <span class="tmdb-review-date">${a(p)}</span>
                    </div>
                    ${v}
                </div>
                <div class="tmdb-review-content-wrapper">
                    <p class="tmdb-review-text"></p>
                </div>
            `;let C=e.url||"",T=o?/^https:\/\/anilist\.co\//.test(C)?C:"":/^https:\/\/www\.themoviedb\.org\//.test(C)?C:"",I=T?d.helpers.createExternalLink(T,{className:"je-review-source",resetStyle:!0}):Object.assign(document.createElement("span"),{className:"je-review-source"}),y=document.createElement("img");y.src=d.cdn.url("mdblist-logos",o?"anilist.png":"tmdb.png"),y.alt="",y.className="je-review-source-logo",y.loading="lazy",I.append(y,o?"AniList":"TMDB");let h=n.querySelector(".tmdb-review-date");p&&h?.append(Object.assign(document.createElement("span"),{textContent:"\xB7"})),h?.append(I);let U=n.querySelector(".tmdb-review-text");return U&&(U.innerHTML=Ee(c,!1)),Nt(n,e.content||""),n}function Pt(){let e="";try{e=localStorage.getItem(`${Ie()}-language`)||""}catch{}return yt(e||document.documentElement.lang||"")}let Oe=()=>kt(()=>d.core.api.plugin("/translate/languages",{skipRetry:!0}).then(e=>ee(F(e,"languages")).filter(n=>typeof n=="string"))),Be=Oe();function Ut(e){let n=se(e);if(n.status===429||n.responseCode==="translation_rate_limited"){let o=n.retryAfterSeconds;return o!==void 0&&o>0?d.t("reviews_translate_rate_limited_wait",{seconds:o}):d.t("reviews_translate_rate_limited")}return n.responseCode==="translation_refused"?d.t("reviews_translate_refused"):d.t("reviews_translate_failed")}function Nt(e,n){if(!d.pluginConfig.ReviewTranslationEnabled||!n.trim())return;let o=Pt();o&&Promise.all([Et(o.browser),d.pluginConfig.ReviewTranslationServer?Be().then(c=>c.includes(o.server),c=>(console.warn(`${t} Translation languages unavailable; asking again on the next render.`,c),!1)):!1]).then(([c,p])=>{if(!c&&!p)return;let v=e.querySelector(".tmdb-review-text"),C=v?.parentElement;if(!v||!C)return;let T=document.createElement("span");T.className="je-review-translate";let I=Object.assign(document.createElement("span"),{className:"je-msym-rounded",textContent:"translate"});I.setAttribute("aria-hidden","true");let y=Object.assign(document.createElement("span"),{className:"je-review-translate-label"});T.append(I,y);let h=R=>{y.textContent=d.t(R)};h("reviews_translate"),C.appendChild(T);let U=async R=>{if(c)try{return await St(R,o.browser)}catch(K){if(!p)throw K}let D=await d.core.api.plugin("/translate",{method:"POST",body:{text:R,target:o.server},skipRetry:!0}),A=M(F(D,"text"));if(A===void 0)throw new Error("Invalid translation response");return A},G=async()=>{let R=mt(n),[D,A]=await Promise.all([U(ut(n)),R.length?U(R.map(K=>K.label.replace(/\s+/g," ")).join(`
`)):""]);return R.length?pt(D,R,A.split(`
`)):D},z=R=>{v.innerHTML=Ee(R,v.classList.contains("expanded"))},k=!1;T.addEventListener("click",async()=>{if(!k){if(e.dataset.showTranslated==="1"){e.dataset.showTranslated="0",z(n),h("reviews_translate");return}if(e.dataset.translatedContent===void 0){k=!0,h("reviews_translating");let R=_e(d.session);try{e.dataset.translatedContent=await G()}catch(D){h("reviews_translate"),R()&&d.toast(Ut(D),void 0,{failed:!0});return}finally{k=!1}}e.dataset.showTranslated="1",z(e.dataset.translatedContent??""),h("reviews_show_original")}})})}function Ht(e,n,o,c){let p=document.createElement("div");p.className="tmdb-review-card je-user-review-card";let v=e.content||"",C=he(e.updatedAt)||he(e.createdAt),T=e.rating?`<span class="tmdb-review-rating je-user-review-rating">${ft(e.rating)}</span>`:"",I=Q().getUrl("/UserImage",{userId:e.userId}),y=oe(e.userId,n.id),h=!y&&n.isAdmin,U=O("reviews_edit","Edit"),G=O("reviews_delete","Delete"),z=O("reviews_admin_delete","Delete as admin"),k="";y?k=`
                <div class="je-user-review-actions">
                    <button class="je-review-btn je-review-edit-btn" title="${a(U)}"><span class="material-icons" aria-hidden="true">edit</span></button>
                    <button class="je-review-btn je-review-delete-btn" title="${a(G)}"><span class="material-icons" aria-hidden="true">delete</span></button>
                </div>`:h&&(k=`
                <div class="je-user-review-actions">
                    <button class="je-review-btn je-review-delete-btn je-review-admin-delete-btn" title="${a(z)}"><span class="material-icons" aria-hidden="true">delete</span></button>
                </div>`),p.innerHTML=`
                <div class="tmdb-review-header je-user-review-header">
                    <div class="je-user-review-avatar-wrapper">
                        <img class="je-user-avatar" src="${a(I)}" alt="">
                    </div>
                    <div class="tmdb-review-author-info">
                        <strong class="tmdb-review-author">${a(e.userName||d.t("reviews_user"))}</strong>
                        <span class="tmdb-review-date">${a(C)}</span>
                    </div>
                    ${T}
                    ${k}
                </div>
                ${v.length>0?`
                <div class="tmdb-review-content-wrapper">
                    <p class="tmdb-review-text"></p>
                </div>`:""}
            `;let R=p.querySelector(".je-user-avatar");R&&(R.onerror=()=>{R.style.display="none"});let D=p.querySelector(".tmdb-review-text");return D&&(D.innerHTML=Ee(v,!1)),p.dataset.fullContent=v,y?(p.querySelector(".je-review-edit-btn")?.addEventListener("click",()=>o(e)),p.querySelector(".je-review-delete-btn")?.addEventListener("click",()=>c(e))):h&&p.querySelector(".je-review-admin-delete-btn")?.addEventListener("click",()=>c(e)),p}function ze(e,n){let o=bt(n);if(e.querySelector(".je-avg-user-rating-chip")?.remove(),!o)return;let c=document.createElement("div");c.className="mediaInfoCriticRating mediaInfoItem je-avg-user-rating-chip",c.title=O("reviews_avg_rating_tooltip","Average rating from {count} user(s)",{count:o.count}),c.innerHTML=`<span class="je-msym-rounded starIcon" aria-hidden="true" style="color:#e91e8c;">person_heart</span>${a(o.display)}`;let p=e.querySelector(".mediaInfoCriticRating")||e.querySelector(".starRatingContainer");p?.parentNode?p.parentNode.insertBefore(c,p.nextSibling):e.querySelector(".mediaInfoItems")?.appendChild(c)}let Ke=e=>`${d.t("reviews_title",{count:e})} <i class="material-icons expand-icon" aria-hidden="true">expand_more</i>`;function Ft(e){j(e),Ne(e,Object.assign(document.createElement("details"),{className:"detailSection tmdb-reviews-section",innerHTML:`<summary class="sectionTitle focusable">${Ke("\u2026")}</summary>`}),t)}let le=({apiMediaType:e,tmdbKey:n})=>`${e}:${n}`,Se=e=>[...document.querySelectorAll(".tmdb-reviews-section")].map(n=>l.get(n)).filter(n=>n?.title===e);function We(e,n,o,c,p){let v=le(e),C=`review:${v}:${n}`,T={};b.set(C,T);let I=()=>{for(let h of Se(v))h?.draw()},y=null;et(d).press({key:C,show(){return y=u.add({title:v,userId:n,review:o}),I(),()=>{y?.drop(),I()}},send:c,done(){y?.agreed();for(let h of Se(v))h&&(h.users=Pe(h.users,n,o));Ve(e)},failed:h=>p(h,b.get(C)===T)})}function Ve({tmdbKey:e}){let n=He.peer("invalidateUserReviewTagCache");typeof n=="function"&&n(e)}function qt(e,n,o,c,p,v){let C=o===null,{tmdbKey:T,apiMediaType:I}=p,y=le(p),h=()=>u.list().reduce((w,L)=>L.title===y?Pe(w,L.userId,L.review):w,de.users),U=()=>h().find(w=>oe(w.userId,v.id)),G=_e(d.session),z,k=document.createElement("details");k.className="detailSection tmdb-reviews-section";let R=Le(d.session,Me()||"",c),D=()=>k.isConnected&&R.current();d.currentSettings?.reviewsExpandedByDefault&&k.setAttribute("open","");let A=document.createElement("summary");A.className="sectionTitle focusable",k.appendChild(A);let K=document.createElement("div");K.className="je-review-action-bar",C&&K.appendChild(Object.assign(document.createElement("div"),{className:"je-review-unavailable",textContent:O("reviews_user_unavailable","User reviews couldn't be loaded. Leave this page and open it again to try once more.")}));let X=document.createElement("button");X.className="je-review-btn je-review-write-btn",X.textContent=d.t("reviews_add"),k.appendChild(K);let Y=document.createElement("div");Y.className="je-review-form-placeholder",k.appendChild(Y);let ce=document.createElement("div");ce.className="tmdb-review-swipe-container";let Te=(w=!1)=>{if(!D())return;let L=U(),N=It(d,{start:f.get(y)??L??null,adding:!L,unsaved:w},P=>{D()&&Wt(P)},()=>{let P=ye(k);f.delete(y),Y.replaceChildren(),P()});Y.replaceChildren(N),k.setAttribute("open",""),(!w||k.contains(document.activeElement?.closest(".je-review-edit-btn, .je-review-write-btn")??null))&&N.querySelector(w?".je-review-submit-btn":".je-review-textarea")?.focus({preventScroll:w})},Wt=w=>{let L=U(),N=new Date().toISOString(),P=ye(k);f.delete(y),Y.replaceChildren(),We(p,v.id,{userId:v.id,userName:L?.userName??v.name,...w,createdAt:L?.createdAt??N,updatedAt:N},()=>ae(T,I,w.content,w.rating),(V,B)=>{if(console.warn(`${t} Review not saved:`,V),!B)return null;f.set(y,w);for(let re of Se(y))re?.writeAgain();return d.t("reviews_form_error_save")}),P()},Vt=async w=>{if(!D())return;let L=oe(w.userId,v.id),N=w.userName||d.t("reviews_user"),P=L?O("reviews_delete_title","Delete review"):O("reviews_admin_delete_title","Delete review (admin)"),V=L?O("reviews_delete_confirm","Delete your review for this item?"):O("reviews_admin_delete_confirm","Delete this review by {user}? This cannot be undone.",{user:N});!await Rt(t,V,P)||!D()||(We(p,w.userId,null,()=>L?te(T,I):Dt(w.userId,T,I),B=>{console.error(`${t} Delete failed`,B);let re=O("reviews_delete_error_title","Delete failed"),Jt=O("reviews_delete_error_body","Could not delete the review: {err}",{err:se(B).message||"Unknown error"});return Tt(t,Jt,re,()=>{document.activeElement===document.body&&be(c.querySelector(".tmdb-reviews-section"))}),D()&&Ge(c),null}),D()&&L&&X.focus({preventScroll:!0}))},de={title:y,users:o??[],draw(){let w=h(),L=ye(k),N=qe()&&!C&&!U(),P=e.count();N?X.parentNode||K.append(X):X.remove();let V=Ke(P===null?"\u2026":w.length+Number(P));A.dataset.count!==V&&(A.innerHTML=A.dataset.count=V),z=tt(ce,[...w.map(B=>({key:`user ${JSON.stringify(B)}`,make:()=>Ht(B,v,()=>Te(),Vt)})),...e.shown().map((B,re)=>({key:`outside ${re}`,make:()=>At(B)}))],z),L(),k.isConnected&&ze(c,w)},writeAgain(){Y.firstChild||Te(!0)}};l.set(k,de),de.draw();for(let w of n)w.then(()=>{G()&&k.isConnected&&de.draw()});k.appendChild(ce),X.addEventListener("click",()=>{Y.querySelector(".je-review-form")?Y.replaceChildren():Te()}),ce.addEventListener("click",w=>{let L=w.target;if(!(L instanceof Element)||!L.classList.contains("tmdb-review-toggle"))return;let N=L.parentElement,P=N?.closest(".tmdb-review-card");if(!N||!P)return;let V=(P.dataset.showTranslated==="1"?P.dataset.translatedContent:P.dataset.fullContent)||"",B=N.classList.toggle("expanded");N.innerHTML=B?m(V)+je("reviews_read_less"):m(V.substring(0,Fe))+je("reviews_read_more")}),k.addEventListener("toggle",()=>{if(D())try{let w=d.currentSettings=d.currentSettings||d.loadSettings?.()||{};w.reviewsExpandedByDefault!==k.open&&(w.reviewsExpandedByDefault=k.open,typeof d.saveUserSettings=="function"&&d.saveUserSettings("settings.json",w))}catch(w){console.error(`${t} Failed to persist reviews expanded state`,w)}}),Ne(c,k,t),ze(c,h())}async function Ot(e,n,o){if(!e)return null;if(n==="Movie"||n==="Series"){let p=e.ProviderIds.Tmdb;return p?{tmdbKey:p,apiMediaType:n==="Movie"?"movie":"tv"}:null}if(n!=="Season"&&n!=="Episode")return null;let c=e.SeriesProviderIds.Tmdb;if(!c&&e.SeriesId)try{c=(await o(e.SeriesId))?.ProviderIds.Tmdb}catch{}return!c||e.IndexNumber==null?null:n==="Season"?{tmdbKey:`${c}:s${e.IndexNumber}`,apiMediaType:"tv"}:e.ParentIndexNumber==null?null:{tmdbKey:`${c}:s${e.ParentIndexNumber}:e${e.IndexNumber}`,apiMediaType:"tv"}}async function Bt(){let e=Q(),n=null;try{n=e.getCurrentUser?await e.getCurrentUser():null}catch{n=null}return{id:M(F(n,"Id"))||e.getCurrentUserId()||"",name:M(F(n,"Name")),isAdmin:nt(F(F(n,"Policy"),"IsAdministrator"))===!0}}async function Je(e,n,o=!1){let c=Me(),p=Ie();if(!c||!p)return;let v=Le(d.session,c,e),C={};s.set(e,C);let T=()=>v.current()&&s.get(e)===C,I=await ge(d.helpers,c,!0,p);if(!T())return;let y=I?.Type;if(!I||!y){j(e),i.delete(e);return}if(await S(I,y)){T()&&(j(e),i.delete(e));return}if(!T()||!o&&i.get(e)?.current()&&e.querySelector(".tmdb-reviews-section"))return;let h=await Ot(I,y,A=>n(p,A,c));if(!h||!y||!T())return;let U=H(I,h.tmdbKey,y),G=jt(U.length),z=U.map(A=>A.then(K=>{G.take(K)}));o||Ft(e);let k=u.asking(),[R,D]=await Promise.all([qe()?xe(h.tmdbKey,h.apiMediaType):Promise.resolve([]),Bt(),...o==="whole"?z:[]]);!T()||o&&e.querySelector(".je-review-form")||(R&&k(A=>A.title!==le(h)),qt(G,z,R,e,h,D),R?i.set(e,{current:v.current,item:I}):i.delete(e),Ve(h))}async function Ge(e,n="users"){try{await Je(ie()||e,async(o,c)=>it(await Q().getItem(o,c)),n)}catch(o){console.error(`${t} Failed to refresh reviews:`,o)}}async function Ye(e){if(e){i.get(e)?.current()||(j(e),i.delete(e));try{await Je(e,(n,o,c)=>ot(d.helpers,c,o,n))}catch(n){console.error(`${t} Error processing page:`,n)}}}function Xe(){let e=ie();for(let n of document.querySelectorAll(".tmdb-reviews-section, .je-avg-user-rating-chip"))e?.contains(n)||n.remove();return e}async function zt(){let e=Xe();if(!e)return;let n=i.get(e);n?.current()&&await S(n.item,n.item.Type)&&i.get(e)===n?(j(e),i.delete(e)):await Ye(ie())}let Re=new AbortController;r(()=>{Re.abort()}),window.addEventListener("je:spoiler-state-changed",()=>{s=new WeakMap,setTimeout(()=>{Re.signal.aborted||zt()},0)},{signal:Re.signal});function Kt(){let e="tmdb-reviews-enhanced-styles";if(document.getElementById(e))return;let n=document.createElement("style");n.id=e,n.textContent=Lt,document.head.appendChild(n),r(()=>{n.remove()})}return Kt(),r(at(d.helpers,e=>{Ye(e)})),({config:e,settings:n,answers:o,words:c})=>{if(n.has("reviewsExpandedByDefault"))for(let v of document.querySelectorAll(".tmdb-reviews-section"))v.open=!!d.currentSettings?.reviewsExpandedByDefault;if(!e.size&&!o&&!c)return;Be=Oe(),c&&ke.clear();let p=Xe();p&&Ge(p,"whole")}}d.initializeReviewsScript=Ze(d,{name:"reviews",config:["ShowReviews","ShowUserReviews","ShowAnilistReviews","ReviewTranslation*"],settings:["reviewsExpandedByDefault"],answers:!0,words:!0,enabled:()=>Mt()||qe()||_t(),busy:()=>!!document.querySelector(".je-review-form"),start:er});})();
})();
