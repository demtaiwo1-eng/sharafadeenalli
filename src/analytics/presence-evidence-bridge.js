const CRITERIA = new Set([
  "verified_public_updates",
  "source_attribution",
  "public_activity_evidence"
]);

function createPresenceEvidenceBridgeRouter({ express, pool }) {
  const router = express.Router();

  router.post("/from-editorial", async (req, res, next) => {
    if (!pool) return res.status(503).json({ error: "database_not_configured" });

    const criterionKey = String(req.body?.criterionKey || "");
    const submittedBy = String(req.body?.submittedBy || "CampTech editorial operator").trim().slice(0, 120);
    if (!CRITERIA.has(criterionKey)) {
      return res.status(400).json({
        error: "unsupported_editorial_kpi_criterion",
        allowedCriteria: [...CRITERIA]
      });
    }

    try {
      const criterionResult = await pool.query(
        "SELECT freshness_days FROM presence_kpi_criteria WHERE criterion_key=$1",
        [criterionKey]
      );
      if (!criterionResult.rowCount) return res.status(404).json({ error: "kpi_criterion_not_found" });

      // The denominator is every collected public post published in the rolling
      // 30-day period, not just posts selected by the operator. Only the latest
      // human editorial decision for each post can contribute to the numerator.
      const result = await pool.query(`
        WITH latest AS (
          SELECT p.id, p.post_url, p.published_at, p.post_text,
            h.decision, h.evidence_notes, h.reviewed_at
          FROM social_posts p
          LEFT JOIN LATERAL (
            SELECT decision, evidence_notes, reviewed_at
            FROM editorial_review_history
            WHERE post_id=p.id
            ORDER BY reviewed_at DESC, id DESC
            LIMIT 1
          ) h ON TRUE
          WHERE p.published_at >= NOW() - INTERVAL '30 days'
            AND p.published_at <= NOW()
            AND p.verification_status <> 'excluded'
        )
        SELECT
          COUNT(*)::int AS denominator,
          COUNT(*) FILTER (
            WHERE decision='verified'
              AND post_url ~* '^https?://'
          )::int AS verified_with_source,
          COUNT(*) FILTER (
            WHERE decision='verified'
              AND post_url ~* '^https?://'
              AND length(btrim(COALESCE(evidence_notes,''))) >= 12
          )::int AS attributed_and_reviewed,
          COUNT(*) FILTER (
            WHERE decision='verified'
              AND post_url ~* '^https?://'
              AND post_text ~* '\\m(sarafadeen|sharafadeen)(\\s+(alli|ali))?\\M'
              AND post_text ~* '\\m(oyo state|ibadan|ogbomosho|ogbomoso|oyo town|ibarapa|oke[- ]ogun|oyo north|oyo south|oyo central)\\M'
          )::int AS subject_activity_verified,
          (ARRAY_AGG(post_url ORDER BY published_at DESC)
            FILTER (WHERE post_url ~* '^https?://'))[1] AS representative_url,
          COALESCE(
            jsonb_agg(jsonb_build_object(
              'postId', id,
              'url', post_url,
              'publishedAt', published_at,
              'decision', COALESCE(decision, 'unreviewed')
            ) ORDER BY published_at DESC)
            FILTER (WHERE post_url ~* '^https?://'),
            '[]'::jsonb
          ) AS sources
        FROM latest
      `);

      const row = result.rows[0];
      const denominator = Number(row.denominator || 0);
      if (!denominator) {
        return res.status(409).json({
          error: "no_recent_editorial_sample",
          note: "No collected public posts were published in the last 30 days. No KPI evidence was created."
        });
      }
      if (!row.representative_url) {
        return res.status(409).json({
          error: "no_public_source_url",
          note: "The current sample has no public source URL. No KPI evidence was created."
        });
      }

      const numeratorByCriterion = {
        verified_public_updates: Number(row.verified_with_source || 0),
        source_attribution: Number(row.attributed_and_reviewed || 0),
        public_activity_evidence: Number(row.subject_activity_verified || 0)
      };
      const numerator = numeratorByCriterion[criterionKey];
      const observedAt = new Date();
      const validUntil = new Date(
        observedAt.getTime() + Number(criterionResult.rows[0].freshness_days) * 86400000
      );
      const sourceRows = Array.isArray(row.sources) ? row.sources : [];
      const sourceList = sourceRows.slice(0, 20).map(source =>
        `${source.postId}: ${source.url} (decision: ${source.decision})`
      ).join("\\n");
      const rule = {
        verified_public_updates: "Numerator: posts with latest editorial decision verified and a public HTTP(S) source. Denominator: all collected, non-excluded posts published in the period.",
        source_attribution: "Numerator: posts with latest verified editorial decision, a public source URL and reviewer evidence notes. Denominator: all collected, non-excluded posts published in the period.",
        public_activity_evidence: "Numerator: posts with latest verified editorial decision, a public source URL, subject reference and Oyo geographic context. Denominator: all collected, non-excluded posts published in the period."
      }[criterionKey];
      const notes = [
        "Generated from CampTech editorial review records; rolling 30-day sample ending " + observedAt.toISOString() + ".",
        rule,
        `Calculated numerator/denominator: ${numerator}/${denominator}. The latest editorial decision per post was used. This submission is automatically evaluated using the published 75% threshold.`,
        "Source sample (up to 20 records):",
        sourceList || "No sample URLs available."
      ].join("\\n");

      const client = await pool.connect();
      let evidence;
      try {
        await client.query("BEGIN");
        const inserted = await client.query(`
          INSERT INTO presence_kpi_evidence
            (criterion_key,numerator,denominator,evidence_url,evidence_notes,evidence_type,observed_at,valid_until,submitted_by,verification_status,evaluation_method,evaluation_rule_version,evaluation_checks,evaluated_at)
          VALUES ($1,$2,$3,$4,$5,'system_check',$6,$7,$8,$9,'automatic_rule_engine','presence-v1',$10::jsonb,$6)
          RETURNING id,criterion_key AS "criterionKey",numerator,denominator,
            evidence_url AS "evidenceUrl",verification_status AS "verificationStatus",
            observed_at AS "observedAt",valid_until AS "validUntil"
        `, [
          criterionKey, numerator, denominator, row.representative_url,
          notes.slice(0, 3000), observedAt.toISOString(), validUntil.toISOString(), submittedBy,
          numerator / denominator >= 0.75 ? 'auto_pass' : 'auto_fail',
          JSON.stringify([{ rule: 'minimum_ratio', threshold: 0.75, actual: numerator / denominator, passed: numerator / denominator >= 0.75 }])
        ]);
        evidence = inserted.rows[0];
        await client.query(
          "INSERT INTO presence_kpi_audit (evidence_id,action,actor_label,new_status,note) VALUES ($1,$2,'CampTech automatic evaluator',$2,$3)",
          [evidence.id, numerator / denominator >= 0.75 ? 'auto_pass' : 'auto_fail', `Automatic 75% threshold evaluation: ${numerator}/${denominator}.`]
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }

      res.status(201).json({
        saved: true,
        evidence,
        note: "Automatically evaluated. PASS contributes full criterion points; FAIL contributes zero. This mechanical check does not prove public approval or project completion.",
        sample: { periodDays: 30, denominator, numerator, sourcesIncludedInNotes: Math.min(sourceRows.length, 20) }
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

module.exports = { createPresenceEvidenceBridgeRouter };
