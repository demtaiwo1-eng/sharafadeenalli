# CampTech Oyo — Public media measurement methodology

## Purpose and boundaries

This framework describes what is present in accessible public reporting and platform records. It does not rate a politician or party, infer voter preference, estimate electability, predict election outcomes, or optimize political persuasion. A public-discourse sample is not a representative survey.

## Monitoring inclusion and confidence

The aggregate monitoring sample includes high-confidence candidate references (full-name matches, explicit candidate hashtags and strong first-name-plus-Oyo context) and public Oyo-discourse matches (explicit Oyo State/government references, recognised local place names, `#oyo` accompanied by local geographic context, or the specific `#alli #oyo` pair). A standalone `#oyo` tag is insufficient because it can appear in unrelated national posts. Weak first-name-only matches, unrelated platform posts and records that cannot be tied to either monitoring scope are excluded from analytics. Inclusion is not verification: records remain leads until a human checks the source and context. Candidate references without explicit Oyo evidence remain geographically unconfirmed and are labelled accordingly.

## Measurement families

| Family | Indicator | Definition |
|---|---|---|
| Media presence | Record volume | Count of unique accessible records in the reporting window |
| Media presence | Story-cluster estimate | Approximate grouping of similar text to reduce repeated syndication; not a validated CMPI score |
| Source diversity | Source concentration (HHI) | Sum of squared source shares; 1 means one source dominates |
| Source diversity | Normalized entropy | Shannon entropy divided by log(number of observed sources); 0–1 |
| Topic diversity | Topic concentration (HHI) | Sum of squared topic shares; describes concentration only |
| Platform coverage | Platform concentration and entropy | Distribution across platforms represented in the sample |
| Data quality | Date completeness | Records with parseable publication dates / all records |
| Data quality | Source-link completeness | Records with a source URL / all records |
| Geographic evidence | Explicit Oyo evidence share | Records with an explicit Oyo location match / all records |
| Recency | Last-seven-days share | Records in last seven days / all records |

## Interpretation

- These indicators describe the collected sample, not the full media universe.
- HHI is a concentration statistic, not a quality or approval score.
- Entropy measures diversity within the observed sample and does not correct for inaccessible sources.
- The approximate story grouping is not a full implementation of the Context-Aware Media Presence Index (CMPI); robust story clustering and validation are required first.
- Social-media sentiment is not public opinion. Validate any opinion claim against probability-based survey data with disclosed sampling, weighting, field dates and question wording.
- National surveys such as Afrobarometer must not be presented as Oyo-specific estimates unless the published sample and design support that inference.
- Automated Yoruba and Nigerian Pidgin classification requires language-aware human review and validation.

## Public-interest action guidance

Recommendations should focus on public information quality: publish source-linked claims, dates, responsible institutions, policy documents, budgets, implementation milestones and verifiable outcomes; correct factual errors transparently; and provide accessible explanations in relevant languages. Do not use this dashboard to target individuals or infer political beliefs.

## Research references

- National Academies of Sciences, Engineering, and Medicine (2022), *Measurement and Analysis of Public Opinion: An Analytic Framework*: https://www.nationalacademies.org/read/26390/chapter/5
- Afrobarometer, *Surveys and methods*: https://www.afrobarometer.org/surveys-and-methods/
- Afrobarometer, *Nigeria country data and publications*: https://www.afrobarometer.org/countries/nigeria/
- Mastitsky et al. (2026), *A generalisable framework for context-aware measurement of media presence*, Computational Communication Research: https://doi.org/10.5117/CCR2026.1.18.MAST
- Venice Commission / Carter Center, *Media Monitoring During Election Observation Missions*: https://eos.cartercenter.org/uploads/document_file/path/284/CoE_Venice_Commission_Guidelines_on_Media_Analysis_EN.pdf

## Validation checklist

1. Compare automated topic labels against a human-coded sample.
2. Report precision/recall and disagreement by language.
3. Deduplicate syndicated stories before calculating media presence.
4. Record each provider's permissions, query, date range and coverage gaps.
5. Keep national survey estimates separate from Oyo-only evidence.
6. Display sample size, dates, sources and limitations beside every chart.
