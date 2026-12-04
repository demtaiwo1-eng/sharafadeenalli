const test = require("node:test");
const assert = require("node:assert/strict");
const { COMPONENTS } = require("./presence-kpi");

test("presence KPI component weights total exactly 100", () => {
  assert.equal(COMPONENTS.reduce((sum, component) => sum + component.weight, 0), 100);
});

test("presence KPI components have unique keys and non-zero weights", () => {
  assert.equal(new Set(COMPONENTS.map(component => component.key)).size, COMPONENTS.length);
  assert.ok(COMPONENTS.every(component => component.weight > 0));
});
