/**
 * What the session recordings and the autocaptured events of the admin must
 * never carry: credentials (webhook URLs, signing secrets, keys, tokens) and
 * what respondents answered.
 *
 * HOW TO USE IT. Put `PRIVATE` on the element that shows the value, or on one
 * that wraps only private things:
 *
 *   <span className={cn(PRIVATE, 'truncate')}>{webhook.url}</span>
 *
 * Everything inside is then starred in the recording (text, and the attributes
 * that hold words or addresses: `title`, `href`, `src`, `aria-label`, `value`,
 * `data-*`), while its layout still records. A click inside is still an
 * event, with no text and no attributes. Keep the mark tight: headings, labels
 * and buttons next to the value should stay readable. A portal leaves its
 * parent in the DOM, so mark what is inside it.
 *
 * Inputs need no mark to be hidden: every field is starred in recordings. What
 * the member writes to use the product opts out with `REPLAY_READABLE`: the
 * whole chat with Dapti, the builder's canvas and settings, the preview, and
 * their own words in the onboarding. Without it a recording does not say what
 * the person came for. `PRIVATE` wins over it: in the chat, the cards that list
 * responses and the files stay starred. What Dapti says in its own words about
 * a response does read.
 *
 * Unmarked text still goes through a pattern net (emails, web addresses past
 * their host, keys), for what people paste. It is a net, not a reason to leave
 * the mark out. Inside `REPLAY_READABLE` a link of this app keeps its path; one
 * of another site shows its host only, since a private endpoint can look like
 * any page. Fields for an email, a phone or a password are starred there too.
 *
 * `replay-privacy.surfaces.spec.ts` fails when a credential field is drawn
 * without the mark. It goes by names, so it cannot know every answer: a new
 * place that shows answers needs the mark from whoever writes it.
 */

/**
 * The mark. The class is the vendor's own: its autocapture already sends no
 * text and no attributes for an element inside it. The recorder does not know
 * it, so the functions below teach it.
 */
export const PRIVATE = 'ph-sensitive';

/** Spread on a wrapper (or a field) that stays readable in recordings: `<div {...REPLAY_READABLE}>`. */
export const REPLAY_READABLE = { 'data-replay-readable': '' } as const;

/**
 * The browser half, as source: the analytics loader is an inline script, so
 * there is no module to import there. ES5, no comments and no template
 * literals inside; `replay-privacy.spec.ts` runs it.
 *
 *  - `text`, `input`, `attr`: the recorder's three masks.
 *  - `address`: hides the values of the query params that carry an answer, a
 *    search or a credential. The submissions filters live in the address bar,
 *    and a signed file address carries the name of the uploaded file.
 *  - `request`: the same for a request the recorder lists. One to another site
 *    keeps no query at all: we do not know what its params hold.
 *  - `event`: the same for every event as it leaves, plus the words and
 *    attributes autocapture read from unmarked elements.
 *
 * A callback that cannot tell where its value sits stars it.
 */
export const REPLAY_PRIVACY_JS =
  `(function(){` +
  `var P='.${PRIVATE}',R='[data-replay-readable]';` +
  // Attributes that can hold a value. The rest (class, style, id, svg paths) is layout.
  `var A=/^(value|href|xlink:href|src|srcset|rr_src|srcdoc|title|alt|placeholder|label|name|content|action|download|cite|poster|aria-(label|description|valuetext|placeholder|roledescription)|data-.+)$/i;` +
  `var Q=/([?&#](?:f\\.[^=&#]*|f%2e[^=&#]*|answers|search|q|code|state|email|phone|token|access_token|refresh_token|key|api_?key|secret|password|sig|signature|x-amz-[a-z-]+|response-content-disposition)=)[^&#\\s"']*/gi;` +
  `var M=/[^\\s@<>"'=:\\/]{1,64}(?:@|%40)[^\\s@<>"'=:\\/]{1,200}\\.[a-z]{2,}/gi;` +
  `var K=/\\b(?:sk|pk|rk|pat|phx|whsec|dforms|xox[a-z]|gh[a-z]|github_pat|shpat|eyJ)[-_A-Za-z0-9][-_.A-Za-z0-9]{7,}/g;` +
  `var T=/[A-Za-z0-9_-]{20,}/g;` +
  `var W=/(https?:\\/\\/[^\\/\\s"'<>?#]+)([\\/?#][^\\s"'<>]+)/gi;` +
  `function star(s){return String(s).replace(/\\S/g,'*')}` +
  `function address(s){return String(s).replace(Q,'$1***')}` +
  `function request(s){s=address(s);return /^https?:/i.test(s)&&(s+'/').indexOf(location.origin+'/')!==0?s.replace(/[?#].*$/,'?***'):s}` +
  `function light(s){return address(s).replace(M,star).replace(K,star)}` +
  // A link to another site keeps its path, so a click on the docs still says which page, unless it reads as a webhook or holds a key. Our own admin paths keep their ids (the recorder makes every href absolute).
  `function keys(s){return s.replace(T,function(m){return /\\d/.test(m)&&/[a-z]/i.test(m)?star(m):m})}` +
  `function link(s){return light(String(s).replace(W,function(m,a,b){return a+(/hook/i.test(m)?star(b):a===location.origin&&/^\\/admin\\b/.test(b)?b:keys(b))}))}` +
  `function words(s){return keys(address(String(s).replace(W,function(m,a,b){return a+star(b)})).replace(M,star).replace(K,star))}` +
  `function has(e,q){return !e||!e.closest||!!e.closest(q)}` +
  // Inside the readable mark: another site's address may be a webhook with no sign of it, so only its host shows.
  `function near(s){return light(String(s).replace(W,function(m,a,b){return a+(a===location.origin?(/^\\/admin\\b/.test(b)?b:keys(b)):star(b))}))}` +
  `function said(s){return keys(near(s))}` +
  // A field is read at every keystroke: an email is starred from its @ on, before it is whole.
  `function typed(s){return said(String(s).replace(/[^\\s@]+@\\S*/g,star))}` +
  `function text(s,e){return has(e,P)?star(s):has(e,R)?said(s):words(s)}` +
  `function input(s,e){return !e||!e.closest||/^(password|email|tel)$/.test(e.type)||has(e,P)||!has(e,R)?star(s):typed(s)}` +
  `function attr(n,v,e){if(!A.test(n))return v;if(has(e,P))return star(v);if(/^data:/i.test(v))return v;` +
  `var r=has(e,R);if(n==='href'&&/^a$/i.test(e.tagName))return r?near(v):link(v);` +
  `return /^(href|xlink:href|src|srcset|rr_src|action|poster|cite|content|name|data-.+)$/i.test(n)?light(v):r?said(v):words(v)}` +
  // `$elements_chain` is one string: its words are scrubbed in full, the rest lightly, so selectors still match.
  // `L` is `near` for an event from inside the readable mark, which its elements carry as an attribute.
  `var L=link;` +
  `function chain(s){return L(s.replace(/((?:text|attr__(?:title|alt|placeholder|value|aria-label))=")((?:[^"\\\\]|\\\\.)*)/g,function(m,a,b){return a+words(b)}))}` +
  `function walk(v,k,d){if(typeof v==='string'){` +
  `if(k==='$elements_chain')return chain(v);` +
  `if(k==='$el_text'||/^attr__(title|alt|placeholder|value|aria-label)$/.test(k)||/^\\$exception/.test(k))return words(v);` +
  `return k.indexOf('attr__')===0||k==='$external_click_url'?L(v):address(v)}` +
  `if(!v||typeof v!=='object'||d>8)return v;` +
  `if(Array.isArray(v))return v.map(function(x){return walk(x,k,d+1)});` +
  `if(Object.prototype.toString.call(v)!=='[object Object]')return v;` +
  `var o={};Object.keys(v).forEach(function(x){o[address(x)]=walk(v[x],/^\\$exception/.test(k)?k:x,d+1)});return o}` +
  // The recorder's own event is compressed by now and was masked node by node.
  `function event(e){if(e&&e.event!=='$snapshot'){var q=e.properties||{};L=/data-replay-readable/.test(JSON.stringify([q.$elements,q.$elements_chain]))?near:link;['properties','$set','$set_once'].forEach(function(k){if(e[k])e[k]=walk(e[k],k,0)})}return e}` +
  `return{text:text,input:input,attr:attr,address:address,request:request,event:event}})()`;

/**
 * The recorder's options, as source, over a `p` that holds the functions
 * above. Set here they win over the analytics project's own settings, so the
 * masking does not depend on a switch in someone's dashboard.
 *
 *  - `maskTextSelector:'*'` sends every text through `text`, which decides.
 *  - Headers and bodies of requests stay out: they hold the responses as JSON.
 *  - `captureJsonLd` would read markup past the masks; `maskAllElementAttributes`
 *    would switch `maskAttributeFn` off.
 */
export const REPLAY_OPTIONS_JS =
  `{maskAllInputs:true,maskInputFn:p.input,maskTextSelector:'*',maskTextFn:p.text,` +
  `maskAllElementAttributes:false,maskAttributeFn:p.attr,captureJsonLd:false,recordHeaders:false,recordBody:false,` +
  `maskCapturedNetworkRequestFn:function(r){if(r&&r.name)r.name=p.request(r.name);return r}}`;
