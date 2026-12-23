// CrewWell core — shared by the web app (src/main.js) and the agent skill.
// Pure functions: no DOM, no storage, no network. Messages are returned as copy
// keys so the web app can translate them; the skill renders the English copy.

export const DEFAULT_CREWS = [
  "Steel", "Concrete", "Electrical", "Logistics", "Scaffolding",
  "Plumbing", "HVAC", "Roofing", "Painting", "Demolition",
  "Carpentry", "Welding", "Heavy Equipment", "Safety & Compliance",
  "Site Preparation"
];
export const DEFAULT_SITES = ["North Yard", "Tower A", "West Access", "Plant Room"];

/** Groups smaller than this are not broken out separately, to protect anonymity. */
export const MIN_GROUP_SIZE = 5;
/** Fewer check-ins than this on either side makes an incident comparison meaningless. */
export const MIN_CORRELATION_SAMPLE = 5;

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
  }
}

export const EN = Object.freeze({
  emptyCheckins: "No check-ins available yet.",
  noCriticalAlerts: "No critical trend alerts right now. Continue daily monitoring.",
  alertStressRise: "Stress trend is rising sharply in the latest cycle.",
  alertFatigueRise: "Fatigue trend is rising and may impact shift performance.",
  alertSafetyNo: "At least one recent check-in flagged not safety-ready.",
  recoStress: "Run a short supervisor huddle and rebalance high-pressure tasks.",
  recoFatigue: "Stagger breaks and assign lower-risk activities for fatigued crews.",
  recoSafety: "Conduct immediate readiness follow-up with flagged workers.",
  recoParticipation: "Increase check-in participation to improve trend reliability.",
  recoMaintain: "Maintain current plan and keep daily pulse check-ins active.",
  nudgeRapid: "Trigger a 10-minute supervisor walkthrough this shift.",
  nudgeIncident: "Schedule an end-of-shift safety debrief.",
  nudgeTrust: "High anonymous usage detected. Reinforce psychological safety.",
  nudgeCoverage: "Participation is low. Remind crew leads before shift start.",
  nudgeSteady: "Nudges are stable. Keep monitoring.",
  incidentNoSignals: "No incident-linked check-ins yet.",
  incidentTooFew: "Too few check-ins to compare incident and non-incident groups yet.",
  incidentHigherRisk: "High-risk rate is {diff}% higher when incidents are reported ({withRate}% vs {withoutRate}%).",
  incidentLowerRisk: "High-risk rate is {diff}% lower when incidents are reported ({withRate}% vs {withoutRate}%).",
  incidentNeutral: "Incident and non-incident check-ins show similar high-risk rates ({withRate}% vs {withoutRate}%).",
  referralEap: "Employee Assistance referral: prioritize stress support.",
  referralFatigue: "Fatigue support referral: activate rest-and-rotation guidance.",
  referralSafety: "Safety coaching referral: follow up with not-ready or incident-exposed workers.",
  referralPreventive: "Preventive wellness: continue monthly resilience talks.",
  noReferrals: "No immediate referrals required."
});

export function formatMessage(copy, message) {
  const template = copy[message.key] ?? message.key;
  return Object.entries(message.vars ?? {}).reduce((text, [k, v]) => text.replaceAll(`{${k}}`, String(v)), template);
}

export function average(values) {
  return values.length === 0 ? 0 : values.reduce((s, v) => s + v, 0) / values.length;
}

export function percentage(count, total) {
  return total ? Math.round((count / total) * 100) : 0;
}

export function isHighRisk(item) {
  return item.stress >= 4 || item.fatigue >= 4 || item.safetyReady === "no";
}

function score(value, field) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new ValidationError(`${field} must be a whole number from 1 to 5.`);
  return n;
}

function yesNo(value, field) {
  const v = String(value ?? "").toLowerCase();
  if (v === "yes" || v === "y" || v === "true") return "yes";
  if (v === "no" || v === "n" || v === "false") return "no";
  throw new ValidationError(`${field} must be yes or no.`);
}

/** Validate a new check-in (strict). */
export function createCheckin(input, { id, now = new Date(), ownerId = "", ownerName = "" } = {}) {
  const anonymous = Boolean(input.anonymous);
  const workerName = anonymous ? "Anonymous" : String(input.workerName ?? "").trim().slice(0, 80);
  const crew = String(input.crew ?? "").trim().slice(0, 80);
  const site = String(input.site ?? "").trim().slice(0, 80);
  if (!crew) throw new ValidationError("crew is required.");
  if (!site) throw new ValidationError("site is required.");
  if (!anonymous && !workerName) throw new ValidationError("A worker name is required unless the check-in is anonymous.");
  return {
    id: id ?? globalThis.crypto.randomUUID(),
    timestamp: new Date(now).toISOString(),
    ownerId,
    ownerName,
    workerName,
    anonymous,
    crew,
    site,
    stress: score(input.stress, "stress"),
    fatigue: score(input.fatigue, "fatigue"),
    safetyReady: yesNo(input.safetyReady ?? "yes", "safetyReady"),
    incidentRecent: yesNo(input.incidentRecent ?? "no", "incidentRecent"),
    notes: String(input.notes ?? "").trim().slice(0, 1000)
  };
}

/** Lenient upgrade of stored records (same behaviour as the web app's normalizeCheckin). */
export function normalizeCheckin(item, makeId = () => globalThis.crypto.randomUUID()) {
  const clamp = (v) => Math.min(5, Math.max(1, Number(v) || 1));
  return {
    id: String(item.id || makeId()),
    timestamp: item.timestamp ? new Date(item.timestamp).toISOString() : new Date().toISOString(),
    ownerId: String(item.ownerId || ""),
    ownerName: String(item.ownerName || ""),
    workerName: String(item.workerName || "Anonymous"),
    anonymous: Boolean(item.anonymous),
    crew: String(item.crew || ""),
    site: String(item.site || ""),
    stress: clamp(item.stress),
    fatigue: clamp(item.fatigue),
    safetyReady: item.safetyReady === "no" ? "no" : "yes",
    incidentRecent: item.incidentRecent === "yes" ? "yes" : "no",
    notes: String(item.notes || "")
  };
}

export function filterCheckins(checkins, { crew = "all", site = "all", days = 0, now = new Date() } = {}) {
  const minTime = Number(days) > 0 ? new Date(now).getTime() - Number(days) * 86400000 : null;
  return checkins.filter(
    (i) =>
      (crew === "all" || i.crew === crew) &&
      (site === "all" || i.site === site) &&
      (minTime === null || new Date(i.timestamp).getTime() >= minTime)
  );
}

export function computeStats(checkins) {
  return {
    total: checkins.length,
    avgStress: average(checkins.map((i) => i.stress)),
    avgFatigue: average(checkins.map((i) => i.fatigue)),
    readiness: percentage(checkins.filter((i) => i.safetyReady === "yes").length, checkins.length),
    highRisk: checkins.filter(isHighRisk).length,
    incidents: checkins.filter((i) => i.incidentRecent === "yes").length
  };
}

const m = (key, vars) => (vars ? { key, vars } : { key });

export function computeAlerts(checkins) {
  if (!checkins.length) return [m("emptyCheckins")];
  const sorted = [...checkins].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  const latest = sorted.slice(0, 3);
  const previous = sorted.slice(3, 6);
  const alerts = [];
  if (previous.length && average(latest.map((i) => i.stress)) - average(previous.map((i) => i.stress)) >= 0.8) alerts.push(m("alertStressRise"));
  if (previous.length && average(latest.map((i) => i.fatigue)) - average(previous.map((i) => i.fatigue)) >= 0.8) alerts.push(m("alertFatigueRise"));
  if (latest.some((i) => i.safetyReady === "no")) alerts.push(m("alertSafetyNo"));
  return alerts.length ? alerts : [m("noCriticalAlerts")];
}

export function computeRecommendations(checkins) {
  const recos = [];
  if (average(checkins.map((i) => i.stress)) >= 3.5) recos.push(m("recoStress"));
  if (average(checkins.map((i) => i.fatigue)) >= 3.5) recos.push(m("recoFatigue"));
  if (checkins.some((i) => i.safetyReady === "no")) recos.push(m("recoSafety"));
  if (checkins.length < 5) recos.push(m("recoParticipation"));
  return recos.length ? recos : [m("recoMaintain")];
}

export function computeNudges(checkins) {
  if (!checkins.length) return [m("emptyCheckins")];
  const nudges = [];
  if (checkins.filter(isHighRisk).length >= 2) nudges.push(m("nudgeRapid"));
  if (checkins.some((i) => i.incidentRecent === "yes")) nudges.push(m("nudgeIncident"));
  if (checkins.filter((i) => i.anonymous).length / checkins.length >= 0.6) nudges.push(m("nudgeTrust"));
  if (checkins.length < 8) nudges.push(m("nudgeCoverage"));
  return nudges.length ? nudges : [m("nudgeSteady")];
}

/**
 * Compare the high-risk rate of incident vs non-incident check-ins. Returns a
 * "too few" message when either side is smaller than MIN_CORRELATION_SAMPLE
 * (the web app used to report a % difference from a single check-in).
 */
export function computeIncidentCorrelation(checkins, minSample = MIN_CORRELATION_SAMPLE) {
  if (!checkins.length) return m("emptyCheckins");
  const withIncident = checkins.filter((i) => i.incidentRecent === "yes");
  const without = checkins.filter((i) => i.incidentRecent !== "yes");
  if (!withIncident.length) return m("incidentNoSignals");
  if (withIncident.length < minSample || without.length < minSample) return m("incidentTooFew");
  const withRate = percentage(withIncident.filter(isHighRisk).length, withIncident.length);
  const withoutRate = percentage(without.filter(isHighRisk).length, without.length);
  const delta = Math.round(withRate - withoutRate);
  const vars = { diff: String(Math.abs(delta)), withRate: String(withRate), withoutRate: String(withoutRate) };
  if (delta >= 10) return m("incidentHigherRisk", vars);
  if (delta <= -10) return m("incidentLowerRisk", vars);
  return m("incidentNeutral", { withRate: vars.withRate, withoutRate: vars.withoutRate });
}

export function computeReferrals(checkins) {
  if (!checkins.length) return [m("noReferrals")];
  const refs = [];
  if (average(checkins.map((i) => i.stress)) >= 3.5) refs.push(m("referralEap"));
  if (average(checkins.map((i) => i.fatigue)) >= 3.5) refs.push(m("referralFatigue"));
  if (checkins.some((i) => i.incidentRecent === "yes" || i.safetyReady === "no")) refs.push(m("referralSafety"));
  return refs.length ? refs : [m("referralPreventive")];
}

export function analyze(checkins) {
  return {
    stats: computeStats(checkins),
    alerts: computeAlerts(checkins),
    recommendations: computeRecommendations(checkins),
    nudges: computeNudges(checkins),
    incidentCorrelation: computeIncidentCorrelation(checkins),
    referrals: computeReferrals(checkins)
  };
}

/**
 * Per-crew or per-site breakdown. Groups with fewer than `minGroup` check-ins are
 * folded into "Other (small groups)" so individuals cannot be singled out.
 */
export function breakdown(checkins, by = "crew", minGroup = MIN_GROUP_SIZE) {
  const groups = new Map();
  checkins.forEach((i) => {
    const key = i[by] || "(unspecified)";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  const rows = [];
  const small = [];
  for (const [name, items] of groups) {
    if (items.length >= minGroup) rows.push({ name, ...computeStats(items) });
    else small.push(...items);
  }
  if (small.length) {
    rows.push({ name: "Other (small groups)", suppressed: true, ...(small.length >= minGroup ? computeStats(small) : { total: small.length }) });
  }
  return rows.sort((a, b) => (b.highRisk ?? -1) - (a.highRisk ?? -1));
}

/**
 * Wording in notes that suggests someone may be at risk of harm. Used only to
 * prompt the person using the tool to signpost support; never stored as a label.
 */
const DISTRESS = /\b(suicid\w*|kill (my|him|her)self|end (it|my life)|self[- ]harm|hurt (my|him|her)self|can'?t go on|no reason to live|want to die|better off dead)\b/i;

export function needsUrgentSignpost(text) {
  return DISTRESS.test(String(text ?? ""));
}
