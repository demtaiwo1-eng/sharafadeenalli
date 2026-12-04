const OYO_PLACES = /\b(oyo state|ibadan|ogbomoso|ogbomoso|oyo town|saki|iwo|epe|ibarapa|oke[- ]ogun|oyo north|oyo south|oyo central|oluyole|ibadan north|ibadan south|ibadan north[- ]east|ibadan north[- ]west|ibadan south[- ]east|ibadan south[- ]west|afijio|aki(n|n)yele|egbeda|lagelu|ona[- ]ara|irepo|irewole|itesiwaju|kajola|ogbomosho)\b/i;
const SUBJECT = /\b(sarafadeen|sharafadeen|alli|ali)\b/i;

function evidenceReadiness(post, decision = null) {
  const text = String(post.post_text || "");
  const source = (() => {
    try { const url = new URL(String(post.post_url || "")); return ["https:", "http:"].includes(url.protocol) && Boolean(url.hostname); }
    catch { return false; }
  })();
  const published = Boolean(post.published_at && !Number.isNaN(Date.parse(post.published_at)));
  const length = text.trim().length;
  const local = OYO_PLACES.test(text);
  const subject = SUBJECT.test(text);
  const checks = {
    sourceTraceability: { score: source ? 30 : 0, max: 30, passed: source },
    dateCompleteness: { score: published ? 15 : 0, max: 15, passed: published },
    textCompleteness: { score: length >= 160 ? 20 : length >= 60 ? 12 : length >= 20 ? 5 : 0, max: 20, passed: length >= 60 },
    geographicContext: { score: local ? 20 : 0, max: 20, passed: local },
    subjectContext: { score: subject ? 15 : 0, max: 15, passed: subject }
  };
  const score = Object.values(checks).reduce((sum, item) => sum + item.score, 0);
  return { score, checks, decision: decision || "unreviewed", label: score >= 80 ? "strong evidence completeness" : score >= 55 ? "needs human fact-check" : "incomplete evidence" };
}

function validIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function createEditorialRouter({ express, pool }) {
  const router = express.Router();
  function requireDatabase(req, res) {
    if (!pool) { res.status(503).json({ error: "database_not_configured" }); return false; }
    return true;
  }

  router.get("/queue", async (req, res, next) => {
    if (!requireDatabase(req, res)) return;
    try {
      const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 40, 1), 100);
      const result = await pool.query(
        "SELECT p.id, p.platform, p.external_id AS \"externalId\", p.post_url AS \"sourceUrl\", p.author_handle AS \"authorHandle\", p.post_text AS \"text\", p.published_at AS \"publishedAt\", p.ingested_at AS \"ingestedAt\", p.verification_status AS \"verificationStatus\", latest.decision AS \"reviewDecision\", latest.selected_for_promotion AS \"selectedForPromotion\", latest.evidence_notes AS \"evidenceNotes\", latest.correction_notes AS \"correctionNotes\", latest.reviewed_at AS \"reviewedAt\" FROM social_posts p LEFT JOIN LATERAL (SELECT decision, selected_for_promotion, evidence_notes, correction_notes, reviewed_at FROM editorial_review_history h WHERE h.post_id=p.id ORDER BY h.reviewed_at DESC, h.id DESC LIMIT 1) latest ON TRUE WHERE p.verification_status <> 'excluded' ORDER BY p.published_at DESC NULLS LAST, p.ingested_at DESC LIMIT $1",
        [limit]
      );
      const items = result.rows.map(row => {
        const quality = evidenceReadiness({ post_text: row.text, post_url: row.sourceUrl, published_at: row.publishedAt }, row.reviewDecision || "unreviewed");
        return { ...row, evidenceReadiness: quality };
      }).sort((a, b) => b.evidenceReadiness.score - a.evidenceReadiness.score || new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
      res.set("Cache-Control", "no-store");
      res.json({ items, generatedAt: new Date().toISOString(), methodology: "Evidence completeness only: source traceability, publication date, text completeness, Oyo geographic context and subject context. Scores do not estimate popularity, political support or persuasion." });
    } catch (error) { next(error); }
  });

  router.post("/posts/:id/review", async (req, res, next) => {
    if (!requireDatabase(req, res)) return;
    const { decision, evidenceNotes, correctionNotes, selectedForPromotion } = req.body || {};
    const allowed = new Set(["verified", "needs_revision", "excluded"]);
    const evidence = String(evidenceNotes || "").trim().slice(0, 3000);
    const correction = String(correctionNotes || "").trim().slice(0, 3000);
    const selected = selectedForPromotion === true;
    if (!allowed.has(decision) || evidence.length < 12 || (selected && decision !== "verified")) {
      return res.status(400).json({ error: "valid_review_decision_and_evidence_notes_required", note: "Selection requires a verified decision and evidence notes." });
    }
    try {
      const post = await pool.query("SELECT id FROM social_posts WHERE id=$1", [req.params.id]);
      if (!post.rowCount) return res.status(404).json({ error: "post_not_found" });
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "INSERT INTO editorial_review_history (post_id, decision, selected_for_promotion, evidence_notes, correction_notes, reviewer_label) VALUES ($1,$2,$3,$4,$5,$6)",
          [req.params.id, decision, selected, evidence, correction || null, String(req.body?.reviewerLabel || "CampTech reviewer").slice(0,120)]
        );
        const verification = decision === "excluded" ? "excluded" : decision === "verified" ? "reviewed" : "unreviewed";
        await client.query("UPDATE social_posts SET verification_status=$2 WHERE id=$1", [req.params.id, verification]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally { client.release(); }
      res.status(201).json({ saved: true, postId: req.params.id, decision, selectedForPromotion: selected });
    } catch (error) { next(error); }
  });

  router.get("/programmes", async (req, res, next) => {
    if (!requireDatabase(req, res)) return;
    try {
      const result = await pool.query(
        "SELECT pr.id, pr.post_id AS \"postId\", pr.title, pr.status, pr.starts_on AS \"startsOn\", pr.ends_on AS \"endsOn\", pr.approved_budget AS \"approvedBudget\", pr.currency, pr.external_ad_reference AS \"externalAdReference\", pr.ad_authorization_confirmed AS \"adAuthorizationConfirmed\", pr.disclaimer_confirmed AS \"disclaimerConfirmed\", pr.policy_reviewed AS \"policyReviewed\", pr.created_at AS \"createdAt\", p.platform, p.post_url AS \"sourceUrl\", LEFT(p.post_text, 280) AS \"postExcerpt\", COALESCE(m.spend,0)::numeric(14,2) AS \"totalSpend\", COALESCE(m.reach,0)::bigint AS reach, COALESCE(m.impressions,0)::bigint AS impressions, COALESCE(m.clicks,0)::bigint AS clicks, COALESCE(m.interactions,0)::bigint AS interactions FROM promotion_programmes pr JOIN social_posts p ON p.id=pr.post_id LEFT JOIN LATERAL (SELECT SUM(spend) AS spend, SUM(reach) AS reach, SUM(impressions) AS impressions, SUM(clicks) AS clicks, SUM(interactions) AS interactions FROM promotion_daily_metrics WHERE programme_id=pr.id) m ON TRUE ORDER BY pr.created_at DESC LIMIT 100"
      );
      res.set("Cache-Control", "no-store");
      res.json({ programmes: result.rows, generatedAt: new Date().toISOString() });
    } catch (error) { next(error); }
  });

  router.post("/programmes", async (req, res, next) => {
    if (!requireDatabase(req, res)) return;
    const postId = String(req.body?.postId || "");
    const title = String(req.body?.title || "").trim().slice(0, 180);
    const startsOn = String(req.body?.startsOn || "");
    const budget = Number(req.body?.approvedBudget);
    const currency = String(req.body?.currency || "NGN").toUpperCase();
    const reviewer = String(req.body?.approvedBy || "CampTech administrator").trim().slice(0,120);
    const adAuthorization = req.body?.adAuthorizationConfirmed === true;
    const disclaimer = req.body?.disclaimerConfirmed === true;
    const policy = req.body?.policyReviewed === true;
    if (!postId || !title || !validIsoDate(startsOn) || !Number.isFinite(budget) || budget <= 0 || budget > 100000000000 || !/^[A-Z]{3}$/.test(currency)) {
      return res.status(400).json({ error: "valid_post_title_start_date_budget_and_iso_currency_required" });
    }
    if (!adAuthorization || !disclaimer || !policy) {
      return res.status(400).json({ error: "human_compliance_approval_required", note: "Confirm platform authorisation, required disclosure and policy review before recording a live promotion plan." });
    }
    try {
      const selected = await pool.query(
        "SELECT h.decision, h.selected_for_promotion FROM editorial_review_history h WHERE h.post_id=$1 ORDER BY h.reviewed_at DESC,h.id DESC LIMIT 1",
        [postId]
      );
      if (!selected.rowCount || selected.rows[0].decision !== "verified" || !selected.rows[0].selected_for_promotion) {
        return res.status(409).json({ error: "verified_selected_post_required" });
      }
      const endDate = new Date(Date.parse(startsOn + "T00:00:00.000Z") + 13 * 86400000).toISOString().slice(0,10);
      const inserted = await pool.query(
        "INSERT INTO promotion_programmes (post_id,title,status,starts_on,ends_on,approved_budget,currency,approved_by,ad_authorization_confirmed,disclaimer_confirmed,policy_reviewed) VALUES ($1,$2,'planned',$3,$4,$5,$6,$7,TRUE,TRUE,TRUE) RETURNING id,post_id AS \"postId\",title,status,starts_on AS \"startsOn\",ends_on AS \"endsOn\",approved_budget AS \"approvedBudget\",currency",
        [postId,title,startsOn,endDate,budget,currency,reviewer]
      );
      res.status(201).json({ programme: inserted.rows[0], note: "Tracking record created only. Create and authorise any ad manually in Meta; CampTech does not launch or target ads." });
    } catch (error) { next(error); }
  });

  router.patch("/programmes/:id/status", async (req, res, next) => {
    if (!requireDatabase(req, res)) return;
    const status = String(req.body?.status || "");
    const external = String(req.body?.externalAdReference || "").trim().slice(0,180);
    if (!["planned","live","paused","completed"].includes(status)) return res.status(400).json({ error: "invalid_programme_status" });
    if (status === "live" && external.length < 3) return res.status(400).json({ error: "external_ad_reference_required_for_live_status" });
    try {
      const updated = await pool.query(
        "UPDATE promotion_programmes SET status=$2,external_ad_reference=CASE WHEN $2='live' THEN $3 ELSE external_ad_reference END,updated_at=NOW() WHERE id=$1 RETURNING id,status,external_ad_reference AS \"externalAdReference\"",
        [req.params.id,status,external || null]
      );
      if (!updated.rowCount) return res.status(404).json({ error: "programme_not_found" });
      res.json({ programme: updated.rows[0] });
    } catch (error) { next(error); }
  });

  router.post("/programmes/:id/metrics", async (req, res, next) => {
    if (!requireDatabase(req, res)) return;
    const date = String(req.body?.metricDate || "");
    const values = ["reach","impressions","clicks","interactions"].map(key => Number(req.body?.[key] ?? 0));
    const spend = Number(req.body?.spend ?? 0);
    if (!validIsoDate(date) || values.some(value => !Number.isSafeInteger(value) || value < 0) || !Number.isFinite(spend) || spend < 0 || spend > 100000000000) {
      return res.status(400).json({ error: "valid_metric_date_and_non_negative_metrics_required" });
    }
    try {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const programme = await client.query("SELECT id,approved_budget,starts_on,ends_on FROM promotion_programmes WHERE id=$1 FOR UPDATE", [req.params.id]);
        if (!programme.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ error: "programme_not_found" }); }
        const row = programme.rows[0];
        if (date < String(row.starts_on).slice(0,10) || date > String(row.ends_on).slice(0,10)) {
          await client.query("ROLLBACK");
          return res.status(400).json({ error: "metric_date_outside_14_day_window" });
        }
        const previous = await client.query("SELECT COALESCE(SUM(spend),0)::numeric AS total FROM promotion_daily_metrics WHERE programme_id=$1 AND metric_date<>$2", [req.params.id,date]);
        const total = Number(previous.rows[0].total) + spend;
        if (total > Number(row.approved_budget)) {
          await client.query("ROLLBACK");
          return res.status(409).json({ error: "approved_budget_would_be_exceeded", approvedBudget: Number(row.approved_budget), recordedSpendExcludingThisDay: Number(previous.rows[0].total) });
        }
        const saved = await client.query(
          "INSERT INTO promotion_daily_metrics (programme_id,metric_date,reach,impressions,clicks,interactions,spend,recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (programme_id,metric_date) DO UPDATE SET reach=EXCLUDED.reach,impressions=EXCLUDED.impressions,clicks=EXCLUDED.clicks,interactions=EXCLUDED.interactions,spend=EXCLUDED.spend,recorded_by=EXCLUDED.recorded_by,updated_at=NOW() RETURNING metric_date AS \"metricDate\",reach,impressions,clicks,interactions,spend",
          [req.params.id,date,...values,spend,String(req.body?.recordedBy||"CampTech operator").slice(0,120)]
        );
        await client.query("COMMIT");
        res.status(201).json({ metric: saved.rows[0] });
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally { client.release(); }
    } catch (error) { next(error); }
  });

  return router;
}

module.exports = { createEditorialRouter, evidenceReadiness, validIsoDate };
