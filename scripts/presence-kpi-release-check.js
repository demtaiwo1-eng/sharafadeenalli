const base = String(process.env.CAMPTECH_API_BASE_URL || "https://camptech-oyo-api.onrender.com").replace(/\/$/, "");
const token = String(process.env.CAMPTECH_ADMIN_API_TOKEN || process.env.ADMIN_API_TOKEN || "");
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS || 30000);

async function get(path, withAuth = false) {
  const response = await fetch(base + path, {
    headers: withAuth && token ? { Authorization: "Bearer " + token } : {},
    signal: AbortSignal.timeout(timeoutMs)
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body };
}

async function post(path, payload) {
  const response = await fetch(base + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs)
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, body };
}

(async () => {
  const health = await get("/health");
  if (health.status !== 200) throw new Error("Health check failed: HTTP " + health.status);
  console.log("PASS API health: HTTP 200");
  console.log("Automatic rule pack: subject-scoped 30-day activity sample");

  if (!token) {
    const protectedCheck = await get("/v1/admin/presence/score");
    if (protectedCheck.status !== 401) {
      throw new Error("Protected KPI endpoint should reject unauthenticated access; got HTTP " + protectedCheck.status);
    }
    console.log("PASS KPI access control: unauthenticated request rejected (HTTP 401)");
    console.log("Authenticated evidence checks skipped; configure CAMPTECH_ADMIN_API_TOKEN to enable them.");
    return;
  }

  for (const criterionKey of ["verified_public_updates", "source_attribution", "public_activity_evidence"]) {
    let evaluation;
    for (let attempt = 1; attempt <= 40; attempt++) {
      try {
        evaluation = await post("/v1/admin/presence/from-editorial", {
          criterionKey,
          submittedBy: "CampTech scheduled automatic evaluator"
        });
        if (![404, 502, 503].includes(evaluation.status)) break;
      } catch (error) {
        console.log("API temporarily unavailable during deployment:", error.message);
      }
      console.log("Waiting for Render deployment before checking", criterionKey, "(attempt", attempt, "of 40)");
      await new Promise(resolve => setTimeout(resolve, 15000));
    }
    if (evaluation.status === 409 && evaluation.body.error === "no_recent_public_sample") {
      console.log("NOT VERIFIED:", criterionKey, "— no recent sample is available");
      continue;
    }
    if (evaluation.status !== 201) {
      throw new Error("Automatic evaluation failed for " + criterionKey + ": HTTP " + evaluation.status + " " + (evaluation.body.error || ""));
    }
    console.log(evaluation.body.evidence.verificationStatus.toUpperCase() + ":", criterionKey,
      evaluation.body.sample.numerator + "/" + evaluation.body.sample.denominator);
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
