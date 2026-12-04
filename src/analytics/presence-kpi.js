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
          e.valid_until AS "validUntil", e.verified_by AS "verifiedBy",
          e.verified_at AS "verifiedAt"
        FROM presence_kpi_evidence e
        WHERE e.verification_status='verified' AND e.valid_until > NOW()
        ORDER BY e.criterion_key, e.observed_at DESC, e.created_at DESC
      `)
    ]);
    const evidenceByCriterion = new Map(evidenceResult.rows.map(row => [row.criterionKey, row]));
    const criteria = criteriaResult.rows.map(item => {
      const evidence = evidenceByCriterion.get(item.criterionKey) || null;
      const ratio = evidence ? Math.min(1, Number(evidence.numerator) / Number(evidence.denominator)) : 0;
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
      formula: "For each criterion: points × min(verified numerator ÷ denominator, 1). Overall score is the sum of earned criterion points. Unmeasured, pending, rejected or expired evidence earns zero.",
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
          e.verified_at AS "verifiedAt", e.created_at AS "createdAt"
        FROM presence_kpi_evidence e JOIN presence_kpi_criteria c USING (criterion_key)
        ORDER BY CASE e.verification_status WHEN 'pending' THEN 0 WHEN 'verified' THEN 1 ELSE 2 END,
          e.created_at DESC LIMIT 200
      `);
      res.set("Cache-Control", "no-store"); res.json({ items: result.rows });
    } catch (error) { next(error); }
  });

  router.post("/evidence", async (req, res, next) => {
    if (!requireDatabase(req, res)) return;
    const body = req.body || {};
    const numerator = Number(body.numerator), denominator = Number(body.denominator);
    const url = String(body.evidenceUrl || "").trim();
    const notes = String(body.evidenceNotes || "").trim();
    const observedAt = new Date(body.observedAt);
    const validUntil = new Date(body.validUntil);
    const allowedTypes = new Set(["manual_audit","system_check","platform_export","official_record"]);
    let parsedUrl;
    try { parsedUrl = new URL(url); } catch {}
    if (!body.criterionKey || !Number.isSafeInteger(numerator) || numerator < 0 ||
        !Number.isSafeInteger(denominator) || denominator < 1 || numerator > denominator ||
        !parsedUrl || !["https:","http:"].includes(parsedUrl.protocol) ||
        notes.length < 20 || notes.length > 3000 ||
        !allowedTypes.has(body.evidenceType || "manual_audit") ||
        Number.isNaN(observedAt.getTime()) || observedAt > new Date() || Number.isNaN(validUntil.getTime()) ||
        validUntil <= observedAt || validUntil <= new Date()) {
      return res.status(400).json({ error: "invalid_evidence_payload", note: "Supply a valid criterion, integer numerator/denominator, public HTTP(S) evidence URL, 20+ character audit note, observed date and future validity date." });
    }
    try {
      const criterion = await pool.query("SELECT criterion_key, freshness_days AS \"freshnessDays\" FROM presence_kpi_criteria WHERE criterion_key=$1", [body.criterionKey]);
      if (!criterion.rowCount) return res.status(400).json({ error: "unknown_criterion" });
      const maximumValidity = new Date(observedAt.getTime() + Number(criterion.rows[0].freshnessDays) * 86400000);
      if (validUntil > maximumValidity) return res.status(400).json({ error: "evidence_validity_exceeds_criterion_freshness", note: "Evidence validity cannot exceed the criterion freshness window." });
      const client = await pool.connect();
      let evidence;
      try {
        await client.query("BEGIN");
        const inserted = await client.query(`
          INSERT INTO presence_kpi_evidence
          (criterion_key,numerator,denominator,evidence_url,evidence_notes,evidence_type,observed_at,valid_until,submitted_by)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
          RETURNING id,criterion_key AS "criterionKey",verification_status AS "verificationStatus"
        `, [body.criterionKey,numerator,denominator,url,notes,body.evidenceType || "manual_audit",observedAt.toISOString(),validUntil.toISOString(),String(body.submittedBy || "CampTech operator").slice(0,120)]);
        evidence = inserted.rows[0];
        await client.query("INSERT INTO presence_kpi_audit (evidence_id,action,actor_label,new_status,note) VALUES ($1,'submitted',$2,'pending',$3)",
          [evidence.id,String(body.submittedBy || "CampTech operator").slice(0,120),notes.slice(0,500)]);
        await client.query("COMMIT");
      } catch (error) { await client.query("ROLLBACK").catch(()=>{}); throw error; }
      finally { client.release(); }
      res.status(201).json({ saved: true, evidence });
    } catch (error) { next(error); }
  });

  router.post("/evidence/:id/review", async (req, res, next) => {
    if (!requireDatabase(req, res)) return;
    const decision = req.body?.decision;
    const actor = String(req.body?.reviewerLabel || "").trim().slice(0,120);
    const note = String(req.body?.note || "").trim().slice(0,1000);
    if (!["verified","rejected"].includes(decision) || actor.length < 3 || note.length < 10) {
      return res.status(400).json({ error: "review_decision_reviewer_and_note_required" });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const current = await client.query("SELECT id,verification_status AS status,submitted_by AS "submittedBy" FROM presence_kpi_evidence WHERE id=$1 FOR UPDATE", [req.params.id]);
      if (!current.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ error: "evidence_not_found" }); }
      if (current.rows[0].status !== "pending") { await client.query("ROLLBACK"); return res.status(409).json({ error: "evidence_already_reviewed" }); }
      if (actor.toLowerCase() === String(current.rows[0].submittedBy || "").trim().toLowerCase()) { await client.query("ROLLBACK"); return res.status(409).json({ error: "independent_reviewer_required", note: "The reviewer label must differ from the submitter label." }); }
      const updated = await client.query(`
        UPDATE presence_kpi_evidence SET verification_status=$2,verified_by=$3,
          verified_at=CASE WHEN $2='verified' THEN NOW() ELSE NULL END
        WHERE id=$1 RETURNING id,verification_status AS "verificationStatus",verified_by AS "verifiedBy",verified_at AS "verifiedAt"
      `, [req.params.id,decision,actor]);
      await client.query("INSERT INTO presence_kpi_audit (evidence_id,action,actor_label,previous_status,new_status,note) VALUES ($1,$2,$3,'pending',$2,$4)",
        [req.params.id,decision,actor,note]);
      await client.query("COMMIT");
      res.status(200).json({ saved: true, evidence: updated.rows[0] });
    } catch (error) { await client.query("ROLLBACK").catch(()=>{}); next(error); }
    finally { client.release(); }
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
