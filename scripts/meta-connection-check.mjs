#!/usr/bin/env node
/**
 * Live Meta OAuth readiness check for CampTech Oyo.
 * Node 20 built-ins only; never prints or persists credentials.
 * Local: ADMIN_API_TOKEN=<private token> node scripts/meta-connection-check.mjs --create-links
 */
const API = (process.env.CAMPTECH_API_URL || "https://camptech-oyo-api.onrender.com").replace(/\/$/, "");
const ADMIN_TOKEN = process.env.ADMIN_API_TOKEN || "";
const CREATE_LINKS = process.argv.includes("--create-links");
const SUMMARY = process.env.GITHUB_STEP_SUMMARY;

async function call(path, options = {}) {
  const headers = { Accept: "application/json" };
  if (options.admin && ADMIN_TOKEN) headers.Authorization = "Bearer " + ADMIN_TOKEN;
  const response = await fetch(API + path, {
    method: options.method || "GET", headers,
    signal: AbortSignal.timeout(20000), cache: "no-store"
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const missing = Array.isArray(body.required) ? " Missing: " + body.required.join(", ") + "." : "";
    throw new Error(path + " returned HTTP " + response.status + ": " +
      (body.error || "request_failed") + "." + missing);
  }
  return body;
}

async function main() {
  const lines = ["# CampTech Oyo — Meta connection check", "", "API: " + API, ""];
  let failed = false;
  let readiness;

  try {
    const health = await call("/health");
    const healthy = health.status === "ok" && health.database === "connected";
    lines.push("- Backend/database: **" + (healthy ? "healthy" : "not healthy") + "**");
    if (!healthy) failed = true;
  } catch (error) {
    lines.push("- Backend/database: **FAILED** — " + error.message);
    failed = true;
  }

  try {
    readiness = await call("/v1/auth/readiness");
    lines.push("- Database configured: **" + (readiness.databaseConfigured ? "yes" : "no") + "**");
    lines.push("- Admin authentication configured: **" + (readiness.adminAuthConfigured ? "yes" : "no") + "**");
    lines.push("- OAuth encryption key configured: **" + (readiness.encryptionKeyConfigured ? "yes" : "no") + "**");
    lines.push("- HTTPS callback configured: **" + (readiness.redirectUriConfigured ? "yes" : "no") + "**");
    if (readiness.redirectUri) lines.push("- Callback URL: " + readiness.redirectUri);

    for (const id of ["facebook", "instagram"]) {
      const provider = (readiness.providers || []).find(item => item.id === id);
      const ready = Boolean(provider && provider.configured);
      lines.push("- " + id + ": **" + (ready ? "configured" : "not configured") + "**");
      if (!ready) failed = true;
    }
    if (!readiness.databaseConfigured || !readiness.encryptionKeyConfigured ||
        !readiness.redirectUriConfigured || !readiness.adminAuthConfigured) failed = true;
  } catch (error) {
    lines.push("- Readiness endpoint: **FAILED** — " + error.message);
    failed = true;
  }

  if (ADMIN_TOKEN) {
    try {
      const connections = await call("/v1/auth/connections", { admin: true });
      for (const id of ["facebook", "instagram"]) {
        const provider = (connections.providers || []).find(item => item.id === id);
        if (!provider) continue;
        const granted = Array.isArray(provider.grantedScopes) ? provider.grantedScopes : [];
        const required = id === "facebook"
          ? ["pages_show_list", "pages_read_engagement", "pages_read_user_content"]
          : ["pages_show_list", "pages_read_engagement", "instagram_basic", "instagram_manage_comments"];
        const missing = required.filter(scope => !granted.includes(scope));
        lines.push("- " + id + " granted scopes: " + (granted.length ? granted.join(", ") : "not yet recorded"));
        lines.push("- " + id + " comment permission readiness: **" + (missing.length ? "blocked" : "ready") + "**");
        if (missing.length) lines.push("  - Missing: " + missing.join(", "));
      }
    } catch (error) {
      lines.push("- Stored Meta permission check: **FAILED** — " + error.message);
      failed = true;
    }
  } else {
    lines.push("- Stored Meta permission check: skipped (CAMPTECH_ADMIN_API_TOKEN is not available to this run).");
  }

  if (CREATE_LINKS) {
    if (!ADMIN_TOKEN) {
      lines.push("", "**Login links not generated:** add GitHub repository secret CAMPTECH_ADMIN_API_TOKEN (the value of Render's ADMIN_API_TOKEN) and rerun.");
      failed = true;
    } else if (readiness) {
      try {
        const connections = await call("/v1/auth/connections", { admin: true });
        for (const id of ["facebook", "instagram"]) {
          const provider = (connections.providers || []).find(item => item.id === id);
          if (!provider || !provider.configured) continue;
          if (provider.connected) {
            lines.push("- " + id + " account: **already connected**");
            continue;
          }
          const result = await call("/v1/auth/connect/" + id, { method: "POST", admin: true });
          const login = new URL(result.authorizationUrl);
          if (login.protocol !== "https:" || !/(^|\.)facebook\.com$/i.test(login.hostname)) {
            throw new Error("Unexpected Meta authorisation host for " + id + "; link withheld.");
          }
          lines.push("", "## " + (id === "facebook" ? "Facebook" : "Instagram") + " authorisation");
          lines.push("[Open Meta Login for Business](" + result.authorizationUrl + ")");
          lines.push("", "> Open promptly; OAuth state expires after 10 minutes. Sign in directly on Meta and approve the requested permissions.");
        }
      } catch (error) {
        lines.push("- Authenticated connection check: **FAILED** — " + error.message);
        failed = true;
      }
    }
  } else {
    lines.push("", "To generate one-time Meta login links, rerun the workflow with Create login links enabled.");
  }

  lines.push("", "**Important:** configured does not mean Meta has approved permissions or data collection has started. Complete Meta consent first. No private profile data is accessed.");
  const output = lines.join("\n") + "\n";

  if (SUMMARY) {
    const fs = await import("node:fs/promises");
    await fs.appendFile(SUMMARY, output, "utf8");
  } else {
    console.log(output);
  }
  if (failed) process.exitCode = 1;
}
main().catch(error => { console.error("Meta connection check failed:", error.message); process.exitCode = 1; });
