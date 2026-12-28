(() => {
"use strict";(()=>{function Pe(r,n,u){let d=n.core?.featureContext;if(typeof d!="function")throw new Error(`${r}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);return d(r,n,u)}function Xe(){let r=window,n=r.JellyfinEnhanced??(r.JellyfinEnhanced={});return n.core??(n.core={}),n}function Te(r=Xe()){return Pe("media-tags",r,{internalSlots:["peopleTags"],internalsObject:()=>r.internals=r.internals||{}})}function Z(){let r=window;if(!r.ApiClient)throw new Error("Jellyfin ApiClient unavailable");return r.ApiClient}function xe({core:r}){r.live?.feature({name:"people-tags",config:["PeopleTagsEnabled"],settings:["peopleTagsEnabled"],words:!0,apply(){for(let n of document.querySelectorAll(".je-people-place-banner, .je-people-age-container"))n.remove();for(let n of document.querySelectorAll(".je-deceased-poster"))n.classList.remove("je-deceased-poster");r.initializePeopleTags?.()}})}var et=Object.freeze({});function j(r){return typeof r=="object"&&r!==null&&!Array.isArray(r)}function L(r){return j(r)?r:et}function Se(r){return j(r)&&typeof r.status=="number"?r.status:0}var ve={"United States":"US",USA:"US",America:"US","United Kingdom":"GB",UK:"GB",England:"GB",Scotland:"GB",Wales:"GB",Canada:"CA",Australia:"AU","New Zealand":"NZ",Germany:"DE",France:"FR",Italy:"IT",Spain:"ES",Mexico:"MX",Brazil:"BR",Argentina:"AR",Japan:"JP","South Korea":"KR",China:"CN",India:"IN",Russia:"RU",Sweden:"SE",Norway:"NO",Denmark:"DK",Finland:"FI",Netherlands:"NL",Belgium:"BE",Austria:"AT",Switzerland:"CH",Poland:"PL","Czech Republic":"CZ",Czechia:"CZ",Greece:"GR",Portugal:"PT",Turkey:"TR",Israel:"IL","South Africa":"ZA",Chile:"CL",Colombia:"CO",Peru:"PE",Thailand:"TH",Malaysia:"MY",Singapore:"SG",Philippines:"PH",Indonesia:"ID",Vietnam:"VN",Ukraine:"UA",Iran:"IR",Ireland:"IE",Hungary:"HU",Romania:"RO",Bulgaria:"BG",Croatia:"HR",Serbia:"RS",Slovenia:"SI",Estonia:"EE",Latvia:"LV",Lithuania:"LT",Iceland:"IS",Luxembourg:"LU",Monaco:"MC",Liechtenstein:"LI",Malta:"MT",Cyprus:"CY",Slovakia:"SK","Bosnia and Herzegovina":"BA",Bosnia:"BA","North Macedonia":"MK",Macedonia:"MK",Albania:"AL",Montenegro:"ME",Moldova:"MD",Belarus:"BY",Kosovo:"XK",Georgia:"GE",Armenia:"AM",Azerbaijan:"AZ","Saudi Arabia":"SA","United Arab Emirates":"AE",UAE:"AE",Qatar:"QA",Kuwait:"KW",Bahrain:"BH",Oman:"OM",Jordan:"JO",Lebanon:"LB",Egypt:"EG",Iraq:"IQ",Syria:"SY",Yemen:"YE",Palestine:"PS",Pakistan:"PK",Bangladesh:"BD","Sri Lanka":"LK",Nepal:"NP",Taiwan:"TW","Hong Kong":"HK",Macau:"MO",Kazakhstan:"KZ",Uzbekistan:"UZ",Afghanistan:"AF",Mongolia:"MN",Myanmar:"MM",Cambodia:"KH",Laos:"LA",Venezuela:"VE",Ecuador:"EC",Uruguay:"UY",Paraguay:"PY",Bolivia:"BO","Costa Rica":"CR",Panama:"PA",Nicaragua:"NI",Honduras:"HN","El Salvador":"SV",Guatemala:"GT",Belize:"BZ",Cuba:"CU",Jamaica:"JM","Dominican Republic":"DO","Puerto Rico":"PR","Trinidad and Tobago":"TT",Barbados:"BB",Haiti:"HT",Bahamas:"BS",Guyana:"GY",Suriname:"SR",Nigeria:"NG",Kenya:"KE",Ghana:"GH",Ethiopia:"ET",Morocco:"MA",Algeria:"DZ",Tunisia:"TN",Libya:"LY",Senegal:"SN",Uganda:"UG",Tanzania:"TZ",Zimbabwe:"ZW",Zambia:"ZM",Botswana:"BW",Namibia:"NA",Angola:"AO",Mozambique:"MZ",Madagascar:"MG",Cameroon:"CM","Ivory Coast":"CI","C\xF4te d'Ivoire":"CI",Mali:"ML","Burkina Faso":"BF","Papua New Guinea":"PG",Fiji:"FJ",Samoa:"WS",Tonga:"TO"};var tt=/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/,nt=/^[0-9a-f]{32}$/,Ae=300;function rt(r){return r%4===0&&r%100!==0||r%400===0}function ke(r,n){return n===2?rt(r)?29:28:[31,28,31,30,31,30,31,31,30,31,30,31][n-1]??31}function N(r){if(typeof r!="string")return null;let n=tt.exec(r);if(!n)return null;let u=Number(n[1]),d=Number(n[2]),b=Number(n[3]);return u<1||d<1||d>12||b<1||b>ke(u,d)?null:{y:u,m:d,d:b}}function Re(r,n){return r.y-n.y||r.m-n.m||r.d-n.d}function se(r,n){let u=n.y-r.y,d={y:n.y,m:r.m,d:Math.min(r.d,ke(n.y,r.m))};return Re(n,d)<0&&u--,Math.max(0,u)}function Ee(r=new Date){return{y:r.getFullYear(),m:r.getMonth()+1,d:r.getDate()}}function Me(r){if(!j(r))return null;let n={};return N(r.birthDate)&&(n.birthDate=String(r.birthDate).slice(0,10)),N(r.deathDate)&&(n.deathDate=String(r.deathDate).slice(0,10)),typeof r.birthPlace=="string"&&r.birthPlace.trim()&&(n.birthPlace=r.birthPlace.trim().slice(0,Ae)),n}function Ie(r,n,u){let d=N(r.birthDate),b=N(r.deathDate),P=!!b&&Re(b,u)<=0,T=null,C=null,k=null;return d&&(b&&P?C=se(d,b):T=se(d,u),n&&(k=se(d,n))),{birthPlace:r.birthPlace||null,isDeceased:P,currentAge:T,ageAtDeath:C,ageAtItemRelease:k}}function ot(r,n,u,d){if(!nt.test(r)||!j(n))return null;let b=n.ts;if(typeof b!="number"||!Number.isFinite(b)||u-b>=d||b>u+864e5)return null;let P={ts:b};for(let T of["b","d"]){let C=n[T];if(C!==void 0){if(typeof C!="string"||C.length!==10||!N(C))return null;P[T]=C}}if(n.p!==void 0){if(typeof n.p!="string"||!n.p||n.p.length>Ae)return null;P.p=n.p}return P}function Q(r,n){if(r.size<=n)return!1;let u=[...r].sort((d,b)=>d[1].ts-b[1].ts);for(let[d]of u.slice(0,u.length-n))r.delete(d);return!0}function je(r,n,u,d,b){let P=new Map;if(r==null)return{people:P,rewrite:!1};let T=null;try{T=JSON.parse(r)}catch{T=null}let C=L(T);if(C.v!==2||C.owner!==n||!j(C.people))return{people:P,rewrite:!0};let k=!1;for(let[B,X]of Object.entries(C.people)){let ee=ot(B,X,u,d);ee?P.set(B,ee):k=!0}return Q(P,b)&&(k=!0),{people:P,rewrite:k}}function Oe(r,n){return JSON.stringify({v:2,owner:r,people:Object.fromEntries(n)})}function at(r){return j(r)&&j(r.data)&&typeof r.timestamp=="number"}function De(r){let n=r.core;n.initializePeopleTags=function(){if(!n.currentSettings?.peopleTagsEnabled){console.log("\u{1FABC} Jellyfin Enhanced: People Tags: Feature is disabled in settings.");return}let u="\u{1FABC} Jellyfin Enhanced: People Tags:",d="JellyfinEnhanced-peopleTagsCache-v2",b=["JellyfinEnhanced-peopleTagsCache","JellyfinEnhanced-peopleTagsCacheTimestamp","JellyfinEnhanced-peopleTagsCacheIdentityOwner"],P=3e3,T=()=>Number(n.pluginConfig?.TagsCacheTtlDays||30)*24*60*60*1e3,C=100,k=8,B=[1e3,3e3],X=5,te=`${n.session?.getServerId()||""}:${n.session?.getUserId()||Z().getCurrentUserId()||""}`,S=new Map;try{for(let t of b)localStorage.removeItem(t);let e=je(localStorage.getItem(d),te,Date.now(),T(),P);S=e.people,e.rewrite&&V()}catch(e){console.warn(`${u} Could not read people cache`,e),S=new Map}let le=n._hotCache=n._hotCache||{ttl:T()},ce=le.peopleTags,U=typeof ce=="object"?ce:new Map;le.peopleTags=U,n.session?.onUserChange("people-tags",e=>{oe();for(let t of[...v.keys()])Y(t);S=new Map,U.clear(),te=`${e.serverId||""}:${e.userId||""}`,V()});let H=new WeakSet,D=new WeakSet,W=new WeakSet,x=null,ne=new WeakMap,ue=e=>e.querySelector("#castCollapsible .personCard, #guestCastCollapsible .personCard"),q=e=>{let t=ne.get(e);return t===null?!ue(e):!!t?.isConnected},J=!1,de=!1,$=!1,G=new WeakSet,O=n.core.lifecycle.register("people-tags");O.teardown();let F=null,re=new Set;function oe(){return Ue(),F&&(F.abort(),O.untrack(F)),F=O.track(new AbortController),F}let v=new Map;function Y(e){let t=v.get(e);t&&(v.delete(e),t.ctl&&(t.ctl.abort(),O.untrack(t.ctl)))}n.core.ui.injectCss("je-people-tags-styles",`

            .je-msym-rounded {
                font-family: 'JE Material Symbols Rounded';
                font-weight: normal;
                font-style: normal;
                font-size: 24px;
                line-height: 1;
                letter-spacing: normal;
                text-transform: none;
                display: inline-block;
                white-space: nowrap;
                word-wrap: normal;
                direction: ltr;
                -webkit-font-feature-settings: 'liga';
                -moz-font-feature-settings: 'liga';
                font-feature-settings: 'liga';
                -webkit-font-smoothing: antialiased;
            }

            /* Ensure cardScalable has position: relative for absolute positioned overlays */
            #castCollapsible .personCard .cardScalable {
                position: relative;
            }

            /* Deceased poster styling */
            .je-deceased-poster .cardImageContainer {
                filter: grayscale(100%) opacity(0.7);
            }

            .je-deceased-poster .cardScalable::after {
                content: "\u271D";
                /* Not in Jellyfin's web fonts: name the generic family directly so
                   the first cross does not walk the CJK families of the body
                   stack (a ~500 ms one-off layout stall on Linux, see icons.js). */
                font-family: sans-serif;
                position: absolute;
                top: 8px;
                right: 8px;
                z-index: 3;
                color: white;
                font-weight: bold;
                font-size: 2em;
                text-shadow: 0 0 4px black;
                pointer-events: none;
            }

            /* People tag banner styling */
            .je-people-tag-banner {
                max-width: 100%;
                box-sizing: border-box;
            }

            /* Round portraits: themes clip the whole .cardScalable to a circle, which
               crops corner-anchored tags. Clip the image instead so age badges can
               overlap the edge, and inset the birthplace pill. */
            .je-people-round .cardScalable {
                overflow: visible !important;
                aspect-ratio: 1 / 1;
            }
            .je-people-round .cardPadder { padding-bottom: 100% !important; }
            @supports (aspect-ratio: 1) { .je-people-round .cardPadder { display: none !important; } }
            .je-people-round .cardImageContainer,
            .je-people-round .cardOverlayContainer {
                bottom: auto !important;
                height: auto !important;
                aspect-ratio: 1 / 1;
                border-radius: 50% !important;
                overflow: hidden;
            }
            .je-people-round .je-people-age-container {
                top: 2% !important;
                left: -6% !important;
                gap: 3px !important;
            }
            .je-people-round .je-people-age-chip {
                padding: 2px 6px !important;
                font-size: 11px !important;
                border-radius: 999px !important;
                box-shadow: 0 1px 4px rgba(0, 0, 0, 0.6) !important;
            }
            .je-people-round .je-people-place-banner {
                left: 12% !important;
                right: 12% !important;
                bottom: 9% !important;
                padding: 3px 8px !important;
                justify-content: center;
                border-radius: 999px;
                background: rgba(0, 0, 0, 0.7) !important;
            }
            .je-people-round .je-people-place-text {
                flex: 0 1 auto !important;
            }
        `),console.log(`${u} Initialized`);function Ne(e){if(!e||typeof e!="string")return null;let t=e.split(",").map(a=>a.trim());if(t.length===0)return null;let o=t[t.length-1]??"";for(let[a,i]of Object.entries(ve))if(a.toLowerCase()===o.toLowerCase())return i;return null}function _(e){return String(e).toLowerCase().replace(/-/g,"")}function ae(e,t){let o=U.get(e);if(at(o)&&t-o.timestamp<T())return o.data;let a=S.get(e);if(a&&t-a.ts<T()){let i={birthDate:a.b,deathDate:a.d,birthPlace:a.p};return U.set(e,{data:i,timestamp:a.ts}),i}return null}function Fe(e,t,o){let a={ts:o};t.birthDate&&(a.b=t.birthDate),t.deathDate&&(a.d=t.deathDate),t.birthPlace&&(a.p=t.birthPlace),S.delete(e),S.set(e,a),U.set(e,{data:t,timestamp:o})}function V(){Q(S,P);for(let e=0;e<2;e++)try{localStorage.setItem(d,Oe(te,S));return}catch(t){if(e===0&&S.size>0){Q(S,Math.floor(S.size/2));continue}console.debug(`${u} People cache not persisted`,t);return}}function ze(e){let t=typeof n.helpers?.getItemCached=="function"?n.helpers.getItemCached(e):Z().getItem(Z().getCurrentUserId(),e);return Promise.resolve(t).then(o=>N(L(o).PremiereDate)).catch(()=>null)}function pe(e){return`/people/info?ids=${e.map(encodeURIComponent).join(",")}`}function ge(e,t){let o=L(L(t).people),a=Date.now(),i=!1;return{facts:e.map(s=>{let c=Me(o[_(s)]);return c&&(Fe(_(s),c,a),i=!0),c}),cached:i}}function fe(e){let t=[];if(e.length>0){t.push(e.slice(0,k));for(let o=k;o<e.length;o+=C)t.push(e.slice(o,o+C))}return t}function me(e,t,o,a){let i=Ie(o,a,Ee());for(let l of e)$e(l,t,i),D.delete(l),H.add(l)}function R(e){return!n.session||n.session.isCurrent(e)}function Be(e){return new Promise(t=>{let o={timeoutId:0,cancel:()=>{}},a=i=>{re.delete(o)&&(O.untrack(o.cancel),t(i))};o.cancel=()=>{clearTimeout(o.timeoutId),a(!1)},o.timeoutId=setTimeout(()=>a(!0),e),re.add(o),O.track(o.cancel)})}function Ue(){for(let e of[...re])e.cancel()}function E(e,t=!1){for(let[,o]of e)for(let a of o)D.delete(a),t&&W.add(a)}async function be(e,t,o,a,i){let l=e.map(([h])=>h),s=pe(l),c=null;for(let h=0;;h++)try{c=await n.core.api.plugin(s,{signal:o,skipRetry:!0});break}catch(p){if(o.aborted)return E(e),!1;let y=Se(p);if(!(!y||y>=500||y===408||y===429)||h>=B.length)return console.warn(`${u} Failed to fetch person info for ${l.length} people:`,p),E(e,!0),!1;let I=B[h]??0;if(console.debug(`${u} Person info request failed, retrying in ${I}ms`,p),!await Be(I)||o.aborted)return E(e),!1}if(o.aborted||!R(a)||x!==t)return E(e),!1;let{facts:g,cached:m}=ge(l,c),f=e.map((h,p)=>[h,g[p]??null]),w=await i;return o.aborted||!R(a)||x!==t?(E(e),m):(he(f,w),m)}function he(e,t){let o=!!n.currentSettings?.peopleTagsEnabled;for(let[[a,i],l]of e)if(!o)E([[a,i]]);else if(l)me(i,a,l,t);else for(let s of i)D.delete(s),H.add(s)}async function He(e,t,o,a,i,l){let s=await t,c=await l;return a.aborted||!R(i)||x!==o?(E(e),!1):s.status!=="answered"?be(e,o,a,i,l):(he(e.map(g=>[g,s.factsById.get(g[0])||null]),c),!1)}function ie(e,t,o,a){let i=document.createElement("div");i.className=`je-people-age-chip je-people-age-${e}`,i.style.cssText=`
                display: flex;
                align-items: center;
                gap: 4px;
                background: ${t};
                padding: 3px 8px;
                border-radius: 3px;
                font-size: 11px;
                font-weight: 500;
                color: white;
                box-shadow: 0 1px 3px rgba(0,0,0,0.3);
            `;let l=document.createElement("span");l.className="je-msym-rounded je-people-age-icon",l.setAttribute("aria-hidden","true"),l.setAttribute("translate","no"),l.textContent=o,l.style.cssText="font-size: 13px;",i.appendChild(l);let s=document.createElement("span");s.className="je-people-age-text";let c=typeof n.t=="function"?n.t("tag_people_age_short",{age:a}):"tag_people_age_short";return s.textContent=c==="tag_people_age_short"?`${a}y`:c,i.appendChild(s),i}function Je(e){let t=document.createElement("div");t.className="je-people-age-container",t.style.cssText=`
                position: absolute;
                top: 8px;
                left: 8px;
                display: flex;
                flex-direction: column;
                gap: 4px;
                align-items: flex-start;
                z-index: 3;
                pointer-events: none;
            `,e.isDeceased&&e.ageAtDeath!==null&&e.ageAtDeath!==void 0?t.appendChild(ie("deceased","rgba(180, 50, 50, 0.85)","event_busy",e.ageAtDeath)):e.currentAge!==null&&e.currentAge!==void 0&&t.appendChild(ie("current","rgba(100, 170, 100, 0.85)","cake",e.currentAge)),e.ageAtItemRelease!==null&&e.ageAtItemRelease!==void 0&&t.appendChild(ie("release","rgba(70, 130, 180, 0.85)","movie",e.ageAtItemRelease));let o=document.createElement("div");if(o.className="je-people-place-banner",o.style.cssText=`
                position: absolute;
                bottom: 0;
                left: 0;
                right: 0;
                background: linear-gradient(to top, rgba(0,0,0,0.9), rgba(0,0,0,0.7), transparent);
                padding: 12px 8px 8px 8px;
                display: flex;
                align-items: center;
                gap: 6px;
                font-size: 11px;
                color: white;
                z-index: 1;
                pointer-events: none;
            `,e.birthPlace){let a=Ne(e.birthPlace);if(a){let s=document.createElement("img");s.className="je-people-flag",s.src=n.cdn.flagPng(a),s.style.cssText="width: 16px; height: 12px; border-radius: 2px; object-fit: cover;",s.alt=a,o.appendChild(s)}let i=document.createElement("span");i.className="je-msym-rounded je-people-place-icon",i.setAttribute("aria-hidden","true"),i.setAttribute("translate","no"),i.textContent="place",i.style.cssText="font-size: 14px; opacity: 0.9;",o.appendChild(i);let l=document.createElement("span");l.className="je-people-place-text",l.textContent=e.birthPlace,l.style.cssText="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; opacity: 0.95;",l.title=e.birthPlace,o.appendChild(l)}return{ageContainer:t,placeContainer:o}}function $e(e,t,o){try{o.isDeceased&&(e.classList.add("je-deceased-poster"),console.debug(`${u} Marked ${t} as deceased`));let a=e.querySelector(".cardScalable");if(!a){console.warn(`${u} No cardScalable found for ${t}`);return}let i=getComputedStyle(a).borderRadius;e.classList.toggle("je-people-round",i.includes("%")&&parseFloat(i)>=40);let l=a.querySelector(".je-people-age-container");l&&l.remove();let s=a.querySelector(".je-people-place-banner");s&&s.remove();let c=Je(o);c.ageContainer.children.length>0&&a.appendChild(c.ageContainer),c.placeContainer.children.length>0&&a.appendChild(c.placeContainer)}catch(a){console.warn(`${u} Error processing cast member ${t}:`,a)}}function ye(e,t,o=!1){for(let a of["#castCollapsible","#guestCastCollapsible"]){let i=e?e.querySelector(a):document.querySelector(`#itemDetailPage:not(.hide) ${a}`);if(!i)continue;let l=i.querySelectorAll(".personCard");if(l.length!==0){o&&console.debug(`${u} Found ${l.length} cast members in ${a}`);for(let s of l)t(s)}}}function Ge(){let e=new Map;return ye(null,t=>{if(H.has(t)||D.has(t)||W.has(t))return;let o=t.getAttribute("data-id");if(!o)return;D.add(t);let a=t.closest("#itemDetailPage");a&&G.add(a);let i=e.get(o);i?i.push(t):e.set(o,[t])},!0),e}async function _e(e,t,o){let a=[...e];if(!n.currentSettings?.peopleTagsEnabled){E(a);return}let i=Date.now(),l=n.session?n.session.getEpoch():0,s=ze(t),c=v.get(t)?.people,g=[],m=new Map,f=[];for(let p of a){let y=ae(_(p[0]),i),M=y?null:c?.get(p[0]);if(y)g.push([p,y]);else if(M){let I=m.get(M);I?I.push(p):m.set(M,[p])}else f.push(p)}let w=fe(f).map(p=>be(p,t,o,l,s));for(let[p,y]of m)w.push(He(y,p,t,o,l,s));if(g.length>0){let p=await s;if(o.aborted||!R(l)||x!==t||!n.currentSettings?.peopleTagsEnabled)E(g.map(([y])=>y));else for(let[[y,M],I]of g)me(M,y,I,p)}(await Promise.all(w)).some(Boolean)&&R(l)&&V()}async function Ke(){if(!J){J=!0;try{let e=window.location.hash,o=new URLSearchParams(e.split("?")[1]).get("id");if(!o){console.debug(`${u} No item ID found in URL`);return}let a=(F||oe()).signal;for(let i=0;i<X&&n.currentSettings?.peopleTagsEnabled;i++){let l=Ge();if(l.size===0||(await _e(l,o,a),a.aborted||x!==o))break}}catch(e){console.error(`${u} Error in processCastMembers:`,e)}finally{J=!1}}}function we(){try{return new URLSearchParams(window.location.hash.split("?")[1]).get("id")}catch{return null}}function We(e){if(!Array.isArray(e?.People))return null;let t=[],o=[];for(let a of e.People){let i=L(a);if(typeof i.Id!="string"||!i.Id||i.Type==="Artist"||i.Type==="AlbumArtist")return null;(i.Type==="GuestStar"?o:t).push(i.Id)}return[...new Set([...t,...o])]}function qe(){console.debug(`${u} Initializing with managed observer pattern`);function e(s){if(!n.currentSettings?.peopleTagsEnabled)return;let c=document.querySelector("#itemDetailPage:not(.hide) #castCollapsible"),g=document.querySelector("#itemDetailPage:not(.hide) #guestCastCollapsible"),m=(c??g)?.closest("#itemDetailPage");if(m)try{let f=new URLSearchParams(window.location.hash.split("?")[1]).get("id");if(!f)return;if(x!==f){x=f,oe(),H=new WeakSet,D=new WeakSet,W=new WeakSet,ne=new WeakMap,$=!1,G=new WeakSet;for(let h of[...v.keys()])h!==f&&Y(h);console.debug(`${u} New item detected: ${f}`)}if(q(m))return;if(J){!s&&de&&($=!0);return}let w=f;de=s,Ke().then(()=>{if(x!==w){$=!1,o();return}if(s){$&&($=!1,o());return}setTimeout(()=>{x===w&&(G.has(m)||!v.has(w))&&ne.set(m,ue(m))},2e3)})}catch{}}let t=n.helpers;if(!t)return;let o=t.debounce(()=>e(!1),100);function a(s=we()){let c=s?v.get(s):null;if(!c||!c.view||!R(c.epoch)||!n.currentSettings?.peopleTagsEnabled)return;let g=x===s;if(g&&(q(c.view)||J)||document.querySelector("#itemDetailPage:not(.hide)")!==c.view)return;let m=Date.now(),f=0,w=!0;ye(c.view,h=>{if(!w||g&&(H.has(h)||D.has(h)||W.has(h)))return;let p=h.getAttribute("data-id");p&&(f++,!c.people.has(p)&&!ae(_(p),m)&&(w=!1))}),w&&f>0&&e(!0)}function i(s,c,g,m){if(!n.currentSettings?.peopleTagsEnabled||!R(m)||typeof n.core?.api?.plugin!="function")return;let f=v.get(s);if(f&&(f.view??(f.view=g)),!s||f||x===s&&(G.has(g)||q(g)))return;let w=We(c);if(!w||w.length===0)return;for(let A of[...v.keys()])A!==x&&Y(A);let h=Date.now(),p=w.filter(A=>!ae(_(A),h)),y=p.length?O.track(new AbortController):null,M={ctl:y,view:g,epoch:m,people:new Map};v.set(s,M);let I=fe(p).map(A=>{let z=y?.signal,Ce=n.core.api.plugin(pe(A),{...z?{signal:z}:{},skipRetry:!0}).then(K=>{if(z?.aborted||!R(m))return{status:"aborted"};let{facts:Ye,cached:Ve}=ge(A,K);return{status:"answered",factsById:new Map(A.map((Ze,Qe)=>[Ze,Ye[Qe]??null])),cached:Ve}}).catch(K=>(console.debug(`${u} Person info prefetch failed`,K),{status:z?.aborted?"aborted":"failed"}));for(let K of A)M.people.set(K,Ce);return Ce});y&&Promise.all(I).then(A=>{A.some(z=>z.cached)&&R(m)&&V(),O.untrack(y)}),a()}function l(s){let c=v.get(s);if(c?.view&&(x!==s||!G.has(c.view))){Y(s);return}c&&(c.view=null)}t.createObserver?.("people-tags",s=>{if(!n.currentSettings?.peopleTagsEnabled)return;let c=document.querySelector("#itemDetailPage:not(.hide)");if(!c)return;let g=we();if((!g||g===x)&&q(c))return;let m=!1;for(let h of s)if(h.addedNodes.length>0){m=!0;break}if(!m)return;let f=document.querySelector("#itemDetailPage:not(.hide) #castCollapsible"),w=document.querySelector("#itemDetailPage:not(.hide) #guestCastCollapsible");!f&&!w||(a(g),o())},document.body,{childList:!0,subtree:!0}),o(),r.own.peopleTags=n.peopleTags={prefetch:i,leave:l},console.debug(`${u} Initialization complete`)}qe()}}var Le=Te();De(Le);xe(Le);})();
})();
