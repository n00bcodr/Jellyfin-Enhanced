(() => {
"use strict";(()=>{function J(t){let e=window.JellyfinEnhanced?.core?.sharedModules?.[t];if(!e)throw new Error(`${t} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return e}function R(t,e){return t[e]}var ne=J("features/details-providers/host"),Q=R(ne,"api"),ge=R(ne,"bridge"),De=R(ne,"browserTranslator"),_e=R(ne,"currentUserId"),Ae=R(ne,"dashboard"),we=R(ne,"detailsContext");function at(t,e){let n=!1;return t.live?.switched(e)??(()=>{n||!e.enabled()||(n=!0,e.start(()=>{}))})}function ve(t){return String(t??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var lt=6e3;function mr(t,e,n=()=>{}){let i=new Map,a=0;function c(d){try{d()}catch(h){e(h)}}let p=({press:d})=>d.state!==void 0;function w({takeBack:d},{takeBack:h}){return()=>{c(d),c(h)}}function v(){i.clear(),a=0}async function m(d,h){for(;i.get(d)===h;){let[y]=h;if(!y){i.delete(d);return}let{press:T}=y,E=T.own?n(v):void 0;try{let b=await T.send();if(i.get(d)!==h)return;h.shift(),c(()=>{T.done?.(b)}),E?.()}catch(b){if(i.get(d)!==h)return;h.shift();let $=p(y)&&h.find(p);if($){$.takeBack=w($,y),E?.();continue}a=Date.now()+lt,c(y.takeBack),c(()=>{let N=T.failed(b);N!==""&&E?.(Object(b)),N&&t(N)}),E?.()}}}return{press(d){let h=i.get(d.key),y=h??[],T=y.filter(p).pop();if(T&&T.press.state===d.state)return;let E={press:d,takeBack(){}};y.push(E),i.set(d.key,y);try{E.takeBack=d.show()}catch(b){throw y.pop(),h||i.delete(d.key),b}if(p(E)&&T&&T!==y[0]&&T===y[y.length-2]){y.splice(-2,1),E.takeBack=w(E,T);let b=y.slice(0,-1).filter(p).pop();b&&b.press.state===d.state&&(y.pop(),b.takeBack=w(E,b))}h||m(d.key,y)},unconfirmed:d=>i.get(d)?.filter(p).pop()?.press.state,busy:()=>i.size>0||Date.now()<a,forget:v}}function ct(t){let e=t.core??(t.core={});if(e.answerFirst)return e.answerFirst;let{press:n,forget:i,...a}=mr(c=>{t.toast?.(ve(c),lt,{failed:!0})},c=>{console.error("\u{1FABC} Jellyfin Enhanced: after a press:",c)},c=>t.stillSaving?.(c));return t.session?.onUserChange?.("answer-first",i),e.answerFirst={...a,press(c){t.session?.checkNow?.("answer-first"),n(c)}}}function dt(t,e,n=new Map){let i=new Map;for(let p of e){let w=p.key;for(;i.has(w);)w+="+";let v=n.get(w);v&&p.touch?.(v),i.set(w,v??p.make())}let a=new Set(i.values());for(let p of[...t.childNodes])a.has(p)||p.remove();let c=t.firstChild;for(let p of a)p===c?c=c.nextSibling:t.insertBefore(p,c);return i}function ut(){let t=[];return{list:()=>t.map(e=>e.change),add(e){let n={change:e,agreed:!1};return t.push(n),{agreed(){n.agreed=!0},drop(){t=t.filter(i=>i!==n)}}},asking(){let e=new Set(t.filter(n=>n.agreed));return(n=()=>!1)=>{t=t.filter(i=>!e.has(i)||n(i.change))}},clear(){t=[]}}}var oe=J("features/details-providers/page"),Ue=R(oe,"detailsLease"),Oe=R(oe,"hashItemId"),he=R(oe,"lookupDetailsItem");var Fe=R(oe,"sessionLease"),se=R(oe,"visibleDetailPage");var Y=J("features/details-providers/wire"),mt=R(Y,"bool"),pt=R(Y,"decodeDetailsItem");var ae=R(Y,"errorShape"),z=R(Y,"field");var be=R(Y,"isRecord"),ie=R(Y,"list"),ye=R(Y,"num");var _=R(Y,"str");var ft=R(Y,"text");async function gt(t,e,n,i){let a=_(await we(ge("Details page")).own.features?.knownAhead?.(e,"seriesTmdb"));return a?{ProviderIds:{Tmdb:a}}:he(t,n,!0,i)}var pr=J("features/shared/details-drawn");var wt=R(pr,"onDetailsDrawn");var fr=J("features/details-providers/links");var le=R(fr,"pathSegment");function vt(){let t=window;if(!t.JellyfinEnhanced)throw new Error("Jellyfin Enhanced must initialize first");return t.JellyfinEnhanced}var gr=()=>vt().core?.mediaLanguage?.dateLocale?.(),ht=t=>t.toLocaleDateString(gr(),{day:"numeric",month:"short",year:"numeric"});function yt(t){return t?.Type==="Season"?(t.PlayedPercentage??0)>0||t.Played===!0:(t?.Type==="Movie"||t?.Type==="Episode")&&t.Played===!0}function He(t){let e=String(t).replace(/<(https?:\/\/[^\s<>]+)>/gi,"$1").replace(/<a\s[^>]*?href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,"[$2]($1)").replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi,"**$2**").replace(/<(em|i)>([\s\S]*?)<\/\1>/gi,"*$2*").replace(/<br\s*\/?>/gi,`
`).replace(/<\/p>\s*<p[^>]*>/gi,`

`),n;do n=e,e=e.replace(/<\/?[a-z][^>]*>/gi,"");while(e!==n);return e}function xt(t){return He(t).replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/g,"$1").replace(/https?:\/\/[^\s<>"]+/g,"").replace(/(\*\*|__|~~|\*|`)/g,"").replace(/(^|\W)_([^_\n]+)_(?=\W|$)/g,"$1$2").replace(/[ \t]+/g," ").replace(/ ?\n ?/g,`
`).trim()}function kt(t){let e=[];for(let n of He(t).matchAll(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g))n[1]!==void 0&&n[2]!==void 0&&e.push({label:n[1],url:n[2]});return e}function jt(t,e,n){if(n.length!==e.length)return t;let i=t,a=[];return e.forEach((c,p)=>{let w=i.toLowerCase(),v=[c.label,n[p]||""].map(d=>d.trim().replace(/[[\]]/g,"")).find(d=>d&&w.includes(d.toLowerCase()));if(!v)return;let m=w.indexOf(v.toLowerCase());a.push(`[${i.substr(m,v.length)}](${c.url})`),i=`${i.slice(0,m)}${a.length-1}${i.slice(m+v.length)}`}),i.replace(/\u0001(\d+)\u0002/g,(c,p)=>a[Number(p)]??"")}function St(t,e){if(!t)return"";let n=e(He(t)),i="\0JE";for(;n.includes(i);)i+="J";let a=[],c=E=>`${i}${a.push(E)-1}\0`,p=E=>E.replace(/\*\*(.+?)\*\*/g,"<strong>$1</strong>").replace(/__(.+?)__/g,"<strong>$1</strong>").replace(/\*(.+?)\*/g,"<em>$1</em>").replace(/_(.+?)_/g,"<em>$1</em>").replace(/~~(.+?)~~/g,"<del>$1</del>"),w=(E,b)=>`<a is="emby-linkbutton" href="${b}" target="_blank" rel="noopener noreferrer">${E}</a>`;n=n.replace(/`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/(?:(?!&(?:quot|lt|gt);)[^\s<])+)/gi,(E,b,$,N,de)=>{if(b!==void 0)return c(`<code>${b}</code>`);if($!==void 0&&N!==void 0)return c(w(p($),N));let ee=de??"",q=ee.replace(/(?:&#0*39;|&amp;|[.,;!?)])+$/,"");return c(w(q,q))+ee.slice(q.length)}),n=p(n);let v=n.split(/\r?\n/),m=[],d=!1,h=[],y=!1,T=[];for(let E of v){let b=E.trim();if(b.startsWith("&gt; ")){d||(d=!0,h=[]),h.push(b.substring(5));continue}else d&&(m.push("<blockquote>"+h.join("<br>")+"</blockquote>"),d=!1,h=[]);if(/^[-*]\s+/.test(b)){y||(y=!0,T=[]),T.push("<li>"+b.substring(2)+"</li>");continue}else y&&(m.push("<ul>"+T.join("")+"</ul>"),y=!1,T=[]);let $=/^(#{1,6})\s/.exec(b);if($?.[1]){let N=/^#+/.exec(b)?.[0].length??$[1].length;m.push(`<h${N}>${b.substring(N+1)}</h${N}>`);continue}if(/^([-*]){3,}$/.test(b)){m.push("<hr>");continue}m.push(b?E:"<br>")}return d&&m.push("<blockquote>"+h.join("<br>")+"</blockquote>"),y&&m.push("<ul>"+T.join("")+"</ul>"),a.reduce((E,b,$)=>E.split(`${i}${$}\0`).join(b),m.join(""))}var bt='<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>';function Ne(t){let e=Math.round(Math.max(0,Math.min(1,t))*100);return`<span class="je-star-icon" aria-hidden="true">
                <svg class="je-star-icon-base" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${bt}</svg>
                <svg class="je-star-icon-fill" style="clip-path: inset(0 ${100-e}% 0 0);" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${bt}</svg>
            </span>`}function Et(t){if(!t)return"";let e=Array.from({length:5},(n,i)=>Ne(Math.max(0,Math.min(1,t-i)))).join("");return`<span class="je-user-star-rating" role="img" aria-label="${ve(t)}/5">${e}</span>`}function xe(t){return t?ht(new Date(t)):""}function Rt(t){return ie(z(t,"results")).filter(be).map(e=>({author:_(e.author),created_at:_(e.created_at),content:_(e.content),rating:ye(z(e.author_details,"rating"))??null,url:_(e.url)}))}function Tt(t){return ie(z(t,"Reviews")).filter(be).map(e=>{let n=_(e.Content),i=_(e.Summary),a=ye(e.Score);return{source:"anilist",author:ft(e.Author),created_at:_(e.CreatedAt),content:i?`**${i}**

${n}`:n,rating:a?Number((a/10).toFixed(1)):null,url:_(e.Url)}})}function Ct(t){return ie(z(t,"reviews")).filter(be).map(e=>({userId:_(e.userId)??"",userName:_(e.userName),content:_(e.content),rating:ye(e.rating)??null,createdAt:_(e.createdAt),updatedAt:_(e.updatedAt)}))}var ke=(t,e)=>t.replace(/-/g,"").toLowerCase()===e.replace(/-/g,"").toLowerCase(),ce=(t,e)=>t.find(n=>n.userId===e)??t.find(n=>ke(n.userId,e))??null;function qe(t,e,n){let i=ce(t,e);return n?i?t.map(a=>a===i?n:a):[...t,n]:t.filter(a=>a!==i)}function Lt(t){let e=t.filter(i=>!!i.rating);if(e.length===0)return null;let n=e.reduce((i,a)=>i+a.rating,0)/e.length*2;return{display:Number.isInteger(n)?`${n}`:`${n.toFixed(1)}`,count:e.length}}function It(t){let[e,n]=t.split("-"),i=(e||"").toLowerCase();if(!i||i==="en")return null;let a=i==="zh"&&/^(tw|hk|mo)$/i.test(n||"");return{server:a?"zt":i,browser:a?"zh-Hant":i}}function $t(t,e){let n=t;if(e)for(let[i,a]of Object.entries(e))n=n.replace(new RegExp(`\\{${i}\\}`,"g"),()=>String(a));return n}function Mt(t){let e=null;return()=>{if(e)return e;let n=e=t();return n.catch(()=>{e===n&&(e=null)}),n}}function Pt(t,e=10){let n=Math.ceil(e/t),i=[],a=[],c=0;return{take(p){i.push(...(p??[]).slice(0,n)),a.push(...(p??[]).slice(n)),++c===t&&i.push(...a.splice(0))},shown:()=>i.slice(0,e),count:()=>c>=t?i.length:null}}async function Dt(t){try{let e=De();return!window.isSecureContext||!e?!1:await e.availability({sourceLanguage:"en",targetLanguage:t})!=="unavailable"}catch{return!1}}var Be=new Map;async function _t(t,e){let n=De();if(!n)throw new Error("Browser translator unavailable");let i=Be.get(e)??{users:0,made:n.create({sourceLanguage:"en",targetLanguage:e})};Be.set(e,i),i.users++;try{let a=await i.made,c=[];for(let p of t.split(`
`))c.push(p.trim()?await a.translate(p):p);return c.join(`
`)}finally{--i.users===0&&(Be.delete(e),i.made.then(a=>{a.destroy?.()},()=>{}))}}function At(t,e,n){return new Promise(i=>{let a=Ae();if(a&&typeof a.confirm=="function")try{a.confirm(e,n,i);return}catch(c){console.warn(`${t} Dashboard.confirm threw, falling back:`,c)}i(window.confirm(n?`${n}

${e}`:e))})}function Ut(t,e,n,i){let a=Ae();if(a&&typeof a.alert=="function")try{a.alert({title:n||"",message:e||"",callback:i});return}catch(c){console.warn(`${t} Dashboard.alert threw, falling back:`,c)}window.alert(n?`${n}

${e}`:e),i()}var wr={ArrowRight:.5,ArrowUp:.5,ArrowLeft:-.5,ArrowDown:-.5};function Ot(t,e,n){let i=t.querySelectorAll(".je-star-btn"),a=t.querySelector(".je-star-label"),c=m=>parseInt(m.dataset.value??"0",10),p=m=>{i.forEach(d=>{let h=Math.round(Math.max(0,Math.min(1,m-(c(d)-1)))*100),y=d.querySelector(".je-star-icon-fill");y&&(y.style.clipPath=`inset(0 ${100-h}% 0 0)`)})},w=m=>{e=m,n(m),p(m),a&&(a.textContent=m>0?`${m}/5`:"")},v=(m,d)=>{let h=m.getBoundingClientRect();return d-h.left<h.width/2?c(m)-.5:c(m)};w(e),i.forEach(m=>{m.addEventListener("click",d=>w(d.detail===0?c(m):v(m,d.clientX))),m.addEventListener("mousemove",d=>p(v(m,d.clientX))),m.addEventListener("mouseleave",()=>p(e))}),t.querySelector(".je-star-clear-btn")?.addEventListener("click",()=>w(0)),t.querySelector(".je-review-star-picker")?.addEventListener("keydown",m=>{if(!(m instanceof KeyboardEvent)||m.ctrlKey||m.altKey||m.metaKey||document.documentElement.classList.contains("layout-tv"))return;let d=wr[m.key];d&&(m.preventDefault(),w(Math.max(0,Math.min(5,e+d))))})}function Ft({t,escapeHtml:e},{start:n,adding:i,unsaved:a,above:c},p,w){let v=document.createElement("div");v.className="je-review-form";let m=n?.rating||0;v.innerHTML=`
            ${i?`<h4 class="je-review-form-title">${t("reviews_add")}</h4>`:""}
            <div class="je-review-star-picker" role="radiogroup">
                ${[1,2,3,4,5].map($=>`<button class="je-star-btn" data-value="${$}" type="button" aria-label="${e(t("reviews_stars",{count:$}))}">${Ne(0)}</button>`).join("")}
                <button class="je-star-clear-btn" type="button" aria-label="${e(t("reviews_stars",{count:0}))}"><span class="material-icons" aria-hidden="true">close</span></button>
                <span class="je-star-label" aria-live="polite"></span>
            </div>
            <textarea class="je-review-textarea" maxlength="2000" aria-label="${e(t("reviews_add"))}">${e(n?.content||"")}</textarea>
            <div class="je-review-char-counter"><span class="je-review-char-count">${n?.content?.length||0}</span>/2000</div>
            <div class="je-review-form-btns">
                <button class="je-review-btn je-review-submit-btn" type="button" title="${e(t("elsewhere_settings_save"))}"><span class="material-icons" aria-hidden="true">save</span></button>
                <button class="je-review-btn je-review-cancel-btn" type="button" title="${e(t("elsewhere_settings_cancel"))}"><span class="material-icons" aria-hidden="true">close</span></button>
            </div>
            <div class="je-review-form-error" aria-live="polite"></div>
        `;let d=$=>{let N=v.querySelector($);if(!N)throw new Error(`Review form is missing ${$}`);return N},h=d(".je-review-textarea"),y=d(".je-review-char-count"),T=d(".je-review-submit-btn"),E=d(".je-review-cancel-btn"),b=d(".je-review-form-error");return Ot(v,m,$=>{m=$}),h.addEventListener("input",()=>{y.textContent=String(h.value.length)}),a&&(b.textContent=t("reviews_form_error_save")),T.addEventListener("click",()=>{let $=h.value.trim();if(!$&&!m){b.textContent=t("reviews_form_error_empty");return}p({content:$,rating:m||null})}),E.addEventListener("click",w),c&&v.prepend(c),v}var vr=t=>t.key==="Enter"||t.key===" "||t.code==="Space"||t.keyCode===13||t.keyCode===195;function je(){window.addEventListener("keydown",Ht,!0),window.addEventListener("keyup",ze,!0)}function ze(){window.removeEventListener("keydown",Ht,!0),window.removeEventListener("keyup",ze,!0)}function Ht(t){if(!t.repeat){ze();return}vr(t)&&(t.preventDefault(),t.stopImmediatePropagation())}function We(t,e,n){let i=t.querySelector(".tmdb-reviews-section");i?.open&&e.setAttribute("open","");let a=i?.contains(document.activeElement)?document.activeElement:null,c=i&&a?Nt(i,a).indexOf(a):-1,p=i||t.querySelector(".je-ddd-section")||t.querySelector(".streaming-lookup-container")||t.querySelector(".itemExternalLinks")||t.querySelector(".tagline");p?p.after(e):console.error(`${n} Could not find a suitable anchor to insert reviews.`),i?.remove();let w=a&&Nt(e,a)[c];w instanceof HTMLElement?w.focus({preventScroll:!0}):a&&Se(e)}var Nt=(t,e)=>[...t.querySelectorAll(e.tagName)].filter(n=>n.className===e.className&&n.getAttribute("href")===e.getAttribute("href"));function Se(t){for(let e of[".je-review-newer",".je-review-submit-btn",".je-review-edit-btn",".je-review-write-btn","summary"]){let n=t?.querySelector(e);if(n){n.focus({preventScroll:!0});return}}}function Ee(t){let e=document.activeElement;return e&&t.contains(e)?()=>{e.isConnected||Se(t)}:()=>{}}function Ke(t,e){let n=t.contains(document.activeElement);t.innerHTML=e,n&&(je(),(t.querySelector(".tmdb-review-toggle")??t.parentElement?.querySelector(".je-review-translate"))?.focus({preventScroll:t.classList.contains("expanded")}))}var hr={38:-1,40:1,138:-1,139:1,203:-1,204:1,211:-1,212:1};function qt(t){let e=t.target instanceof Element?t.target.closest(".layout-tv .tmdb-review-text.expanded")?.firstElementChild:null,n=hr[t.keyCode]??(t.key==="ArrowDown"?1:t.key==="ArrowUp"?-1:0);if(!e||!n)return;let i=e.scrollTop;e.scrollTop+=n*e.clientHeight*.75,e.scrollTop!==i&&t.preventDefault()}var br=4;async function Bt(t){for(let e=0;;e++)try{return await t(e)}catch(n){if(Object(n).status!==409||e===br)throw n}}var Re=({tmdbKey:t,apiMediaType:e},n="")=>`/reviews/${n}${e}/${t.split(":").map(le).join(":")}`,G=class extends Error{constructor(n,i){super("The review changed in another tab or on another device");this.newer=n;this.draft=i}};function Te(t,e){let n={seen:t,stored:t,tried:[]};return e&&!e.leaves?()=>e.leaves??n:()=>n}var zt=(t,e,n)=>t instanceof G?{...e,stored:t.newer}:n?{...e,tried:[...e.tried,n]}:e;function yr(t,{seen:e,tried:n},i){if(!i&&!e)return t;if(!i)throw new G(null,t);let a=i.content??"",c=[e,...n].map(m=>m?.content??""),p=c.some(m=>m!==t.content),w=[e,...n].some(m=>(m?.rating||null)!==t.rating),v={content:p?t.content:a,rating:w?t.rating:i.rating||null};if(p&&a!==t.content&&!c.includes(a)||!v.content&&!v.rating)throw new G(i,{content:t.content,rating:v.rating});return v}function Wt(t,e,n,i,a){let{stored:c}=i;return Bt(async p=>{p&&(c=await a());let w=yr(n,i,c),v=await t.plugin(Re(e),{method:"POST",body:{...w,madeFrom:c?c.updatedAt:""},skipRetry:!0});return{...w,updatedAt:_(z(v,"updatedAt"))}})}async function Kt(t,e,{seen:n,stored:i},a,c){if(i&&(i.content!==n?.content||(i.rating||null)!==(n?.rating||null)))throw new G(i,null);let p=i?.updatedAt?{"X-JE-Made-From":i.updatedAt}:{};try{await t.plugin(Re(e,a===null?"":`admin/${le(a.replace(/-/g,""))}/`),{method:"DELETE",headers:p,skipRetry:!0})}catch(w){let{status:v}=ae(w);throw v===409?new G(await c(),null):a!==null&&v===404?new Error("No matching review to delete (it may have already been removed)."):w}return null}var Vt=`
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
                .tmdb-review-toggle, .je-review-translate { background: none; border: 0; padding: 0; font: inherit; }
                .tmdb-review-toggle { color: rgb(1, 180, 228); font-weight: bold; cursor: pointer; text-decoration: underline; margin-left: 0.3em; }
                /* A TV remote goes from button to button, past whatever is higher than the screen: there an opened text scrolls above its button (readOn). */
                .layout-tv .expanded > .je-review-body { display: block; max-height: 40vh; overflow-y: auto; }
                .layout-tv .expanded > .tmdb-review-toggle { margin: 0.5em 0.2em 0; }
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
                .je-review-form > .tmdb-review-card { flex: none; max-width: none; }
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
            `;async function Jt(){let t=Q(),e=null;try{e=t.getCurrentUser?await t.getCurrentUser():null}catch{e=null}return{id:_(z(e,"Id"))||t.getCurrentUserId()||"",name:_(z(e,"Name")),isAdmin:mt(z(z(e,"Policy"),"IsAdministrator"))===!0}}var u=ge("Reviews"),Ve=we(u),Gt=350,Yt=()=>!!(u.pluginConfig.ShowReviews&&u.pluginConfig.TmdbEnabled),Je=()=>!!u.pluginConfig.ShowUserReviews,Xt=()=>!!u.pluginConfig.ShowAnilistReviews;function xr(t){let e="\u{1FABC} Jellyfin Enhanced: Reviews:",n=new WeakMap,i=new WeakMap,a=new WeakMap,c=ut(),p=new Map,w=new Map,v=new WeakSet,m=()=>{c.clear(),p.clear(),w.clear(),document.querySelectorAll(".tmdb-reviews-section, .je-avg-user-rating-chip").forEach(r=>r.remove()),n=new WeakMap,i=new WeakMap};t(m),t(u.session?.onUserChange("details-reviews",m));let d=r=>u.escapeHtml(r),h=r=>St(r,d);async function y(r,o){try{if(o!=="Series"&&o!=="Movie"&&o!=="Season"&&o!=="Episode"||!u.pluginConfig.SpoilerBlurEnabled||u.pluginConfig.SpoilerStripReviews===!1||yt(r))return!1;Ve.peer("spoilerBlur")||await u.loader?.ensure?.(["spoiler-guard"]);let s=Ve.peer("spoilerBlur");if(!s)return console.warn(`${e} Spoiler Guard did not load; suppressing reviews fail-closed.`),!0;if(typeof s.whenLoaded=="function"&&await s.whenLoaded(),typeof s.isLoadOk=="function"&&!s.isLoadOk())return console.warn(`${e} Spoiler Guard state load failed; suppressing reviews fail-closed.`),!0;if(typeof s.getUserPrefs=="function"&&(s.getUserPrefs()||{}).HideReviews===!1)return!1;if(o==="Movie"){if(typeof s.isMovieInScope!="function")throw new TypeError("Spoiler Guard movie scope unavailable");return await s.isMovieInScope(r?.Id||"")&&!((r?.MediaSources?.length??0)>1&&await s.isMovieWatched?.(r?.Id||""))}let l=o==="Series"?r?.Id||"":r?.SeriesId||"";return!!(s.isEnabledFor&&s.isEnabledFor(l))}catch(s){return console.warn(`${e} Spoiler Guard check failed; suppressing reviews:`,s),!0}}function T(r){try{let o=r||se()||document;o.querySelector(".tmdb-reviews-section")?.remove(),o.querySelector(".je-avg-user-rating-chip")?.remove()}catch(o){console.warn(`${e} removeReviewsSection failed:`,o)}}function E(r,o){let s=o==="Series"?"tv":"movie",l=le(r),f=`/${s}/${l}/reviews?language=en-US&page=1`,k=`${Q().getUrl(`/JellyfinEnhanced/tmdb/${s}/${l}/reviews`)}?language=en-US&page=1`;return u.core.api.fetch(k,{cacheKey:`tmdb:${f}`}).then(Rt).catch(M=>(console.error(`${e} Failed to fetch reviews.`,M),null))}let b=r=>parseInt(r?.ProviderIds?.AniList||r?.ProviderIds?.Anilist||"",10)||0;function $(r){let o=`anilistId=${r}`;return u.core.api.fetch(`${Q().getUrl("/JellyfinEnhanced/anilist/reviews")}?${o}`,{cacheKey:`anilist:${o}`}).then(Tt).catch(s=>(console.error(`${e} Failed to fetch AniList reviews.`,s),null))}function N(r,o,s){if(s!=="Movie"&&s!=="Series")return[];let l=Xt()?b(r):0;return[...Yt()&&o?[E(o.split(":")[0]??"",s)]:[],...l?[$(l)]:[]]}function de(r){return u.core.api.plugin(Re(r),c.list().some(o=>o.title===me(r))?{skipCache:!0}:void 0).then(Ct).catch(o=>(console.error(`${e} Failed to fetch user reviews.`,o),null))}let ee=new Set;function q(r,o,s){let l;try{l=u.t(r,s)}catch(f){console.warn(`${e} JE.t('${r}') threw, using fallback:`,f),l=null}return!l||l===r?(ee.has(r)||(ee.add(r),console.warn(`${e} Missing translation key '${r}', using inline fallback.`)),$t(o,s)):l}let Zt=r=>`<button type="button" class="tmdb-review-toggle">${u.t(r)}</button>`;function ue(r,o){let s=r.length>Gt;return`<span class="je-review-body">${h(s&&!o?r.substring(0,Gt):r)}</span>`+(s?Zt(o?"reviews_read_less":"reviews_read_more"):"")}function Qt(r){let o=document.createElement("div");o.className="tmdb-review-card";let s=r.source==="anilist";s&&o.classList.add("je-anilist-review-card"),o.dataset.fullContent=r.content||"";let l=r.content||u.t("reviews_no_text"),f=xe(r.created_at),k=r.rating?`<span class="tmdb-review-rating">${u.icon(u.IconName.STAR)} ${r.rating}</span>`:"";o.innerHTML=`
                <div class="tmdb-review-header">
                    <div class="tmdb-review-author-info">
                        <strong class="tmdb-review-author">${d(r.author||u.t("reviews_anonymous"))}</strong>
                        <span class="tmdb-review-date">${d(f)}</span>
                    </div>
                    ${k}
                </div>
                <div class="tmdb-review-content-wrapper">
                    <p class="tmdb-review-text"></p>
                </div>
            `;let M=r.url||"",S=s?/^https:\/\/anilist\.co\//.test(M)?M:"":/^https:\/\/www\.themoviedb\.org\//.test(M)?M:"",L=S?u.helpers.createExternalLink(S,{className:"je-review-source",resetStyle:!0}):Object.assign(document.createElement("span"),{className:"je-review-source"}),C=document.createElement("img");C.src=u.cdn.url("mdblist-logos",s?"anilist.png":"tmdb.png"),C.alt="",C.className="je-review-source-logo",C.loading="lazy",L.append(C,s?"AniList":"TMDB");let j=o.querySelector(".tmdb-review-date");f&&j?.append(Object.assign(document.createElement("span"),{textContent:"\xB7"})),j?.append(L);let A=o.querySelector(".tmdb-review-text");return A&&(A.innerHTML=ue(l,!1)),rr(o,r.content||""),o}function er(){let r="";try{r=localStorage.getItem(`${_e()}-language`)||""}catch{}return It(r||document.documentElement.lang||"")}let Ge=()=>Mt(()=>u.core.api.plugin("/translate/languages",{skipRetry:!0}).then(r=>ie(z(r,"languages")).filter(o=>typeof o=="string"))),Ye=Ge();function tr(r){let o=ae(r);if(o.status===429||o.responseCode==="translation_rate_limited"){let s=o.retryAfterSeconds;return s!==void 0&&s>0?u.t("reviews_translate_rate_limited_wait",{seconds:s}):u.t("reviews_translate_rate_limited")}return o.responseCode==="translation_refused"?u.t("reviews_translate_refused"):u.t("reviews_translate_failed")}function rr(r,o){if(!u.pluginConfig.ReviewTranslationEnabled||!o.trim())return;let s=er();s&&Promise.all([Dt(s.browser),u.pluginConfig.ReviewTranslationServer?Ye().then(l=>l.includes(s.server),l=>(console.warn(`${e} Translation languages unavailable; asking again on the next render.`,l),!1)):!1]).then(([l,f])=>{if(!l&&!f)return;let k=r.querySelector(".tmdb-review-text"),M=k?.parentElement;if(!k||!M)return;let S=Object.assign(document.createElement("button"),{type:"button",className:"je-review-translate"}),L=Object.assign(document.createElement("span"),{className:"je-msym-rounded",textContent:"translate"});L.setAttribute("aria-hidden","true");let C=Object.assign(document.createElement("span"),{className:"je-review-translate-label"});S.append(L,C);let j=P=>{C.textContent=u.t(P)};j("reviews_translate"),M.appendChild(S);let A=async P=>{if(l)try{return await _t(P,s.browser)}catch(V){if(!f)throw V}let U=await u.core.api.plugin("/translate",{method:"POST",body:{text:P,target:s.server},skipRetry:!0}),F=_(z(U,"text"));if(F===void 0)throw new Error("Invalid translation response");return F},I=async()=>{let P=kt(o),[U,F]=await Promise.all([A(xt(o)),P.length?A(P.map(V=>V.label.replace(/\s+/g," ")).join(`
`)):""]);return P.length?jt(U,P,F.split(`
`)):U},W=P=>{Ke(k,ue(P,k.classList.contains("expanded")))},x=!1;S.addEventListener("click",async()=>{if(je(),!x){if(r.dataset.showTranslated==="1"){r.dataset.showTranslated="0",W(o),j("reviews_translate");return}if(r.dataset.translatedContent===void 0){x=!0,j("reviews_translating");let P=Fe(u.session);try{r.dataset.translatedContent=await I()}catch(U){j("reviews_translate"),P()&&u.toast(tr(U),void 0,{failed:!0});return}finally{x=!1}}r.dataset.showTranslated="1",W(r.dataset.translatedContent??""),j("reviews_show_original")}})})}function Xe(r,o,s,l){let f=document.createElement("div");f.className="tmdb-review-card je-user-review-card";let k=r.content||"",M=xe(r.updatedAt)||xe(r.createdAt),S=r.rating?`<span class="tmdb-review-rating je-user-review-rating">${Et(r.rating)}</span>`:"",L=Q().getUrl("/UserImage",{userId:r.userId}),C=ke(r.userId,o.id),j=!C&&o.isAdmin,A=q("reviews_edit","Edit"),I=q("reviews_delete","Delete"),W=q("reviews_admin_delete","Delete as admin"),x="";C?x=`
                <div class="je-user-review-actions">
                    <button class="je-review-btn je-review-edit-btn" title="${d(A)}"><span class="material-icons" aria-hidden="true">edit</span></button>
                    <button class="je-review-btn je-review-delete-btn" title="${d(I)}"><span class="material-icons" aria-hidden="true">delete</span></button>
                </div>`:j&&(x=`
                <div class="je-user-review-actions">
                    <button class="je-review-btn je-review-delete-btn je-review-admin-delete-btn" title="${d(W)}"><span class="material-icons" aria-hidden="true">delete</span></button>
                </div>`),f.innerHTML=`
                <div class="tmdb-review-header je-user-review-header">
                    <div class="je-user-review-avatar-wrapper">
                        <img class="je-user-avatar" src="${d(L)}" alt="">
                    </div>
                    <div class="tmdb-review-author-info">
                        <strong class="tmdb-review-author">${d(r.userName||u.t("reviews_user"))}</strong>
                        <span class="tmdb-review-date">${d(M)}</span>
                    </div>
                    ${S}
                    ${x}
                </div>
                ${k.length>0?`
                <div class="tmdb-review-content-wrapper">
                    <p class="tmdb-review-text"></p>
                </div>`:""}
            `;let P=f.querySelector(".je-user-avatar");P&&(P.onerror=()=>{P.style.display="none"});let U=f.querySelector(".tmdb-review-text");return U&&(U.innerHTML=ue(k,!1)),f.dataset.fullContent=k,C?(f.querySelector(".je-review-edit-btn")?.addEventListener("click",()=>s(r)),f.querySelector(".je-review-delete-btn")?.addEventListener("click",()=>l(r))):j&&f.querySelector(".je-review-admin-delete-btn")?.addEventListener("click",()=>l(r)),f}function nr(r){let o=Xe(r,{id:"",name:void 0,isAdmin:!1},()=>{},()=>{}),s=o.querySelector(".tmdb-review-text");s&&(s.innerHTML=`<span class="je-review-body">${h(r.content||"")}</span>`);let l=s??o;return l.tabIndex=0,l.classList.add("je-review-newer","focusable","expanded"),o}function Ze(r,o){let s=Lt(o);if(r.querySelector(".je-avg-user-rating-chip")?.remove(),!s)return;let l=document.createElement("div");l.className="mediaInfoCriticRating mediaInfoItem je-avg-user-rating-chip",l.title=q("reviews_avg_rating_tooltip","Average rating from {count} user(s)",{count:s.count}),l.innerHTML=`<span class="je-msym-rounded starIcon" aria-hidden="true" style="color:#e91e8c;">person_heart</span>${d(s.display)}`;let f=r.querySelector(".mediaInfoCriticRating")||r.querySelector(".starRatingContainer");f?.parentNode?f.parentNode.insertBefore(l,f.nextSibling):r.querySelector(".mediaInfoItems")?.appendChild(l)}let Qe=r=>`${u.t("reviews_title",{count:r})} <i class="material-icons expand-icon" aria-hidden="true">expand_more</i>`;function ir(r){T(r),We(r,Object.assign(document.createElement("details"),{className:"detailSection tmdb-reviews-section",innerHTML:`<summary class="sectionTitle focusable">${Qe("\u2026")}</summary>`}),e)}let me=({apiMediaType:r,tmdbKey:o})=>`${r}:${o}`,et=(r,o)=>`review:${r}:${o}`,Ce=r=>[...document.querySelectorAll(".tmdb-reviews-section")].map(o=>a.get(o)).filter(o=>o?.title===r);function tt(r,o,s,l,f,k){let M=me(r),S=et(M,o),L={},C={title:M,userId:o,review:s};w.set(S,L);let j=()=>{for(let I of Ce(M))I?.draw()},A=null;ct(u).press({key:S,show(){return A=c.add(C),j(),()=>{A?.drop(),j()}},send:()=>f(l()).catch(I=>{throw I instanceof G&&(C.review=I.newer,A?.agreed(),A=null),I}),done(I){L.leaves={seen:s,stored:C.review=I,tried:[]},A?.agreed();for(let W of Ce(M))W&&(W.users=qe(W.users,o,I));(I?.content!==s?.content||I?.rating!==s?.rating)&&j(),rt(r)},failed(I){return L.leaves=zt(I,l(),s),k(I,w.get(S)===L,L.leaves)}})}function rt({tmdbKey:r}){let o=Ve.peer("invalidateUserReviewTagCache");typeof o=="function"&&o(r)}function or(r,o,s,l,f,k){let M=s===null,S=me(f),L=()=>c.list().reduce((g,D)=>D.title===S?qe(g,D.userId,D.review):g,fe.users),C=()=>ce(L(),k.id),j=g=>Te(ce(L(),g),w.get(et(S,g))),A=Fe(u.session),I=Te(null),W,x=document.createElement("details");x.className="detailSection tmdb-reviews-section";let P=Ue(u.session,Oe()||"",l),U=()=>x.isConnected&&P.current();u.currentSettings?.reviewsExpandedByDefault&&x.setAttribute("open","");let F=document.createElement("summary");F.className="sectionTitle focusable",x.appendChild(F);let V=document.createElement("div");V.className="je-review-action-bar",M&&V.appendChild(Object.assign(document.createElement("div"),{className:"je-review-unavailable",textContent:q("reviews_user_unavailable","User reviews couldn't be loaded. Leave this page and open it again to try once more.")}));let X=document.createElement("button");X.className="je-review-btn je-review-write-btn",X.textContent=u.t("reviews_add"),x.appendChild(V);let Z=document.createElement("div");Z.className="je-review-form-placeholder",x.appendChild(Z);let pe=document.createElement("div");pe.className="tmdb-review-swipe-container";let $e=()=>{Z.replaceChildren(),v.delete(l)&&Le(l,"whole")},Me=(g=!1)=>{if(!U())return;let D=C(),H=p.get(S);I=H?.from??j(k.id);let B=Ft(u,{start:H?.draft??D,adding:!D,unsaved:g,above:H?.newer?nr(H.newer):null},O=>{U()&&cr(O)},()=>{let O=Ee(x);p.delete(S),$e(),O()});Z.replaceChildren(B),x.setAttribute("open","");let K=g?B.querySelector(".je-review-newer"):null;(!g||x.contains(document.activeElement?.closest(".je-review-edit-btn, .je-review-write-btn")??null))&&(K??B.querySelector(g?".je-review-submit-btn":".je-review-textarea"))?.focus({preventScroll:g&&!K})},st=g=>async()=>{let D=A()?await de(f):null;if(!D)throw new Error("The newer review could not be read");return ce(D,g)},cr=g=>{let D=C(),H=new Date().toISOString(),B=Ee(x),K={userId:k.id,userName:D?.userName??k.name,...g,createdAt:D?.createdAt??H,updatedAt:H};p.delete(S),$e(),tt(f,k.id,K,I,async O=>({...K,...await Wt(u.core.api,f,g,O,st(k.id))}),(O,te,re)=>{if(console.warn(`${e} Review not saved:`,O),!te)return null;p.set(S,O instanceof G?{draft:O.draft??g,from:Te(O.newer),newer:O.newer}:{draft:g,from:()=>re});for(let Pe of Ce(S))Pe?.writeAgain();return u.t("reviews_form_error_save")}),B()},dr=async g=>{if(!U())return;let D=ke(g.userId,k.id),H=j(g.userId),B=g.userName||u.t("reviews_user"),K=D?q("reviews_delete_title","Delete review"):q("reviews_admin_delete_title","Delete review (admin)"),O=D?q("reviews_delete_confirm","Delete your review for this item?"):q("reviews_admin_delete_confirm","Delete this review by {user}? This cannot be undone.",{user:B});if(!await At(e,O,K)||!U()||(tt(f,g.userId,null,H,re=>Kt(u.core.api,f,re,D?null:g.userId,st(g.userId)),re=>{console.error(`${e} Delete failed`,re);let Pe=q("reviews_delete_error_title","Delete failed"),ur=q("reviews_delete_error_body","Could not delete the review: {err}",{err:ae(re).message||"Unknown error"});return Ut(e,ur,Pe,()=>{document.activeElement===document.body&&Se(l.querySelector(".tmdb-reviews-section"))}),U()&&Le(l),null}),!D))return;let te=p.get(S);I=j(k.id),te&&Object.assign(te,{from:I,newer:null}),Z.querySelector(".tmdb-review-card")?.remove(),U()&&X.focus({preventScroll:!0})},fe={title:S,users:s??[],draw(){let g=L(),D=Ee(x),H=Je()&&!!f.tmdbKey&&!M&&!C(),B=r.count();H?X.parentNode||V.append(X):X.remove();let K=Qe(B===null?"\u2026":g.length+Number(B));F.dataset.count!==K&&(F.innerHTML=F.dataset.count=K),W=dt(pe,[...g.map(O=>({key:`user ${JSON.stringify(O)}`,make:()=>Xe(O,k,()=>Me(),dr)})),...r.shown().map((O,te)=>({key:`outside ${te}`,make:()=>Qt(O)}))],W),D(),x.isConnected&&Ze(l,g)},writeAgain(){Z.firstChild||Me(!0)}};a.set(x,fe),fe.draw();for(let g of o)g.then(()=>{A()&&x.isConnected&&fe.draw()});x.appendChild(pe),X.addEventListener("click",()=>{Z.querySelector(".je-review-form")?$e():Me()}),pe.addEventListener("click",g=>{let D=g.target;if(!(D instanceof Element)||!D.classList.contains("tmdb-review-toggle"))return;let H=D.parentElement,B=H?.closest(".tmdb-review-card");if(!H||!B)return;let K=(B.dataset.showTranslated==="1"?B.dataset.translatedContent:B.dataset.fullContent)||"";Ke(H,ue(K,H.classList.toggle("expanded")))}),x.addEventListener("keydown",qt),x.addEventListener("toggle",()=>{if(U())try{let g=u.currentSettings=u.currentSettings||u.loadSettings?.()||{};g.reviewsExpandedByDefault!==x.open&&(g.reviewsExpandedByDefault=x.open,typeof u.saveUserSettings=="function"&&u.saveUserSettings("settings.json",g))}catch(g){console.error(`${e} Failed to persist reviews expanded state`,g)}}),We(l,x,e),Ze(l,L())}async function sr(r,o,s){if(!r)return null;if(o==="Movie"||o==="Series")return{tmdbKey:r.ProviderIds.Tmdb||"",apiMediaType:o==="Movie"?"movie":"tv"};if(o!=="Season"&&o!=="Episode")return null;let l=r.SeriesProviderIds.Tmdb;if(!l&&r.SeriesId)try{l=(await s(r.SeriesId))?.ProviderIds.Tmdb}catch{}return!l||r.IndexNumber==null?null:o==="Season"?{tmdbKey:`${l}:s${r.IndexNumber}`,apiMediaType:"tv"}:r.ParentIndexNumber==null?null:{tmdbKey:`${l}:s${r.ParentIndexNumber}:e${r.IndexNumber}`,apiMediaType:"tv"}}async function nt(r,o,s=!1){let l=Oe(),f=_e();if(!l||!f)return;let k=Ue(u.session,l,r);s||(s=i.get(r)?.again??!1);let M={again:s};i.set(r,M);let S=()=>k.current()&&i.get(r)===M,L=await he(u.helpers,l,!0,f);if(!S())return;let C=L?.Type;if(!L||!C){T(r),n.delete(r);return}if(await y(L,C)){S()&&(T(r),n.delete(r));return}if(!S()||!s&&n.get(r)?.current()&&r.querySelector(".tmdb-reviews-section"))return;let j=await sr(L,C,F=>o(f,F,l));if(!j||!C||!S())return;let A=N(L,j.tmdbKey,C),I=Pt(A.length);if(!j.tmdbKey&&!A.length){T(r),n.delete(r);return}let W=A.map(F=>F.then(V=>{I.take(V)}));s||ir(r);let x=c.asking(),[P,U]=await Promise.all([Je()&&j.tmdbKey?de(j):Promise.resolve([]),Jt(),...s==="whole"?W:[]]);if(S()){if(M.again=!1,s&&r.querySelector(".je-review-form")){v.add(r);return}P&&x(F=>F.title!==me(j)),or(I,W,P,r,j,U),P?n.set(r,{current:k.current,item:L}):n.delete(r),j.tmdbKey&&rt(j)}}async function Le(r,o="users"){try{await nt(se()||r,async(s,l)=>pt(await Q().getItem(s,l)),o)}catch(s){console.error(`${e} Failed to refresh reviews:`,s)}}async function it(r){if(r){if(!n.get(r)?.current()){T(r);for(let o of[n,i])o.delete(r)}try{await nt(r,(o,s,l)=>gt(u.helpers,l,s,o))}catch(o){console.error(`${e} Error processing page:`,o)}}}function ot(){let r=se();for(let o of document.querySelectorAll(".tmdb-reviews-section, .je-avg-user-rating-chip"))r?.contains(o)||o.remove();return r}async function ar(){let r=ot();if(!r)return;let o=n.get(r);o?.current()&&await y(o.item,o.item.Type)&&n.get(r)===o?(T(r),n.delete(r)):await it(se())}let Ie=new AbortController;t(()=>{Ie.abort()});for(let r of["je:spoiler-state-changed","je:spoiler-watched-changed"])window.addEventListener(r,()=>{i=new WeakMap;for(let o of["/reviews","anilist:"])u.core.api.manager.clearCacheMatching(o);setTimeout(()=>{Ie.signal.aborted||ar()},0)},{signal:Ie.signal});function lr(){let r="tmdb-reviews-enhanced-styles";if(document.getElementById(r))return;let o=document.createElement("style");o.id=r,o.textContent=Vt,document.head.appendChild(o),t(()=>{o.remove()})}return lr(),t(wt(u.helpers,r=>{it(r)})),({config:r,settings:o,answers:s,words:l})=>{if(o.has("reviewsExpandedByDefault"))for(let k of document.querySelectorAll(".tmdb-reviews-section"))k.open=!!u.currentSettings?.reviewsExpandedByDefault;if(!r.size&&!s&&!l)return;Ye=Ge(),l&&ee.clear();let f=ot();f&&Le(f,"whole")}}u.initializeReviewsScript=at(u,{name:"reviews",config:["ShowReviews","ShowUserReviews","ShowAnilistReviews","ReviewTranslation*"],settings:["reviewsExpandedByDefault"],answers:!0,words:!0,enabled:()=>Yt()||Je()||Xt(),busy:()=>!!document.querySelector(".je-review-form"),start:xr});})();
})();
