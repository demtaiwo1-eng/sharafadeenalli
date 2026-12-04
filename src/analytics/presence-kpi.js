const COMPONENTS = [
  { key: "official_information", title: "Official information accuracy", weight: 15 },
  { key: "search_discoverability", title: "Search discoverability", weight: 20 },
  { key: "publishing_accessibility", title: "Publishing consistency and accessibility", weight: 20 },
  { key: "verified_activity", title: "Verified public activity", weight: 20 },
  { key: "platform_coverage", title: "Official platform coverage", weight: 15 },
  { key: "enquiry_responsiveness", title: "Public enquiry responsiveness", weight: 10 }
];

function createPresenceRouter({ express, pool }) {
  const router = express.Router();
  const requireDatabase = (req, res) => {
    if (!pool) { res.status(503).json({ error: "database_not_configured" }); return false; }
    return true;
  };

  async function buildScore() {
    const [criteriaResult, evidenceResult] = await Promise.all([
      pool.query("SELECT criterion_key AS \"criterionKey\", component_key AS \"componentKey\", title, description, points::float AS points, freshness_days AS \"freshnessDays\", display_order AS \"displayOrder\" FROM presence_kpi_criteria ORDER BY display_order"),
      pool.query(`
        SELECT DISTINCT ON (e.criterion_key)
          e.id, e.criterion_key AS "criterionKey", e.numerator, e.denominator,
          e.evidence_url AS "evidenceUrl", e.evidence_notes AS "evidenceNotes",
          e.evidence_type AS "evidenceType", e.observed_at AS "observedAt",
          e.evaluation_method AS "evaluationMethod", e.evaluation_rule_version AS "ruleVersion",
          e.evaluation_checks AS "evaluationChecks", e.evaluated_at AS "evaluatedAt",
          e.verification_status AS "verificationStatus",
          e.valid_until AS "validUntil", e.verified_by AS "verifiedBy",
          e.verified_at AS "verifiedAt"
        FROM presence_kpi_evidence e
        ORDER BY e.criterion_key, e.observed_at DESC, e.created_at DESC
      `)
    ]);
    const latestByCriterion = new Map(evidenceResult.rows.map(row => [row.criterionKey, row]));
    const evidenceByCriterion = new Map([...latestByCriterion.entries()].map(([key, row]) => [key,
      row.verificationStatus === "auto_pass" && new Date(row.validUntil).getTime() > Date.now() ? row : null
    ]));
    const criteria = criteriaResult.rows.map(item => {
      const evidence = evidenceByCriterion.get(item.criterionKey) || null;
      const ratio = evidence ? 1 : 0;
      const earnedPoints = Number((Number(item.points) * ratio).toFixed(2));
      return { ...item, evidence, ratio: Number((ratio * 100).toFixed(1)), earnedPoints };
    });
    const components = COMPONENTS.map(component => {
      const items = criteria.filter(item => item.componentKey === component.key);
      const earned = Number(items.reduce((sum, item) => sum + item.earnedPoints, 0).toFixed(2));
      const measured = items.filter(item => item.evidence).length;
      return {
        ...component, earnedPoints: earned,
        score: Number((earned / component.weight * 100).toFixed(1)),
        measuredCriteria: measured, totalCriteria: items.length,
        status: measured === 0 ? "not_measured" : measured === items.length ? "measured" : "partially_measured",
        criteria: items
      };
    });
    const score = Number(components.reduce((sum, item) => sum + item.earnedPoints, 0).toFixed(2));
    const measuredCriteria = criteria.filter(item => item.evidence).length;
    return {
      score, target: 75, targetReached: score >= 75,
      evidenceCoverage: Number((measuredCriteria / Math.max(1, criteria.length) * 100).toFixed(1)),
      measuredCriteria, totalCriteria: criteria.length,
      status: measuredCriteria === 0 ? "not_measured" : measuredCriteria === criteria.length ? "fully_measured" : "provisional",
      formula: "For each criterion: current auto_pass = full criterion points; auto_fail, unverified, legacy pending or expired = zero. Only rule-based automatic PASS results contribute.",
      components, generatedAt: new Date().toISOString()
    };
  }

  router.get("/score", async (req, res, next) => {
    if (!requireDatabase(req, res)) return;
    try { res.set("Cache-Control", "no-store"); res.json(await buildScore()); }
    catch (error) { next(error); }
  });

  router.get("/evidence", async (req, res, next) => {
    if (!requireDatabase(req, res)) return;
    try {
      const result = await pool.query(`
        SELECT e.id, e.criterion_key AS "criterionKey", c.title AS "criterionTitle",
          c.component_key AS "componentKey", e.numerator, e.denominator,
          e.evidence_url AS "evidenceUrl", e.evidence_notes AS "evidenceNotes",
          e.evidence_type AS "evidenceType", e.observed_at AS "observedAt",
          e.valid_until AS "validUntil", e.verification_status AS "verificationStatus",
          e.submitted_by AS "submittedBy", e.verified_by AS "verifiedBy",
          e.verified_at AS "verifiedAt", e.created_at AS "createdAt",
          e.evaluation_method AS "evaluationMethod", e.evaluation_rule_version AS "ruleVersion",
          e.evaluation_checks AS "evaluationChecks", e.evaluated_at AS "evaluatedAt"
        FROM presence_kpi_evidence e JOIN presence_kpi_criteria c USING (criterion_key)
        ORDER BY CASE e.verification_status WHEN 'pending' THEN 0 WHEN 'verified' THEN 1 ELSE 2 END,
          e.created_at DESC LIMIT 200
      `);
      res.set("Cache-Control", "no-store"); res.json({ items: result.rows });
    } catch (error) { next(error); }
  });

  router.get("/audit/:id", async (req, res, next) => {
    if (!requireDatabase(req, res)) return;
    try {
      const result = await pool.query("SELECT action,actor_label AS \"actorLabel\",previous_status AS \"previousStatus\",new_status AS \"newStatus\",note,created_at AS \"createdAt\" FROM presence_kpi_audit WHERE evidence_id=$1 ORDER BY created_at DESC", [req.params.id]);
      res.json({ items: result.rows });
    } catch (error) { next(error); }
  });

  router.get("/criteria", async (req, res, next) => {
    if (!requireDatabase(req, res)) return;
    try {
      const result = await pool.query("SELECT criterion_key AS \"criterionKey\",component_key AS \"componentKey\",title,description,points::float AS points,freshness_days AS \"freshnessDays\" FROM presence_kpi_criteria ORDER BY display_order");
      res.json({ items: result.rows });
    } catch (error) { next(error); }
  });

  return router;
}

module.exports = { createPresenceRouter, COMPONENTS };
