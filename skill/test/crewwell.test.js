import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sandbox, assertNoNetwork } from "./harness.mjs";
import * as core from "../crewwell/scripts/lib/core.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../crewwell");
const CLI = path.join(ROOT, "scripts/crewwell.mjs");
const mk = (o, i = 0) => core.normalizeCheckin({ id: `c${i}`, crew: "Steel", site: "A", timestamp: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(), stress: 2, fatigue: 2, ...o });

test("validation", () => {
  assert.throws(() => core.createCheckin({ crew: "S", site: "A", stress: 6, fatigue: 2, workerName: "x" }), /stress must be/);
  assert.throws(() => core.createCheckin({ crew: "S", site: "A", stress: 2, fatigue: 2 }), /worker name/);
  assert.throws(() => core.createCheckin({ crew: "S", site: "A", stress: 2, fatigue: 2, anonymous: true, safetyReady: "maybe" }), /yes or no/);
  const c = core.createCheckin({ crew: "S", site: "A", stress: "3", fatigue: 1, anonymous: true, workerName: "Ignored" }, { id: "x" });
  assert.equal(c.workerName, "Anonymous");
});

test("rules match the web app's thresholds", () => {
  const rising = [...[1, 1, 1].map((s, i) => mk({ stress: s }, i)), ...[3, 3, 3].map((s, i) => mk({ stress: s }, i + 3))];
  assert.ok(core.computeAlerts(rising).some((m) => m.key === "alertStressRise"));
  assert.deepEqual(core.computeAlerts([mk({})]).map((m) => m.key), ["noCriticalAlerts"]);
  assert.ok(core.computeRecommendations([mk({ fatigue: 4 }), mk({ fatigue: 3 })]).some((m) => m.key === "recoFatigue"));
  assert.ok(core.computeNudges([mk({ anonymous: true }), mk({ anonymous: true }), mk({})]).some((m) => m.key === "nudgeTrust"));
});

test("incident correlation needs a real sample", () => {
  assert.equal(core.computeIncidentCorrelation([mk({ incidentRecent: "yes", stress: 5 }), mk({})]).key, "incidentTooFew");
  const withI = Array.from({ length: 5 }, (_, i) => mk({ incidentRecent: "yes", stress: 5 }, i));
  const without = Array.from({ length: 5 }, (_, i) => mk({}, i + 5));
  const r = core.computeIncidentCorrelation([...withI, ...without]);
  assert.equal(r.key, "incidentHigherRisk");
  assert.equal(r.vars.diff, "100");
});

test("breakdown hides small groups", () => {
  const items = [...Array.from({ length: 5 }, (_, i) => mk({ crew: "Big" }, i)), mk({ crew: "Tiny" }, 9)];
  const rows = core.breakdown(items, "crew");
  assert.equal(rows.find((r) => r.name === "Big").total, 5);
  const other = rows.find((r) => r.suppressed);
  assert.equal(other.total, 1);
  assert.equal(other.avgStress, undefined);
  assert.ok(!rows.some((r) => r.name === "Tiny"));
});

test("distress wording triggers signposting", () => {
  assert.equal(core.needsUrgentSignpost("I can't go on like this"), true);
  assert.equal(core.needsUrgentSignpost("Tired, rota is rough"), false);
});

test("CLI lifecycle: checkin, signpost, dashboard, brief, list privacy, erase, export/import", () => {
  const { dir, cli } = sandbox(CLI, "crew-");
  for (let i = 0; i < 5; i++) assert.equal(cli(["checkin", "--crew", "steel", "--site", "tower a", "--stress", "2", "--fatigue", "3", "--name", `W${i}`]).code, 0);
  const urgent = cli(["checkin", "--crew", "Steel", "--site", "Tower A", "--stress", "5", "--fatigue", "5", "--anonymous", "--notes", "want to die", "--json"]).json();
  assert.equal(urgent.urgentSignpost, true);
  assert.match(urgent.signpost, /116 123/);
  assert.match(cli(["checkin", "--crew", "Nope", "--site", "Tower A", "--stress", "1", "--fatigue", "1", "--anonymous"]).err, /Unknown crew/);
  const d = cli(["dashboard", "--json"]).json();
  assert.equal(d.stats.total, 6);
  const brief = cli(["brief"]).out;
  assert.doesNotMatch(brief, /W0|W1|want to die/);
  assert.doesNotMatch(cli(["list"]).out, /want to die/);
  assert.match(cli(["list", "--show-notes"]).out, /want to die/);
  assert.match(cli(["erase", "--worker", "w0"]).out, /Re-run with --confirm/);
  assert.match(cli(["erase", "--worker", "w0", "--confirm"]).out, /Deleted 1/);
  const file = path.join(dir, "x.json");
  cli(["export", "--out", file]);
  const other = sandbox(CLI, "crew-");
  assert.match(other.cli(["import", file]).out, /Imported 5/);
  assert.match(other.cli(["import", file]).out, /Imported 0/);
  fs.writeFileSync(path.join(dir, "arr.json"), JSON.stringify([{ id: "z", crew: "Glazing", site: "Block C", stress: 3, fatigue: 3 }]));
  assert.match(other.cli(["import", path.join(dir, "arr.json")]).out, /Imported 1/);
  assert.match(other.cli(["crews"]).out, /Glazing/);
});

test("no network or code execution primitives", () => {
  assertNoNetwork(assert, [CLI, path.join(ROOT, "scripts/lib/core.mjs"), path.join(ROOT, "scripts/lib/store.mjs")]);
});
