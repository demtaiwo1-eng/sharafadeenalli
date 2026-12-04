const base = String(process.env.CAMPTECH_API_BASE_URL || "https://camptech-oyo-api.onrender.com").replace(/\/$/, "");
const token = String(process.env.CAMPTECH_ADMIN_API_TOKEN || process.env.ADMIN_API_TOKEN || "");
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS || 15000);

async function get(path, withAuth = false) {
  const response = await fetch(base + path, {
    headers: withAuth && token ? { Authorization: "Bearer " + token } : {},
    signal: AbortSignal.timeout(timeoutMs)
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body };
}

(async () => {
  const health = await get("/health");
  if (health.status !== 200) throw new Error("Health check failed: HTTP " + health.status);
  console.log("PASS API health: HTTP 200");

  if (!token) {
    const protectedCheck = await get("/v1/admin/presence/score");
    if (protectedCheck.status !== 401) {
      throw new Error("Protected KPI endpoint should reject unauthenticated access; got HTTP " + protectedCheck.status);
    }
    console.log("PASS KPI access control: unauthenticated request rejected (HTTP 401)");
    console.log("Authenticated evidence checks skipped; configure CAMPTECH_ADMIN_API_TOKEN to enable them.");
    return;
  }

  const [score, criteria, evidence] = await Promise.all([
    get("/v1/admin/presence/score", true),
    get("/v1/admin/presence/criteria", true),
    get("/v1/admin/presence/evidence", true)
  ]);
  for (const [name, result] of [["score", score], ["criteria", criteria], ["evidence", evidence]]) {
    if (result.status !== 200) throw new Error(name + " endpoint failed: HTTP " + result.status);
  }
  if (!Array.isArray(criteria.body.items) || criteria.body.items.length !== 19) {
    throw new Error("Expected exactly 19 KPI criteria");
  }
  const totalWeight = criteria.body.items.reduce((sum, item) => sum + Number(item.points), 0);
  if (Math.round(totalWeight * 100) !== 10000) throw new Error("KPI criterion weights do not total 100");
  const scoredEvidence = (score.body.components || []).flatMap(component => component.criteria || [])
    .map(item => item.evidence).filter(Boolean);
  if (scoredEvidence.some(item => item.verificationStatus !== "auto_pass")) {
    throw new Error("Score contains evidence that is not automatic PASS");
  }
  console.log("PASS authenticated KPI API: score, evidence, 19 criteria and 100-point weights");
  console.log("Live score:", score.body.score + "/100; coverage:", score.body.evidenceCoverage + "%");
  console.log("Evidence rows:", (evidence.body.items || []).length, "· score evidence rows:", scoredEvidence.length);
})().catch(error => {
  console.error("FAIL presence KPI release smoke:", error.message);
  process.exitCode = 1;
});
