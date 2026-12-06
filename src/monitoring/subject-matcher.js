"use strict";

const FIRST_NAME_VARIANTS = [
  "sarafadeen", "sharafadeen", "sarafadin", "sharafadin",
  "sarafadeem", "sharafadeem", "sarafadin", "sharafadin", "sarafad", "sharafa"
];
const SURNAME_VARIANTS = ["alli", "ali", "ally", "allli", "alii"];
const TITLE_TERMS = new Set(["senator", "sen", "distinguished", "hon", "honourable"]);
const OYO_TERMS = new Set([
  "oyo", "ibadan", "ogbomosho", "ogbomoso", "iseyin", "saki",
  "ibarapa", "akinyele", "egbeda", "oluyole", "lagelu", "afijio",
  "atiba", "atisbo", "irepo", "orelope", "ido", "iwajowa", "kajola",
  "itesiwaju", "irepo", "oriire", "surulere", "onaara", "ogooluwa", "atiba"
]);

function normalize(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en-NG").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
function tokens(value) {
  return normalize(value).split(/\s+/u).filter(Boolean);
}
function editDistance(a, b, cutoff = 2) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > cutoff) return cutoff + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const value = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      current[j] = value;
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > cutoff) return cutoff + 1;
    previous = current;
  }
  return previous[b.length];
}
function firstNameMatch(token) {
  if (FIRST_NAME_VARIANTS.includes(token)) return { matched: true, distance: 0, variant: token };
  for (const variant of FIRST_NAME_VARIANTS) {
    const cutoff = variant.length >= 9 ? 2 : 1;
    const distance = editDistance(token, variant, cutoff);
    if (distance <= cutoff) return { matched: true, distance, variant };
  }
  return { matched: false, distance: 99, variant: null };
}
function generateSearchQueries() {
  const combined = FIRST_NAME_VARIANTS.flatMap(first => SURNAME_VARIANTS.map(last => '"' + first + " " + last + '"'));
  const firstNames = [...new Set(FIRST_NAME_VARIANTS)];
  const publicHashtags = [
    "#sarafadeen", "#sarafadeenalli", "#sharafadeen", "#sharafadeenalli",
    "#oyo", "#sarafadeen #oyo", "#sarafadeenalli #oyo",
    "#sharafadeen #oyo", "#sharafadeenalli #oyo", "#alli #oyo"
  ];
  return [...new Set([...combined, ...firstNames, ...SURNAME_VARIANTS, '"senator alli"', '"senator ali"', ...publicHashtags])];
}
function matchSubject(text, context = "") {
  const content = String(text || "");
  const candidateTag=content.match(/(^|[^\p{L}\p{N}_])#(sarafadeen|sharafadeen)(alli)?(?![\p{L}\p{N}_])/iu);
  if(candidateTag)return {
    matched:true,confidence:0.96,matchType:"candidate_hashtag",
    firstNameVariant:candidateTag[2].toLowerCase(),
    surname:candidateTag[3]?"alli":null
  };
  const allTokens = tokens(content + " " + context);
  const firstHits = [];
  const surnameHits = [];
  for (let i = 0; i < allTokens.length; i++) {
    const hit = firstNameMatch(allTokens[i]);
    if (hit.matched) firstHits.push({ index: i, ...hit });
    if (SURNAME_VARIANTS.includes(allTokens[i]) || editDistance(allTokens[i], "alli", 1) <= 1) surnameHits.push({ index: i, token: allTokens[i] });
  }
  const oyoContext = allTokens.some(token => OYO_TERMS.has(token));
  const titleContext = allTokens.some(token => TITLE_TERMS.has(token));
  let best = null;
  for (const first of firstHits) {
    const surname = surnameHits.find(hit => Math.abs(hit.index - first.index) <= 4);
    if (surname) {
      const score = first.distance === 0 ? 1 : 0.94;
      const result = { matched: true, confidence: score, matchType: "full_name_or_close_spelling", firstNameVariant: first.variant, firstNameDistance: first.distance, surname: surname.token };
      if (!best || result.confidence > best.confidence) best = result;
    }
  }
  if (best) return best;
  if (firstHits.length && (oyoContext || titleContext)) {
    const first = firstHits[0];
    return { matched: true, confidence: first.distance === 0 ? 0.82 : 0.74, matchType: "first_name_plus_context", firstNameVariant: first.variant, firstNameDistance: first.distance, context: oyoContext ? "Oyo" : "public_office_title" };
  }
  if (firstHits.length) {
    const first = firstHits[0];
    return { matched: true, confidence: first.distance === 0 ? 0.62 : 0.54, matchType: "first_name_candidate", firstNameVariant: first.variant, firstNameDistance: first.distance, context: "needs_review" };
  }
  if (surnameHits.length && oyoContext && titleContext) {
    return { matched: true, confidence: 0.58, matchType: "surname_plus_Oyo_and_title", surname: surnameHits[0].token, context: "needs_review" };
  }
  return { matched: false, confidence: 0, matchType: "no_name_match" };
}

function matchOyoPublicDiscourse(text, context = "") {
  const content=String(text||"")+" "+String(context||"");
  const oyoTag=/(^|[^\p{L}\p{N}_])#oyo(?![\p{L}\p{N}_])/iu.test(content);
  const alliTag=/(^|[^\p{L}\p{N}_])#alli(?![\p{L}\p{N}_])/iu.test(content);
  if(oyoTag&&alliTag)return {matched:true,confidence:0.82,matchType:"alli_oyo_hashtag_pair",scopeType:"oyo_public_discourse",oyoTerm:"#alli #oyo"};
  const explicitOyoState=/\bOyo\s+(?:State|Govt|Government|20\d{2})\b/i.test(content);
  const explicitOyoPlace=/\b(?:Oyo(?:\s+State)?|Ogbomosho|Ogbomoso|Iseyin|Saki|Ibarapa|Oke[-\s]Ogun|Akinyele|Egbeda|Oluyole|Lagelu|Afijio|Atiba|Atisbo|Irepo|Orelope|Ori\s+Ire|Ona\s+Ara)\b/i.test(content);
  const roadNameOnly=/\bLagos[-\s]+Ibadan\s+Expressway\b/i.test(content)&&!explicitOyoPlace;
  if(roadNameOnly)return {matched:false,confidence:0,matchType:"road_name_only",scopeType:null};
  const localTokens=tokens(content);
  const place=localTokens.find(token=>token!=="oyo"&&OYO_TERMS.has(token));
  if(oyoTag&&(place||explicitOyoState))return {matched:true,confidence:0.88,matchType:"oyo_hashtag_with_context",scopeType:"oyo_public_discourse",oyoTerm:"#oyo"};
  if(explicitOyoState)return {matched:true,confidence:0.86,matchType:"explicit_oyo_state_reference",scopeType:"oyo_public_discourse",oyoTerm:"Oyo State"};
  if(place)return {matched:true,confidence:0.78,matchType:"oyo_geographic_context",scopeType:"oyo_public_discourse",oyoTerm:place};
  return {matched:false,confidence:0,matchType:"insufficient_oyo_context",scopeType:null};
}
function matchMonitoringScope(text, context = "") {
  const subject=matchSubject(text,context);
  if(subject.matched&&subject.confidence>=0.78)return {...subject,scopeType:"candidate"};
  const oyo=matchOyoPublicDiscourse(text,context);
  if(oyo.matched)return oyo;
  return {matched:false,confidence:0,matchType:"no_relevant_scope",scopeType:null};
}
module.exports = { FIRST_NAME_VARIANTS, SURNAME_VARIANTS, generateSearchQueries, matchSubject, matchOyoPublicDiscourse, matchMonitoringScope, editDistance, normalize };
