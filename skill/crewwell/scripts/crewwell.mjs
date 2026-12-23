#!/usr/bin/env node
/**
 * CrewWell CLI — crew wellbeing and safety-readiness pulse, kept locally.
 * Zero dependencies (Node 18.17+). One local JSON file. No network.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import * as core from "./lib/core.mjs";
import { bullet, fail, isDirectRun, mainWrapper, readStore, resolveStore, writeOutput, writeStore } from "./lib/store.mjs";

const DEFAULT_STORE = ".crewwell/pulse.json";
const EMPTY = { version: 1, crews: [...core.DEFAULT_CREWS], sites: [...core.DEFAULT_SITES], checkins: [] };

export const SIGNPOST = [
  "Support is available right now (UK & Ireland):",
  "- Emergency or immediate danger: call 999 (UK) / 112 (ROI).",
  "- Samaritans, 24/7: 116 123 (free, UK & ROI).",
  "- Construction Industry Helpline (Lighthouse Charity), 24/7: 0345 605 1956 (UK) / 1800 939 122 (ROI); text HARDHAT to 85258 (UK) / 50808 (ROI)."
].join("\n");

const HELP = `CrewWell — crew wellbeing and safety-readiness pulse

Usage: node crewwell.mjs <command> [options]

  checkin    --crew C --site S --stress 1-5 --fatigue 1-5 [--safety-ready yes|no]
             [--incident yes|no] (--name N | --anonymous) [--notes T]
  dashboard  [--crew C] [--site S] [--days N]       stats, alerts, recommendations, nudges, referrals
  breakdown  [--by crew|site] [--days N] [--min-group 5]
  brief      [--days 1] [--site S]                  name-free supervisor briefing
  list       [--days N] [--crew C] [--site S] [--limit 20] [--show-notes]
  crews      [add NAME | remove NAME | reset]
  sites      [add NAME | remove NAME | reset]
  erase      --worker NAME --confirm                delete every check-in recorded under a name
  export     --out FILE.json
  import     FILE.json                              merge check-ins (skips duplicates)
  support                                           crisis and wellbeing helplines

Global: --store PATH (default ./${DEFAULT_STORE} or $CREWWELL_STORE), --json, --now ISO
Scores: 1 = low, 5 = high. High risk = stress ≥4 or fatigue ≥4 or not safety-ready.
`;

function canonical(list, value, kind) {
  const match = list.find((x) => x.toLowerCase() === String(value ?? "").trim().toLowerCase());
  if (!match) fail(`Unknown ${kind} "${value}". Known: ${list.join(", ")}. Add it with \`${kind}s add "${value}"\`.`);
  return match;
}

const t = (msg) => core.formatMessage(core.EN, msg);
const fmtStats = (s) =>
  `Check-ins ${s.total} | Avg stress ${s.avgStress.toFixed(1)} | Avg fatigue ${s.avgFatigue.toFixed(1)} | Safety-ready ${s.readiness}% | High-risk ${s.highRisk} | Incident flags ${s.incidents}`;

export function run(argv, { stdout = process.stdout } = {}) {
  const { values: o, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      store: { type: "string" }, json: { type: "boolean", default: false }, help: { type: "boolean", short: "h", default: false }, now: { type: "string" },
      crew: { type: "string" }, site: { type: "string" }, stress: { type: "string" }, fatigue: { type: "string" }, "safety-ready": { type: "string" },
      incident: { type: "string" }, name: { type: "string" }, anonymous: { type: "boolean", default: false }, notes: { type: "string" },
      days: { type: "string" }, by: { type: "string" }, "min-group": { type: "string" }, limit: { type: "string" }, "show-notes": { type: "boolean", default: false },
      worker: { type: "string" }, confirm: { type: "boolean", default: false }, out: { type: "string" }
    }
  });
  const [command, sub, ...rest] = positionals;
  const out = (text, data) => stdout.write(`${o.json ? JSON.stringify(data ?? text, null, 2) : text}\n`);
  if (o.help || !command || command === "help") return out(HELP, { help: HELP });

  const now = o.now ? new Date(o.now) : new Date();
  if (Number.isNaN(now.getTime())) fail("--now must be an ISO date-time.");
  const storePath = resolveStore(o.store, "CREWWELL_STORE", DEFAULT_STORE);
  const store = readStore(storePath, EMPTY);
  if (!Array.isArray(store.checkins)) fail("Data file has no checkins array.");
  const checkins = store.checkins.map((c) => core.normalizeCheckin(c, randomUUID));
  const save = () => writeStore(storePath, store);
  const days = o.days ? Number.parseInt(o.days, 10) : 0;
  if (o.days && !(days > 0)) fail("--days must be a positive number.");
  const filterOpts = { crew: o.crew ? canonical(store.crews, o.crew, "crew") : "all", site: o.site ? canonical(store.sites, o.site, "site") : "all", days, now };

  switch (command) {
    case "checkin": {
      if (o.name && o.anonymous) fail("Use either --name or --anonymous, not both.");
      const c = core.createCheckin(
        {
          crew: o.crew ? canonical(store.crews, o.crew, "crew") : "",
          site: o.site ? canonical(store.sites, o.site, "site") : "",
          stress: o.stress,
          fatigue: o.fatigue,
          safetyReady: o["safety-ready"] ?? "yes",
          incidentRecent: o.incident ?? "no",
          workerName: o.name,
          anonymous: o.anonymous,
          notes: o.notes
        },
        { id: randomUUID(), now }
      );
      store.checkins = [c, ...store.checkins];
      save();
      const flags = [];
      if (core.isHighRisk(c)) flags.push("high-risk check-in");
      if (c.safetyReady === "no") flags.push("NOT safety-ready — follow up before tasks start");
      if (c.incidentRecent === "yes") flags.push("near-miss/incident reported — make sure it is recorded in the site's incident process");
      const urgent = core.needsUrgentSignpost(c.notes);
      const text = [`Recorded check-in for ${c.anonymous ? "an anonymous worker" : c.workerName} (${c.crew}, ${c.site}): stress ${c.stress}, fatigue ${c.fatigue}.`];
      if (flags.length) text.push(`Flags: ${flags.join("; ")}.`);
      if (urgent) text.push("", "⚠ The notes suggest this person may be at risk. Check on them in person today.", SIGNPOST);
      return out(text.join("\n"), { checkin: c, flags, urgentSignpost: urgent, signpost: urgent ? SIGNPOST : undefined });
    }
    case "dashboard": {
      const items = core.filterCheckins(checkins, filterOpts);
      const a = core.analyze(items);
      const scope = [filterOpts.crew !== "all" ? `crew ${filterOpts.crew}` : "", filterOpts.site !== "all" ? `site ${filterOpts.site}` : "", days ? `last ${days} day(s)` : "all time"].filter(Boolean).join(", ");
      const small = items.length > 0 && items.length < core.MIN_GROUP_SIZE && (filterOpts.crew !== "all" || filterOpts.site !== "all");
      const text = [
        `CrewWell dashboard — ${scope}`,
        fmtStats(a.stats),
        small ? `Note: only ${items.length} check-in(s) in this group — individuals may be identifiable; share with care.` : "",
        "",
        "Trend alerts:", bullet(a.alerts.map(t)),
        "Recommendations:", bullet(a.recommendations.map(t)),
        "Supervisor nudges:", bullet(a.nudges.map(t)),
        `Incident correlation: ${t(a.incidentCorrelation)}`,
        "Wellbeing referrals:", bullet(a.referrals.map(t))
      ].filter((l, i) => l !== "" || i === 3);
      return out(text.join("\n"), { scope, ...a, messages: { alerts: a.alerts.map(t), recommendations: a.recommendations.map(t), nudges: a.nudges.map(t), incidentCorrelation: t(a.incidentCorrelation), referrals: a.referrals.map(t) } });
    }
    case "breakdown": {
      const by = o.by ?? "crew";
      if (!["crew", "site"].includes(by)) fail("--by must be crew or site.");
      const minGroup = o["min-group"] ? Math.max(3, Number.parseInt(o["min-group"], 10) || core.MIN_GROUP_SIZE) : core.MIN_GROUP_SIZE;
      const rows = core.breakdown(core.filterCheckins(checkins, filterOpts), by, minGroup);
      const text = rows.map((r) => (r.suppressed && r.avgStress === undefined ? `${r.name}: ${r.total} check-in(s) — too few to show` : `${r.name}: ${fmtStats(r)}`)).join("\n");
      return out(`${text || "No check-ins."}\n(Groups under ${minGroup} check-ins are combined to protect anonymity.)`, { by, minGroup, rows });
    }
    case "brief": {
      const opts = { ...filterOpts, days: days || 1 };
      const items = core.filterCheckins(checkins, opts);
      const a = core.analyze(items);
      const notReady = items.filter((i) => i.safetyReady === "no").length;
      const text = [
        `Supervisor briefing — ${opts.site !== "all" ? opts.site : "all sites"}, last ${opts.days} day(s)`,
        fmtStats(a.stats),
        notReady ? `${notReady} worker(s) reported NOT safety-ready: follow up individually and privately before tasks start.` : "Everyone who checked in reported safety-ready.",
        "",
        "Do today:", bullet([...new Set([...a.nudges, ...a.recommendations].map(t))]),
        "",
        "(No names are included. Use `list` only if a named follow-up is needed and appropriate.)"
      ];
      return out(text.join("\n"), { ...a, notReady });
    }
    case "list": {
      const limit = Math.min(500, Math.max(1, Number.parseInt(o.limit ?? "20", 10) || 20));
      const items = core.filterCheckins(checkins, filterOpts).sort((x, y) => y.timestamp.localeCompare(x.timestamp)).slice(0, limit);
      const shown = items.map((i) => (o["show-notes"] ? i : { ...i, notes: i.notes ? "(hidden)" : "" }));
      const text = shown.map((i) => `${i.timestamp.slice(0, 16).replace("T", " ")} ${i.crew} / ${i.site} — ${i.workerName}: stress ${i.stress}, fatigue ${i.fatigue}, ${i.safetyReady === "yes" ? "ready" : "NOT READY"}${i.incidentRecent === "yes" ? ", incident" : ""}${i.notes ? ` — notes: ${i.notes}` : ""}`);
      return out(text.join("\n") || "No check-ins.", { checkins: shown });
    }
    case "crews":
    case "sites": {
      const key = command;
      const kind = command.slice(0, -1);
      const defaults = key === "crews" ? core.DEFAULT_CREWS : core.DEFAULT_SITES;
      const name = rest.join(" ").trim() || undefined;
      if (sub === "add") {
        if (!name) fail(`${key} add needs a name.`);
        if (store[key].some((x) => x.toLowerCase() === name.toLowerCase())) fail(`${name} already exists.`);
        store[key].push(name.slice(0, 80));
        save();
      } else if (sub === "remove") {
        const match = canonical(store[key], name, kind);
        store[key] = store[key].filter((x) => x !== match);
        save();
      } else if (sub === "reset") {
        store[key] = [...defaults];
        save();
      } else if (sub) fail(`${key} takes add, remove or reset.`);
      return out(`${key[0].toUpperCase() + key.slice(1)}: ${store[key].join(", ")}`, { [key]: store[key] });
    }
    case "erase": {
      if (!o.worker) fail("erase needs --worker NAME.");
      const target = o.worker.trim().toLowerCase();
      const matches = store.checkins.filter((c) => !c.anonymous && String(c.workerName).toLowerCase() === target);
      if (!o.confirm) return out(`${matches.length} check-in(s) are recorded under "${o.worker}". Re-run with --confirm to delete them permanently.`, { matches: matches.length, deleted: 0 });
      store.checkins = store.checkins.filter((c) => !matches.includes(c));
      save();
      return out(`Deleted ${matches.length} check-in(s) recorded under "${o.worker}".`, { deleted: matches.length });
    }
    case "export": {
      if (!o.out) fail("export needs --out FILE.json");
      return out(`Wrote ${writeOutput(o.out, JSON.stringify({ exportedAt: now.toISOString(), crews: store.crews, sites: store.sites, checkins }, null, 2))}`, { file: o.out });
    }
    case "import": {
      if (!sub) fail("import needs a file.");
      let parsed;
      try {
        parsed = JSON.parse(fs.readFileSync(sub, "utf8"));
      } catch (error) {
        fail(`Cannot read ${sub}: ${error.message}`);
      }
      const incoming = Array.isArray(parsed) ? parsed : parsed?.checkins;
      if (!Array.isArray(incoming)) fail("File has no check-ins (expected an array or { checkins: [...] }).");
      const ids = new Set(store.checkins.map((c) => c.id));
      const fresh = incoming.filter((c) => c && typeof c === "object" && c.crew && c.site).map((c) => core.normalizeCheckin(c, randomUUID)).filter((c) => !ids.has(c.id));
      for (const c of fresh) {
        if (!store.crews.includes(c.crew)) store.crews.push(c.crew);
        if (!store.sites.includes(c.site)) store.sites.push(c.site);
      }
      store.checkins = [...fresh, ...store.checkins].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
      save();
      return out(`Imported ${fresh.length} check-in(s); skipped ${incoming.length - fresh.length}.`, { imported: fresh.length });
    }
    case "support":
      return out(SIGNPOST, { signpost: SIGNPOST });
    default:
      fail(`Unknown command "${command}". Run with --help.`);
  }
  return undefined;
}

if (isDirectRun(import.meta.url, fileURLToPath)) mainWrapper(run, core.ValidationError);
