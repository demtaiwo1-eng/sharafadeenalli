"use strict";

function secureDatabaseUrl(value, requestedMode) {
  if (!value) throw new Error("database_url_required");
  const parsed = new URL(String(value));
  const mode = String(requestedMode || "").toLowerCase() === "disable" ? "disable" : "verify-full";
  parsed.searchParams.set("sslmode", mode);
  return parsed.toString();
}

module.exports = { secureDatabaseUrl };
