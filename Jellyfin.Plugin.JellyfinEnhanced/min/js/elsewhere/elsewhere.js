(() => {
"use strict";(()=>{function se(o){let n=window.JellyfinEnhanced?.core?.sharedModules?.[o];if(!n)throw new Error(`${o} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return n}function O(o,n){return o[n]}var Ve=se("features/details-providers/host"),z=O(Ve,"api"),Ye=O(Ve,"bridge");var ye=se("features/details-providers/page");var ve=O(ye,"hashItemId");var Oe=O(ye,"lookupDetailsItem");var Q=O(ye,"sessionLease"),Ne=O(ye,"visibleDetailPage");function Ae(o,n,i,a){let c=document.createElement("div");c.style.cssText="position: relative; margin-bottom: 6px;";let y,j=m=>{let v=m.toLowerCase();if(v.length===0){E.style.display="none";return}V(i.filter(P=>P.toLowerCase().includes(v)&&!a.includes(P)))},U=o.debounce,le="",Z=U?U.call(o,()=>j(le),300):null,N=document.createElement("input");N.type="text",N.placeholder=n,N.style.cssText=`
            width: 100%;
            padding: 10px;
            border: 1px solid #444;
            border-radius: 6px;
            box-sizing: border-box;
            background: #2a2a2a;
            color: #fff;
            font-size: 14px;
        `;let E=document.createElement("div");E.style.cssText=`
            position: absolute;
            top: 100%;
            left: 0;
            right: 0;
            background: #1a1a1a;
            border: 1px solid #444;
            border-top: none;
            border-radius: 6px;
            max-height: 200px;
            overflow-y: auto;
            display: none;
            z-index: 1000;
        `;let G=document.createElement("div");G.style.cssText=`
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
            margin-top: 6px;
        `;let T=-1,K=[];function C(){G.replaceChildren();for(let m of a){let v=document.createElement("span");v.className="selected-tag",v.style.cssText=`
                    background: #0078d4;
                    color: white;
                    padding: 4px 10px;
                    border-radius: 16px;
                    font-size: 12px;
                    display: inline-flex;
                    align-items: center;
                    gap: 6px;
                `,v.textContent=m,v.dataset.value=m;let P=document.createElement("span");P.textContent="×",P.style.cssText="cursor: pointer; font-weight: bold; font-size: 14px;",P.onclick=()=>{let _=a.indexOf(m);_>-1&&(a.splice(_,1),C())},v.appendChild(P),G.appendChild(v)}}function V(m){E.replaceChildren(),E.style.display="block",K=m,T=-1,m.forEach((v,P)=>{let _=document.createElement("div");_.textContent=v,_.style.cssText=`
                    padding: 10px;
                    cursor: pointer;
                    border-bottom: 1px solid #333;
                    color: #fff;
                    font-size: 14px;
                `,_.dataset.index=String(P),_.onmouseenter=()=>{F(),_.style.background="#333",T=P},_.onmouseleave=()=>{_.style.background="#1a1a1a"},_.onclick=()=>ne(v),E.appendChild(_)})}function F(){E.querySelectorAll("div").forEach(m=>{m.style.background="#1a1a1a"})}function q(){if(F(),T>=0&&T<K.length){let m=E.querySelector(`[data-index="${T}"]`);m&&(m.style.background="#333",m.scrollIntoView({block:"nearest"}))}}function ne(m){a.includes(m)||(a.push(m),C()),N.value="",E.style.display="none",T=-1}return N.oninput=()=>{Z?(le=N.value,Z()):(clearTimeout(y),y=setTimeout(()=>j(N.value),300))},N.onkeydown=m=>{if(E.style.display!=="none")switch(m.key){case"ArrowDown":m.preventDefault(),T=Math.min(T+1,K.length-1),q();break;case"ArrowUp":m.preventDefault(),T=Math.max(T-1,-1),q();break;case"Enter":{m.preventDefault();let v=K[T];T>=0&&v!==void 0&&ne(v);break}case"Escape":E.style.display="none",T=-1;break}},N.onblur=()=>{setTimeout(()=>{E.contains(document.activeElement)||(E.style.display="none")},200)},c.append(N,E,G),C(),c}function Ze(o,n){try{let i=new URL(o,n);return["http:","https:","mailto:","tel:","ftp:","blob:"].includes(i.protocol)?o:"#"}catch{return"#"}}function Xe(o,n){let a=document.createElement.call(document,o,n);return a.getAttribute("is")!==n&&a.setAttribute("is",n),a}function we(o){return Ze(o,window.location.href)}function je(o,n,i={}){let a=o?.createExternalLink;if(a)return a(n,i);let c=Xe("a","emby-linkbutton");return c.href=we(n),c.target="_blank",c.rel="noopener noreferrer",i.title&&(c.title=i.title),i.className&&(c.className=[c.className,i.className].filter(Boolean).join(" ")),i.text&&(c.textContent=i.text),i.resetStyle&&(c.style.cssText="padding:0;background:none;border-radius:0;min-width:0;"),typeof i.setup=="function"&&i.setup(c),c}function ue(o){return encodeURIComponent(o)}function Qe(o,n){let i=(c,y)=>{try{return z().getUrl(c,y)}catch{return null}};if(n){let c=i("/JellyfinEnhanced/ElsewhereBrandingIcon",{v:n});if(c)return c}let a=String(o||"").trim();return/^\/(web|JellyfinEnhanced)\//i.test(a)&&i(a)||a}function et(o,n){let i=document.createElement("img");return i.src=o,i.alt="Custom Branding",i.className="elsewhere-custom-branding-icon",i.style.cssText=`
                        width: 24px;
                        height: 24px;
                        object-fit: contain;
                        margin-left: 4px;
                    `,i.onerror=()=>{i.style.display="none",console.warn(n?`🪼 Jellyfin Enhanced: the uploaded Elsewhere custom branding icon failed to load from "${o}". Re-upload it in the plugin settings.`:`🪼 Jellyfin Enhanced: Elsewhere custom branding icon failed to load from "${o}". It must be a web address the browser can open, not a server file path.`)},i}var ie=se("features/details-providers/wire");var h=O(ie,"field"),Ee=O(ie,"int"),Se=O(ie,"isRecord"),ee=O(ie,"list");var Y=O(ie,"str");var ae=O(ie,"text");function De(o){return o?o.replace(/'/g,"").replace(/\n/g,",").split(",").map(n=>n.trim()).filter(n=>n):[]}function Pt(o){if(!Se(o))return null;let n={provider_name:Y(o.provider_name)??"",logo_path:Y(o.logo_path)??""},i=Ee(o.provider_id);return i!==void 0&&(n.provider_id=i),n}function _t(o){let n={},i=ae(h(o,"link"));i!==void 0&&(n.link=i);let a=h(o,"flatrate");return Array.isArray(a)&&(n.flatrate=a.map(Pt).filter(c=>c!==null)),n}function Ce(o){let n={},i=h(o,"results");if(Se(i))for(let[a,c]of Object.entries(i))n[a]=_t(c);return{results:n}}function tt(o){let n={};for(let i of ee(h(o,"watchProviders"))){let a=Y(h(i,"iso_3166_1"));!a||!/^[A-Z]{2}$/.test(a)||(n[a]={link:h(i,"link"),flatrate:ee(h(i,"flatrate")).filter(Se).map(c=>({provider_id:h(c,"id"),provider_name:h(c,"name"),logo_path:h(c,"logoPath")}))})}return Ce({results:n})}function te(o,n){return o&&Object.prototype.hasOwnProperty.call(o.results,n)?o.results[n]:void 0}function nt(o,n,i){let a=o||[];if(n.defaults.length>0&&(a=a.filter(c=>n.defaults.includes(c.provider_name))),n.ignore.length>0)try{let c=n.ignore.map(y=>new RegExp(y,"i"));a=a.filter(y=>!c.some(j=>j.test(y.provider_name)))}catch(c){i(c)}return a}function rt(o){let n=(o||"").toString().trim().toLowerCase();return n===""||n==="aired"||n==="airdate"||n==="default"}async function ot(o,n,i){let a=new Array(o.length),c=0,y=Array.from({length:Math.min(n,o.length)},async()=>{for(;c<o.length;){let j=c++,U=o[j];U!==void 0&&(a[j]=await i(U))}});return await Promise.all(y),a}function st(o){let n=o.filter(c=>c>0),i=[];for(let c=0;c<n.length;){let y=c;for(;y+1<n.length&&n[y+1]===(n[y]??NaN)+1;)y++;i.push(y>c?`${n[c]}–${n[y]}`:String(n[c])),c=y+1}let a=o.includes(0);return{single:i.length===1&&!a&&n.length===1?n[0]??null:null,specialsOnly:i.length===0&&a,ranges:i,hasSpecials:a}}function it(o){let n=new Map;for(let a of o){let c=a.services.map(j=>j.provider_id??NaN).sort((j,U)=>j-U).join(","),y=n.get(c);y||n.set(c,y={services:a.services,numbers:[]}),y.numbers.push(a.number)}if(n.size<=1)return null;let i=[...n.values()].filter(a=>a.services.length>0);return i.length>0?i:null}function at(o){return o.length===1?o[0]??"":o.length===2?o.join(" and "):`${o.slice(0,-1).join(", ")} and ${o[o.length-1]??""}`}function lt(o){let n={};for(let i of o.trim().split(`
`)){if(i.startsWith("#"))continue;let[a,c]=i.split("	");a&&c&&(n[a]=c)}return n}function ct(o){return o.trim().split(`
`).filter(n=>!n.startsWith("#")&&n.trim()!=="")}var dt={US:"United States",GB:"United Kingdom",IN:"India",CA:"Canada",DE:"Germany",FR:"France",JP:"Japan",AU:"Australia",BR:"Brazil",MX:"Mexico",IE:"Ireland",IT:"Italy",ES:"Spain",NL:"Netherlands",SE:"Sweden",NO:"Norway",DK:"Denmark",FI:"Finland"},ut=["Netflix","Amazon Prime Video","Disney Plus","HBO Max","Hulu","Apple TV Plus","Paramount Plus","Peacock","JioCinema","Disney+ Hotstar","ZEE5","SonyLIV"];function pt(o){let n=Y(h(o,"message"))||"";return o instanceof TypeError&&n==="Failed to fetch"?"TMDB API is unreachable.":o instanceof SyntaxError?"Received an unexpected response from the server. Check your reverse proxy or Jellyfin configuration.":n.includes("401")?"Invalid TMDB API Key.":n.includes("404")?"The requested item could not be found on TMDB.":n.includes("429")?"Too many requests. Please wait a moment and try again.":n.startsWith("HTTP 5")?"The TMDB service is temporarily unavailable. Please try again later.":n||"An unknown error occurred"}function ke(o,n){return{region:ae(h(o,"Region"))||n,regions:Array.isArray(h(o,"Regions"))?ee(h(o,"Regions")).filter(i=>typeof i=="string"):[],services:Array.isArray(h(o,"Services"))?ee(h(o,"Services")).filter(i=>typeof i=="string"):[],seasonProviders:h(o,"SeasonProviders")!==!1}}var l=Ye("Jellyfin Elsewhere"),Te="🪼 Jellyfin Enhanced: 🎬 Jellyfin Elsewhere:";l.initializeElsewhereScript=function(){let n=l.pluginConfig;if(!n.ElsewhereEnabled){console.log(`${Te} Feature is disabled in plugin settings.`);return}let i=!!n.TmdbEnabled,a=n.DEFAULT_REGION||"US",c={defaults:De(n.DEFAULT_PROVIDERS),ignore:De(n.IGNORE_PROVIDERS)},y=n.ElsewhereCustomBrandingText||"",j=!!n.ElsewhereCustomBrandingIconVersion,U=Qe(n.ElsewhereCustomBrandingImageUrl,n.ElsewhereCustomBrandingIconVersion),le=!i&&!!n.JellyseerrEnabled,Z=i&&n.ElsewhereSeasonProviders!==!1;if(!i&&!le){console.log(`${Te} Neither TMDB nor Seerr is configured, skipping initialization`);return}let N=!!n.ElsewhereUseSeerrRegion&&!!n.JellyseerrEnabled,E=null,G=0,T=()=>N&&E!==null,K=e=>N&&E||e,C=a,V=[],F=[],q={},ne=[],m=!0,v=0,P=0,_=e=>nt(e,c,t=>console.error(`${Te} Invalid regex in IGNORE_PROVIDERS.`,t)),re=e=>(Object.prototype.hasOwnProperty.call(q,e)?q[e]:void 0)||e;console.log("🪼 Jellyfin Enhanced: 🎬 Jellyfin Elsewhere starting...");function ft(){fetch(l.cdn.url("elsewhere-res","regions.txt")).then(e=>e.ok?e.text():Promise.reject(new Error(`HTTP ${e.status}`))).then(e=>{q={...q,...lt(e)}}).catch(()=>{q={...dt}}),fetch(l.cdn.url("elsewhere-res","providers.txt")).then(e=>e.ok?e.text():Promise.reject(new Error(`HTTP ${e.status}`))).then(e=>{ne=ct(e)}).catch(()=>{ne=[...ut]})}function ce(e,t="18px"){let r=document.createElement("span");return r.className="material-icons",r.textContent=e,r.style.fontSize=t,r.style.lineHeight="1",r}let Pe="streaming-settings-modal";function Be(){let e=document.getElementById(Pe);e instanceof HTMLElement&&(e.style.display="none",e.replaceChildren())}function Fe(){let e=document.getElementById(Pe);if(e instanceof HTMLDivElement)return e;let t=document.createElement("div");return t.id=Pe,t.style.cssText=`
                position: fixed;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                background: rgba(0,0,0,0.85);
                display: none;
                z-index: 10000;
                align-items: center;
                justify-content: center;
            `,t.onclick=r=>{r.target===t&&(t.style.display="none")},document.body.appendChild(t),t}function p(e,t,r){let s=document.createElement(e);return s.style.cssText=t,r!==void 0&&(s.textContent=r),s}function gt(e,t){let r=Q(l.session),s=v,d=()=>r()&&s===v,u=!1,f=p("div",`
                background: #181818;
                padding: 20px;
                border-radius: 8px;
                max-width: 500px;
                width: 90%;
                max-height: 80vh;
                overflow-y: auto;
                color: #fff;
                border: 1px solid #333;
                box-shadow: 0 8px 32px rgba(0,0,0,0.5);
            `);f.appendChild(p("h3","margin-top: 0; margin-bottom: 16px; color: #fff; font-size: 18px; font-weight: bolder;",l.t("elsewhere_settings_title")));let x=p("div","margin-bottom: 16px;"),b=p("div","display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px;");b.appendChild(p("label","font-weight: 600; color: #ccc;",l.t("elsewhere_settings_country")));let g=p("button","display: flex; align-items: center; justify-content: center; background: transparent; border: none; color: #999; cursor: pointer; padding: 2px; border-radius: 4px;");g.type="button",g.id="reset-region-btn",g.title="Reset to plugin default",g.appendChild(ce("restart_alt","16px")),b.appendChild(g),x.appendChild(b);let J=T(),A=p("div","display: none; margin-bottom: 6px; font-size: 12px; color: #999;");A.id="seerr-region-note",J&&E&&(A.textContent=l.t("elsewhere_settings_seerr_region",{region:re(E)}),A.style.display=""),x.appendChild(A);let k=p("select","width: 100%; padding: 12px; border: 1px solid #444; border-radius: 6px; background: #2a2a2a; color: #fff; font-size: 14px;");k.id="region-select";for(let[S,I]of Object.entries(q)){let D=document.createElement("option");D.value=S,D.textContent=I,S===C&&(D.selected=!0),k.appendChild(D)}for(let S of new Set([C,a])){if(Array.from(k.options).some(D=>D.value===S))continue;let I=document.createElement("option");I.value=S,I.textContent=S,k.appendChild(I)}k.value=C,k.disabled=J,x.appendChild(k),f.appendChild(x);let w=p("div","margin-bottom: 16px;");w.appendChild(p("label","display: block; margin-bottom: 5px; font-weight: 600; color: #ccc;",l.t("elsewhere_settings_other_countries")));let X=document.createElement("div");X.id="regions-autocomplete",w.appendChild(X),J&&(w.style.display="none"),f.appendChild(w);let L=p("div","margin-bottom: 16px;");L.appendChild(p("label","display: block; margin-bottom: 6px; font-weight: 600; color: #ccc;",l.t("elsewhere_settings_providers")));let W=document.createElement("div");W.id="services-autocomplete",L.appendChild(W),f.appendChild(L);let M=null;if(Z){let S=p("label","display: flex; align-items: center; gap: 8px; margin-bottom: 16px; color: #ccc; cursor: pointer;");M=p("input","width: 16px; height: 16px; cursor: pointer;"),M.type="checkbox",M.id="season-providers-checkbox",M.checked=m,S.append(M,p("span","",l.t("elsewhere_settings_season_providers"))),f.appendChild(S)}let B=p("div","display: flex; gap: 12px; justify-content: flex-end;"),R=p("button","padding: 10px 18px; border: 1px solid #444; background: #2a2a2a; color: #fff; border-radius: 6px; cursor: pointer; font-size: 14px;",l.t("elsewhere_settings_cancel"));R.id="cancel-settings";let $=p("button","padding: 10px 18px; border: none; background: #0078d4; color: white; border-radius: 6px; cursor: pointer; font-size: 14px;",l.t("elsewhere_settings_save"));$.id="save-settings",B.append(R,$),f.appendChild(B),g.onmouseenter=()=>{g.style.color="#fff"},g.onmouseleave=()=>{g.style.color="#999"},g.onclick=()=>{k.value=a};let Re=Object.entries(q).map(([S,I])=>`${I} (${S})`);X.appendChild(Ae(l.helpers,l.t("elsewhere_settings_add_countries_placeholder"),Re,V.map(S=>`${re(S)} (${S})`))),W.appendChild(Ae(l.helpers,l.t("elsewhere_settings_add_providers_placeholder"),ne,F.slice())),R.onclick=()=>{e.style.display="none"},$.onclick=async()=>{if(u||!d()||!e.isConnected||e.style.display==="none")return;u=!0,$.disabled=!0;let S=k.value,I=[];X.querySelectorAll(".selected-tag").forEach(oe=>{let H=(oe.dataset.value??"").match(/\(([A-Z]{2})\)$/);H?.[1]&&I.push(H[1])});let D=[];W.querySelectorAll(".selected-tag").forEach(oe=>{D.push((oe.dataset.value??"").trim())});let He=M?.checked??m,be={...t,Region:J?ae(h(t,"Region"))??"":S,Regions:I,Services:D,SeasonProviders:He},de=(ae(h(l.userConfig.elsewhere,"Region"))??"")!==(be.Region??"");try{if(await l.saveUserSettings("elsewhere.json",be,{throwOnError:!0,isCurrent:d}),!d())return;l.userConfig.elsewhere=be,fe(),de&&window.dispatchEvent(new CustomEvent("je:elsewhere-region-changed"))}catch{if(d()&&e.isConnected){let H=f.querySelector(".je-elsewhere-save-error");H||(H=document.createElement("p"),H.className="je-elsewhere-save-error",H.setAttribute("role","alert"),B.before(H)),H.textContent=pe("elsewhere_settings_save_failed","Could not save your choices. Try again.")}}finally{u=!1,d()&&($.disabled=!1)}},e.replaceChildren(f)}function mt(e){if(e===null||typeof e!="object"||Array.isArray(e))return!1;let t=h(e,"Region"),r=h(e,"Regions"),s=h(e,"Services"),d=h(e,"SeasonProviders");return(t==null||typeof t=="string")&&(r==null||Array.isArray(r)&&r.every(u=>typeof u=="string"))&&(s==null||Array.isArray(s)&&s.every(u=>typeof u=="string"))&&(d==null||typeof d=="boolean")}function pe(e,t){let r=l.t(e);return r&&r!==e?r:t}function $e(){let e=Fe(),t=++P,r=Q(l.session),s=()=>t===P&&r()&&e.isConnected&&e.style.display!=="none";e.replaceChildren(p("p","color: #fff;",pe("elsewhere_settings_loading","Loading your settings…"))),e.style.display="flex";let d=z(),u=d.getCurrentUserId();Promise.resolve().then(()=>{if(!s()||!u)throw new Error("Settings opening cancelled");return d.ajax({type:"GET",url:d.getUrl(`/JellyfinEnhanced/user-settings/${u}/elsewhere.json?_=${Date.now()}`),dataType:"json"})}).then(f=>{if(!s())return;if(!mt(f))throw new Error("Invalid Elsewhere settings document");let x=ke(f,a);C=K(x.region),V=x.regions,F=x.services,m=x.seasonProviders,_e(),gt(e,f),xe()}).catch(()=>{if(!s())return;let f=p("div","padding: 24px; background: #181818; color: #fff;",pe("elsewhere_settings_load_failed","Your settings could not be loaded. No changes were saved.")),x=p("button","",pe("elsewhere_settings_retry","Retry"));x.type="button",x.onclick=$e;let b=p("button","",l.t("elsewhere_settings_cancel"));b.type="button",b.onclick=()=>{e.style.display="none",P++},f.append(x,b),e.replaceChildren(f)})}function _e(){v++,document.querySelectorAll(".streaming-lookup-container").forEach(e=>e.remove()),ge.clear(),me.clear(),he.clear()}function fe(e=!0){let t=ke(l.userConfig.elsewhere,a);C=K(t.region),V=t.regions,F=t.services,m=t.seasonProviders,e&&(P++,Be(),_e(),e&&xe())}function Ue(){if(!N)return;let e=++G,t=Q(l.session);l.core.api.fetch(z().getUrl("/JellyfinEnhanced/jellyseerr/streaming-region")).then(r=>Y(h(r,"region"))??null,()=>null).then(r=>{e!==G||!t()||(E=r!==null&&/^[A-Z]{2}$/.test(r)?r:null,K(ke(l.userConfig.elsewhere,a).region)!==C&&fe())})}document.addEventListener("je:user-data-loaded",()=>{fe(),Ue()}),l.session?.onUserChange("elsewhere",()=>{E=null,G++,C=a,V=[],F=[],m=!0,P++,Be(),_e()});function Le(e){let t=p("div",`
                display: inline-flex;
                align-items: center;
                padding: 6px 10px;
                margin: 3px 5px 3px 0;
                border-radius: 8px;
                font-size: 13px;
                font-weight: 500;
                color: #fff;
                white-space: nowrap;
                transition: all 500ms ease;
                background: rgba(255, 255, 255, 0.1);
                border: 1px solid rgba(255, 255, 255, 0.2);
                backdrop-filter: blur(10px);
            `),r=document.createElement("img");r.src=`https://image.tmdb.org/t/p/w92${e.logo_path}`,r.alt=e.provider_name,r.style.cssText=`
                width: 20px;
                height: 20px;
                margin-right: 8px;
                object-fit: contain;
                border-radius: 4px;
            `,r.onerror=()=>{r.style.display="none"},t.appendChild(r);let s=document.createElement("span");return s.textContent=e.provider_name,t.appendChild(s),t.onmouseenter=()=>{t.style.transform="translateY(-2px)",t.style.background="rgba(255, 255, 255, 0.2)",t.style.boxShadow="0 4px 12px rgba(0, 0, 0, 0.3)"},t.onmouseleave=()=>{t.style.transform="translateY(0)",t.style.background="rgba(255, 255, 255, 0.1)",t.style.boxShadow="none"},t}function qe(e,t,r){let s=Q(l.session),d=v,u=()=>s()&&d===v;if(le){let b=z().getUrl(`/JellyfinEnhanced/jellyseerr/${t}/${ue(e)}`);l.core.api.fetch(b,{cacheKey:`seerr-providers:${t}:${e}`}).then(g=>{u()&&r(null,tt(g))}).catch(g=>{u()&&r(Y(h(g,"message"))||"Could not load streaming info from Seerr.",null)});return}let f=`/${t}/${ue(e)}/watch/providers`,x=z().getUrl(`/JellyfinEnhanced/tmdb${f}`);l.core.api.fetch(x,{cacheKey:`tmdb:${f}`}).then(b=>{u()&&r(null,Ce(b))}).catch(b=>{u()&&r(pt(b),null)})}let ht=4,ge=new Map,me=new Map;function xt(e,t){let r=`${e}:${t}`,s=ge.get(r);if(!s){let d=z().getUrl(`/JellyfinEnhanced/tmdb/tv/${ue(e)}/season/${t}/watch/providers`);s=l.core.api.fetch(d).then(Ce).catch(()=>(ge.delete(r),null)),ge.set(r,s)}return s}function bt(e){let t=me.get(e);if(!t){let r=z().getUrl(`/JellyfinEnhanced/tmdb/tv/${ue(e)}`);t=l.core.api.fetch(r).then(s=>{let d=h(s,"seasons");return Array.isArray(d)?new Set(d.map(u=>Ee(h(u,"season_number"))).filter(u=>u!==void 0)):null}).catch(()=>(me.delete(e),null)),me.set(e,t)}return t}async function yt(e){let t=z(),r=t.getUrl(`Shows/${e}/Seasons`,{userId:t.getCurrentUserId()??""}),s=await l.core.api.fetch(r);return ee(h(s,"Items")).map(d=>h(d,"IndexNumber")).filter(d=>Number.isInteger(d)).sort((d,u)=>d-u)}async function Je(e){if(!Z||!m)return null;let t=ve();if(!t)return null;let r=await Oe(l.helpers,t,!1);if(!r)return null;let s,d=null;if(r.Type==="Series")s=r;else if(r.Type==="Season"&&r.SeriesId&&Number.isInteger(r.IndexNumber))s=await Oe(l.helpers,r.SeriesId,!1),d=r.IndexNumber??null;else return null;if(!s||!s.Id||!rt(s.DisplayOrder))return null;let u=s.ProviderIds.Tmdb;return!u||e&&u!==e?null:{kind:d===null?"series":"season",seriesId:s.Id,tmdbId:u,seasonNumber:d}}function vt(e){let t=st(e);if(t.single!==null)return l.t("elsewhere_season_label",{number:t.single});if(t.specialsOnly)return l.t("jellyseerr_season_specials");let r=[...t.ranges];return t.hasSpecials&&r.push(l.t("jellyseerr_season_specials")),l.t("elsewhere_seasons_label",{range:r.join(", ")})}async function wt(e,t){let r=_(te(t,C)?.flatrate),s=await bt(e.tmdbId),d=e.kind==="season"&&e.seasonNumber!==null?[e.seasonNumber]:await yt(e.seriesId);if(d.length===0)return null;let f=(await ot(d,ht,async g=>{let A=!s||s.has(g)?await xt(e.tmdbId,g):null,k=_(te(A,C)?.flatrate);return k.length>0?{number:g,services:k,link:te(A,C)?.link}:g===0?null:{number:g,services:r,link:void 0}})).filter(g=>!!g),[x]=f;if(!x)return null;if(e.kind==="season")return{servicesOverride:x.services,link:x.link};let b=it(f);return b?{groups:b.map(g=>({label:vt(g.numbers),services:g.services}))}:null}function ze(e,t,r){let s=document.createElement("button");return s.className=e,s.appendChild(ce(t,"16px")),s.style.cssText=r,s.onmouseenter=()=>{s.style.background="rgba(255, 255, 255, 0.2)"},s.onmouseleave=()=>{s.style.background="rgba(255, 255, 255, 0.1)"},s}function We(e){let t=document.createElement("button");return t.appendChild(ce("close","16px")),t.style.cssText=`
                display: flex;
                align-items: center;
                justify-content: center;
                background: rgba(255, 255, 255, 0.1);
                color: #fff;
                border: 1px solid rgba(255, 255, 255, 0.2);
                padding: 6px;
                border-radius: 4px;
                cursor: pointer;
                transition: all 500ms ease;
                width: 28px;
                height: 28px;
            `,t.onmouseenter=()=>{t.style.background="rgba(255, 0, 0, 0.2)",t.style.borderColor="rgba(255, 0, 0, 0.3)"},t.onmouseleave=()=>{t.style.background="rgba(255, 255, 255, 0.1)",t.style.borderColor="rgba(255, 255, 255, 0.2)"},t.onclick=()=>e.remove(),t}function Et(e,t,r,s={}){let d=te(e,C),u=p("div",`
                margin: 10px 0;
                padding: 12px;
                background: rgba(0, 0, 0, 0.2);
                border-radius: 8px;
                border: 1px solid rgba(255, 255, 255, 0.1);
                backdrop-filter: blur(10px);
                position: relative;
            `),f=p("div",`
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 10px;
            `),x=!!d?.flatrate&&d.flatrate.length>0,b=x?_(d?.flatrate):[];s.servicesOverride&&(b=s.servicesOverride);let g=s.groups||null,J=s.link||d?.link||"",A=!!g||b.length>0,k=!A&&!!y,w=je(l.helpers,A&&J?J:"#",{title:"JustWatch"});A?w.textContent=l.t("elsewhere_panel_available_in",{region:re(C)}):y?(w.textContent=y,w.classList.add("elsewhere-custom-branding"),w.style.cursor="default",U&&w.appendChild(et(U,j))):w.textContent=l.t("elsewhere_panel_not_available_in",{region:re(C)}),w.style.cssText=`
                font-weight: 600;
                font-size: 14px;
                text-decoration: none;
                cursor: pointer;
                color: #fff;
                flex: 1;
                text-align: left;
                display: flex;
                align-items: flex-end;
            `,w.querySelector(".elsewhere-custom-branding-icon")&&(w.style.alignItems="center",w.style.gap="8px"),A&&J?(w.classList.add("elsewhere-link-reset"),w.href=we(J),w.style.padding="0",w.style.margin="0"):k&&(w.style.cursor="default");let X=p("div",`
                display: flex;
                gap: 8px;
                align-items: center;
            `),L=ze("elsewhere-search-button","search",`
                display: flex;
                align-items: center;
                gap: 6px;
                background: rgba(255, 255, 255, 0.1);
                color: #fff;
                border: 1px solid rgba(255, 255, 255, 0.2);
                padding: 6px 12px;
                border-radius: 4px;
                font-size: 12px;
                font-weight: 500;
                cursor: pointer;
                transition: all 500ms ease;
                opacity: ${k?"0":"1"};
            `);L.appendChild(document.createTextNode(""));let W=ze("elsewhere-settings-button","settings",`
                display: flex;
                align-items: center;
                justify-content: center;
                background: rgba(255, 255, 255, 0.1);
                color: #fff;
                border: 1px solid rgba(255, 255, 255, 0.2);
                padding: 6px;
                border-radius: 4px;
                cursor: pointer;
                transition: all 500ms ease;
                width: 28px;
                height: 28px;
                opacity: ${k?"0":"1"};
            `);if(W.onclick=()=>$e(),X.append(L,W),f.append(w,X),u.appendChild(f),k&&(u.onmouseenter=()=>{L.style.opacity="1",W.style.opacity="1"},u.onmouseleave=()=>{L.style.opacity="0",W.style.opacity="0"}),x||A)if(g)for(let B of g){u.appendChild(p("div","font-size: 12px; font-weight: 600; color: #aaa; margin: 4px 0 2px;",B.label));let R=p("div","display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 8px;");for(let $ of B.services)R.appendChild(Le($));u.appendChild(R)}else if(A){let B=p("div","display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 12px;");for(let R of b)B.appendChild(Le(R));u.appendChild(B)}else c.defaults.length>0&&u.appendChild(p("div","color: #999; font-size: 13px; margin-bottom: 12px;",l.t("elsewhere_panel_no_configured_services")));let M=document.createElement("div");return M.id="streaming-result-container",u.appendChild(M),L.onclick=()=>{L.disabled=!0,L.replaceChildren();let B=ce("refresh","16px");if(B.style.animation="spin 1s linear infinite",L.append(B,document.createTextNode(" "+l.t("elsewhere_panel_search_button"))),L.style.opacity="0.7",M.replaceChildren(),!document.querySelector("style[data-jellyfin-elsewhere]")){let R=document.createElement("style");R.textContent=`
                    @keyframes spin {
                        0% { transform: rotate(0deg); }
                        100% { transform: rotate(360deg); }
                    }
                `,R.setAttribute("data-jellyfin-elsewhere","true"),document.head.appendChild(R)}qe(t,r,(R,$)=>{if(L.disabled=!1,L.replaceChildren(ce("search","16px"),document.createTextNode("")),L.style.opacity="1",R||!$){M.replaceChildren(p("div","color: #ff6b6b; font-size: 13px; margin-top: 8px;",l.t("elsewhere_panel_error",{error:R??""})));return}let Re=!T()&&V.length>0?V:[C],S=!1,I=[];Re.forEach((D,He)=>{let de=te($,D)?.flatrate??[],oe=F.length>0?de.filter(H=>F.includes(H.provider_name)):de;if(de.length>0&&oe.length>0){S=!0;let H=Ct($,D);H&&((He>0||I.length>0)&&(H.style.marginTop="6px"),M.appendChild(H))}else I.push(D)}),I.length>0&&M.insertBefore(St(I),M.firstChild),!S&&I.length===0&&M.appendChild(p("div","color: #6c757d; font-size: 13px; margin-top: 8px;",l.t("elsewhere_panel_no_services_in_regions")))})},u}function St(e){let t=p("div",`
                margin: 0 0 6px 0;
                padding: 12px;
                border-radius: 8px;
                border: 1px solid rgba(139, 19, 19, 0.6);
                background: rgba(139, 19, 19, 0.3);
                backdrop-filter: blur(10px);
                position: relative;
            `),r=p("div",`
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 0;
            `),s=p("div",`
                font-weight: 600;
                font-size: 14px;
                color: rgb(255, 20, 20);
                flex: 1;
            `,l.t("elsewhere_panel_not_available_in_regions",{regions:at(e.map(re))})),d=We(t);return d.title="Close",r.append(s,d),t.appendChild(r),t}function Ct(e,t){let r=te(e,t);if(!r?.flatrate)return null;let s=r.flatrate.filter(b=>F.length===0||F.includes(b.provider_name));if(s.length===0)return null;let d=p("div",`
                margin: 10px 0 0 0;
                padding: 12px;
                background: rgba(0, 0, 0, 0.3);
                border-radius: 8px;
                border: 1px solid rgba(255, 255, 255, 0.1);
                backdrop-filter: blur(10px);
                position: relative;
            `),u=p("div",`
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 10px;
            `),f=je(l.helpers,r.link||"#",{title:"JustWatch"});f.textContent=l.t("elsewhere_panel_available_in_region",{region:re(t)}),f.style.cssText=`
                font-weight: 600;
                font-size: 14px;
                text-decoration: none;
                cursor: pointer;
                color: #fff;
                flex: 1;
                text-align: left;
            `,r.link&&(f.classList.add("elsewhere-link-reset"),f.href=we(r.link),f.style.padding="0",f.style.margin="0"),u.append(f,We(d)),d.appendChild(u);let x=p("div","display: flex; flex-wrap: wrap; gap: 3px;");for(let b of s)x.appendChild(Le(b));return d.appendChild(x),d}function kt(e,t,r){let s=Q(l.session),d=v,u=()=>s()&&d===v&&r.isConnected;qe(e,t,async(f,x)=>{if(!u())return;if(f||!x){r.appendChild(p("div","font-size: 13px; margin-top: 8px; color: #ff6b6b;",l.t("elsewhere_panel_error",{error:f??""})));return}let b={};if(t==="tv"&&Z&&m)try{let g=await Je(e);if(!u())return;g&&(b=await wt(g,x)||{})}catch(g){console.warn(`${Te} Per-season providers unavailable, using series providers.`,g)}u()&&r.appendChild(Et(x,e,t,b))})}function Ge(e,t,r){let s=document.createElement("div");s.className="streaming-lookup-container",s.style.cssText="margin: 16px 0;",kt(t,r,s);let d=e.querySelector(".itemExternalLinks");d?.parentNode?d.parentNode.insertBefore(s,d.nextSibling):e.appendChild(s)}let he=new Set;function Tt(e){if(!Z||!m)return;let t=e.closest("#itemDetailPage")??document;if(t!==document&&t!==Ne()||t.querySelector(".streaming-lookup-container")||e!==t.querySelector(".detailSectionContent"))return;let r=ve();if(!r||he.has(r))return;he.add(r);let s=Q(l.session),d=v;Je().then(u=>{!s()||d!==v||!u||u.kind!=="season"||!e.isConnected||ve()!==r||t.querySelector(".streaming-lookup-container")||Ge(e,u.tmdbId,"tv")}).catch(()=>{}).finally(()=>he.delete(r))}function xe(){document.querySelectorAll(".detailSectionContent").forEach(e=>{let t=e.closest("#itemDetailPage");if(t&&t!==Ne()||e.querySelector(".streaming-lookup-container"))return;let r=e.querySelector('a[href*="themoviedb.org"]');if(!r){Tt(e);return}let s=r.href.match(/themoviedb\.org\/(movie|tv)\/(\d+)/);!s?.[1]||!s[2]||Ge(e,s[2],s[1])})}ft(),fe(!1),Ue();let Ie=(e,t,r)=>{typeof requestIdleCallback<"u"?requestIdleCallback(e,{timeout:t}):setTimeout(e,r)};Ie(()=>{Fe()},2e3,2e3);let Me=!1,Ke=()=>{Me||(Me=!0,Ie(()=>{xe(),Me=!1},500,100))};l.helpers.createObserver("elsewhere",Ke,document.body,{childList:!0,subtree:!0}),l.helpers.onViewPage(Ke),Ie(()=>xe(),1e3,1e3),console.log("🪼 Jellyfin Enhanced: 🎬 Jellyfin Elsewhere loaded!")};})();
})();
