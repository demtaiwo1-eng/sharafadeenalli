const CRITERIA = new Set([
  "verified_public_updates",
  "source_attribution",
  "public_activity_evidence"
]);

const SUBJECT_PATTERN = String.raw`(sarafadeen|sharafadeen|sarafadin|sharafadin|senator[[:space:]]+(alli|ali))`;
const OYO_PATTERN = String.raw`(oyo state|oyo|ibadan|ogbomosho|ogbomoso|oyo town|ibarapa|oke[- ]ogun|oyo north|oyo south|oyo central|oluyole)`;

function createPresenceEvidenceBridgeRouter({ express, pool }) {
  const router = express.Router();

  router.post("/from-editorial", async (req, res, next) => {
    if (!pool) return res.status(503).json({ error: "database_not_configured" });
    const criterionKey = String(req.body?.criterionKey || "");
    const submittedBy = String(req.body?.submittedBy || "CampTech automatic evaluator").trim().slice(0, 120);
    if (!CRITERIA.has(criterionKey)) {
      return res.status(400).json({ error: "unsupported_presence_kpi_criterion", allowedCriteria: [...CRITERIA] });
    }

    try {
      const criterionResult = await pool.query(
        "SELECT freshness_days FROM presence_kpi_criteria WHERE criterion_key=$1",
        [criterionKey]
      );
      if (!criterionResult.rowCount) return res.status(404).json({ error: "kpi_criterion_not_found" });

      // These checks inspect stored public-post structure. They do not establish truth,
      // project completion, service delivery or public approval.
      const result = await pool.query(`
        WITH sample AS (
          SELECT p.id, p.post_url, p.published_at, p.post_text,
            (COALESCE(p.post_text,'') ~* $1) AS subject_match,
            (COALESCE(p.post_text,'') ~* $2) AS oyo_context
          FROM social_posts p
          WHERE p.published_at >= NOW() - INTERVAL '30 days'
            AND p.published_at <= NOW()
            AND COALESCE(p.verification_status, '') <> 'excluded'
        )
        SELECT
          COUNT(*)::int AS denominator,
          COUNT(*) FILTER (WHERE post_url ~* '^https?://')::int AS has_public_url,
          COUNT(*) FILTER (
            WHERE post_url ~* '^https?://'
              AND length(btrim(COALESCE(post_text,''))) >= 40
          )::int AS has_attributed_content,
          COUNT(*) FILTER (WHERE subject_match)::int AS subject_denominator,
          COUNT(*) FILTER (
            WHERE subject_match AND oyo_context AND post_url ~* '^https?://'
          )::int AS has_subject_and_oyo_context,
          (ARRAY_AGG(post_url ORDER BY published_at DESC)
            FILTER (WHERE post_url ~* '^https?://'))[1] AS representative_url,
          (ARRAY_AGG(post_url ORDER BY published_at DESC)
            FILTER (WHERE subject_match AND post_url ~* '^https?://'))[1] AS representative_subject_url,
          COALESCE(
            jsonb_agg(jsonb_build_object(
              'postId', id, 'url', post_url, 'publishedAt', published_at,
              'subjectMatch', subject_match, 'oyoContext', oyo_context
            ) ORDER BY published_at DESC)
            FILTER (WHERE post_url ~* '^https?://'),
            '[]'::jsonb
          ) AS sources
        FROM sample
      `, [SUBJECT_PATTERN, OYO_PATTERN]);

      const row = result.rows[0] || {};
      const allPosts = Number(row.denominator || 0);
      const subjectPosts = Number(row.subject_denominator || 0);
      const denominator = criterionKey === "public_activity_evidence" ? subjectPosts : allPosts;
      if (!denominator) {
        return res.status(409).json({
          error: criterionKey === "public_activity_evidence" ? "no_subject_specific_sample" : "no_recent_public_sample",
          note: "No eligible records exist in the rolling 30-day sample for this rule. No KPI evidence was created."
        });
      }

      const numerator = {
        verified_public_updates: Number(row.has_public_url || 0),
        source_attribution: Number(row.has_attributed_content || 0),
        public_activity_evidence: Number(row.has_subject_and_oyo_context || 0)
      }[criterionKey];
      const ratio = numerator / denominator;
      const passed = ratio >= 0.75;
      const observedAt = new Date();
      const validUntil = new Date(
        observedAt.getTime() + Number(criterionResult.rows[0].freshness_days) * 86400000
      );
      const sources = Array.isArray(row.sources) ? row.sources : [];
      const relevantSources = criterionKey === "public_activity_evidence"
        ? sources.filter(source => source.subjectMatch)
        : sources;
      const sourceList = relevantSources.slice(0, 20)
        .map(source => `${source.postId}: ${source.url}`)
        .join("\n");
      const ruleDescriptions = {
        verified_public_updates: "PASS when at least 75% of all sampled posts have a public HTTP(S) source URL.",
        source_attribution: "PASS when at least 75% of all sampled posts have a public URL and at least 40 characters of post text.",
        public_activity_evidence: "PASS when at least 75% of subject-matched records also have a public URL and Oyo geographic context."
      };
      const scope = criterionKey === "public_activity_evidence"
        ? "subject-matched posts only"
        : "all non-excluded posts in the rolling 30-day sample";
      const notes = [
        "Automatic structural evaluation of the rolling 30-day collected public-post sample.",
        "Denominator scope: " + scope + ".",
        ruleDescriptions[criterionKey],
        `Result: ${numerator}/${denominator} (${(ratio * 100).toFixed(1)}%). Outcome: ${passed ? "PASS" : "FAIL"}.`,
        "Limit: this checks source and text structure only; it does not establish factual truth, project completion, public approval or service delivery.",
        "Source sample (up to 20 records):",
        sourceList || "No source records."
      ].join("\\n");

      const evidenceUrl = criterionKey === "public_activity_evidence"
        ? (row.representative_subject_url || "https://camptech-oyo-api.onrender.com/v1/monitoring/report")
        : (row.representative_url || "https://camptech-oyo-api.onrender.com/v1/monitoring/report");
      const client = await pool.connect();
      let evidence;
      try {
        await client.query("BEGIN");
        const inserted = await client.query(`
          INSERT INTO presence_kpi_evidence
            (criterion_key,numerator,denominator,evidence_url,evidence_notes,evidence_type,
             observed_at,valid_until,submitted_by,verification_status,evaluation_method,
             evaluation_rule_version,evaluation_checks,evaluated_at)
          VALUES ($1,$2,$3,$4,$5,'system_check',$6,$7,$8,$9,
                  'automatic_rule_engine','presence-v1',$10::jsonb,$6)
          RETURNING id,criterion_key AS "criterionKey",numerator,denominator,
            evidence_url AS "evidenceUrl",verification_status AS "verificationStatus",
            observed_at AS "observedAt",valid_until AS "validUntil",evaluated_at AS "evaluatedAt"
        `, [
          criterionKey, numerator, denominator,
          evidenceUrl,
          notes.slice(0, 3000), observedAt.toISOString(), validUntil.toISOString(), submittedBy,
          passed ? "auto_pass" : "auto_fail",
          JSON.stringify([{
            rule: "minimum_ratio", threshold: 0.75, actual: ratio, passed,
            denominator, numerator, sample_window_days: 30, denominator_scope: scope
          }])
        ]);
        evidence = inserted.rows[0];
        await client.query(
          "INSERT INTO presence_kpi_audit (evidence_id,action,actor_label,new_status,note) VALUES ($1,$2,'CampTech automatic evaluator',$2,$3)",
          [evidence.id, passed ? "auto_pass" : "auto_fail",
            `Automatic 75% structural threshold: ${numerator}/${denominator}.`]
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }

      res.status(201).json({
        saved: true, evidence,
        note: "Automatically evaluated. PASS earns the criterion's full points; FAIL earns zero. This is a structural source check, not proof of factual claims or public opinion.",
        sample: {
          periodDays: 30, denominator, numerator, ratio, passed,
          totalCollectedPosts: allPosts,
          subjectMatchedPosts: subjectPosts,
          denominatorScope: scope,
          sourcesIncludedInNotes: Math.min(relevantSources.length, 20)
        }
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

module.exports = { createPresenceEvidenceBridgeRouter };
