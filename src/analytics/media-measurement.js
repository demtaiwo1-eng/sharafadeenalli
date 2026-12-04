/**
 * Descriptive media/public-discourse measurements.
 *
 * These are coverage and content indicators, NOT a candidate/party score,
 * public-opinion estimate, electoral forecast, or campaign-effectiveness rating.
 */
function safeShare(count, total) {
  return total > 0 ? Number((count / total).toFixed(4)) : null;
}
function hhi(counts) {
  const total = counts.reduce((sum, value) => sum + value, 0);
  if (!total) return null;
  return Number(counts.reduce((sum, value) => sum + (value / total) ** 2, 0).toFixed(4));
}
function normalizedEntropy(counts) {
  const total = counts.reduce((sum, value) => sum + value, 0);
  const nonZero = counts.filter(value => value > 0);
  if (nonZero.length < 2 || total <= 0) return nonZero.length ? 0 : null;
  const entropy = -nonZero.reduce((sum, value) => {
    const p = value / total;
    return sum + p * Math.log(p);
  }, 0);
  return Number((entropy / Math.log(nonZero.length)).toFixed(4));
}
function normalizeStory(text) {
  return String(text || "")
    .toLocaleLowerCase("en-NG")
    .replace(/https?:\\/\\/\\S+/g, " ")
    .replace(/[^\\p{L}\\p{N} ]/gu, " ")
    .replace(/\\s+/g, " ")
    .trim()
    .split(" ")
    .filter(word => word.length > 2)
    .slice(0, 24)
    .sort()
    .join(" ");
}
function buildMediaMeasurements(posts = [], options = {}) {
  const now = new Date(options.now || Date.now()).getTime();
  const valid = posts.filter(post => post && (post.text || post.title || post.url));
  const sources = new Map();
  const platforms = new Map();
  const topics = new Map();
  let dated = 0, recent7 = 0, oyoNamed = 0, sourceLinked = 0;
  const stories = new Map();

  for (const post of valid) {
    const source = String(post.source || post.domain || post.platform || "unknown").toLowerCase();
    const platform = String(post.platform || "unknown").toLowerCase();
    sources.set(source, (sources.get(source) || 0) + 1);
    platforms.set(platform, (platforms.get(platform) || 0) + 1);

    const date = Date.parse(post.publishedAt || post.published_at || "");
    if (Number.isFinite(date)) {
      dated++;
      if (date <= now && date >= now - 7 * 86400000) recent7++;
    }
    if (post.geography === "oyo_named" || (Array.isArray(post.geographicEvidence) && post.geographicEvidence.length)) oyoNamed++;
    if (post.url || post.post_url) sourceLinked++;

    const labels = Array.isArray(post.issues) ? post.issues.map(x => typeof x === "string" ? x : x.label || x.key) : [];
    for (const label of new Set(labels.filter(Boolean))) topics.set(label, (topics.get(label) || 0) + 1);

    const storyKey = normalizeStory(post.title || post.text || post.content);
    if (storyKey.length >= 18) {
      if (!stories.has(storyKey)) stories.set(storyKey, new Set());
      stories.get(storyKey).add(source);
    }
  }

  const sourceRows = [...sources].map(([label, count]) => ({ label, count })).sort((a,b) => b.count-a.count);
  const platformRows = [...platforms].map(([label, count]) => ({ label, count })).sort((a,b) => b.count-a.count);
  const topicRows = [...topics].map(([label, count]) => ({ label, count })).sort((a,b) => b.count-a.count);
  const sourceCounts = sourceRows.map(row => row.count);
  const platformCounts = platformRows.map(row => row.count);
  const topicCounts = topicRows.map(row => row.count);
  const crossSourceStories = [...stories.values()].filter(group => group.size > 1).length;

  return {
    sample: {
      records: valid.length,
      datedRecords: dated,
      distinctSources: sourceRows.length,
      distinctPlatforms: platformRows.length,
      approximateStoryClusters: stories.size
    },
    indicators: {
      sourceConcentrationHHI: hhi(sourceCounts),
      platformConcentrationHHI: hhi(platformCounts),
      topicConcentrationHHI: hhi(topicCounts),
      sourceDiversityNormalizedEntropy: normalizedEntropy(sourceCounts),
      platformDiversityNormalizedEntropy: normalizedEntropy(platformCounts),
      dateCompletenessPct: safeShare(dated, valid.length) === null ? null : Number((safeShare(dated, valid.length) * 100).toFixed(1)),
      sourceLinkCompletenessPct: safeShare(sourceLinked, valid.length) === null ? null : Number((safeShare(sourceLinked, valid.length) * 100).toFixed(1)),
      explicitOyoGeographicEvidencePct: safeShare(oyoNamed, valid.length) === null ? null : Number((safeShare(oyoNamed, valid.length) * 100).toFixed(1)),
      last7DaysSharePct: safeShare(recent7, valid.length) === null ? null : Number((safeShare(recent7, valid.length) * 100).toFixed(1)),
      crossSourceStorySharePct: stories.size ? Number((crossSourceStories / stories.size * 100).toFixed(1)) : null
    },
    breakdowns: {
      sources: sourceRows.slice(0, 15),
      platforms: platformRows,
      topics: topicRows.slice(0, 12)
    },
    interpretation: [
      "HHI is source/topic concentration, not quality, support, approval or political strength. Lower values indicate a more distributed sample.",
      "Normalized entropy describes diversity within the observed sample only; it does not correct for missing platforms or unequal access.",
      "Cross-source story matching is a rough text-normalization proxy, not a validated Context-Aware Media Presence Index (CMPI) implementation.",
      "Social media records are not a probability sample and must not be treated as representative public opinion.",
      "No individual political opinions, voter preferences, electability or campaign-effectiveness scores are inferred."
    ],
    generatedAt: new Date(now).toISOString()
  };
}
module.exports = { buildMediaMeasurements, hhi, normalizedEntropy };
