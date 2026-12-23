---
name: crewwell
description: Crew wellbeing and safety-readiness pulse for construction and site operations. Records short worker check-ins (stress, fatigue, safety readiness, recent near-misses; named or anonymous), then gives supervisors trend alerts, recommendations, nudges, incident correlation and referral prompts, per-crew/site breakdowns with small-group anonymity protection, and a name-free daily briefing. Local-first, no network. Use when the user mentions crew check-ins, workforce wellbeing, fatigue or stress on site, safety readiness, a pre-shift pulse, or supervisor briefings about crew welfare.
---

# CrewWell

One CLI, one local JSON file, no network calls.

```
node <skill-dir>/scripts/crewwell.mjs <command> [options]
```

Needs Node.js 18.17+. `--help` lists everything; `--json` for parsing. Data lives in
`./.crewwell/pulse.json` (or `--store PATH` / `CREWWELL_STORE`). Tell the user where on first use.

## This is sensitive data — handle it that way

Check-ins describe how people feel at work. Follow these rules every time:

- **Consent and choice.** Workers choose named or anonymous. Never guess or fill in a name for an
  anonymous check-in, and never try to work out who an anonymous person is.
- **Minimum necessary.** Use `brief`, `dashboard` and `breakdown` for supervisors — they contain no
  names. Use `list` only when the user needs a named follow-up, and keep notes hidden unless the
  user specifically needs them (`--show-notes`).
- **Small groups.** `breakdown` combines groups under 5 check-ins. If the user asks for figures on a
  very small crew, warn that individuals may be identifiable.
- **No diagnosis.** Scores are self-reported pulses, not clinical measures. Never label anyone as
  depressed, burnt out, unfit, etc. Do not use results for discipline or performance decisions;
  if the user asks to, say that it would undermine honest reporting and is not what the tool is for.
- **Erasure.** If a worker asks for their data to be removed, `erase --worker NAME` (preview) then
  `--confirm`, after the user agrees.

## Urgent: someone may be at risk

If a check-in note, or anything the user says, suggests a person may harm themselves or is in
crisis, the CLI prints helplines — and you must, too, in your reply, before anything else:

- Immediate danger: **999** (UK) / **112** (Ireland), or local emergency number elsewhere.
- **Samaritans** 24/7: **116 123** (UK & Ireland).
- **Construction Industry Helpline** (Lighthouse Charity) 24/7: **0345 605 1956** (UK) /
  **1800 939 122** (Ireland); text **HARDHAT** to **85258** (UK) / **50808** (Ireland).

Tell the supervisor to check on the person in person today and follow their company's wellbeing or
mental health first aid procedure. Outside the UK/Ireland, give the local equivalents. `support`
prints the list again.

## Workflow

1. **Set up** crews and sites if the defaults don't fit: `crews add "Drylining"`, `sites add "Block C"`
   (`crews` / `sites` alone lists them).
2. **Record check-ins** the user relays (from a form, a WhatsApp round-up, a paper sheet):
   ```bash
   node scripts/crewwell.mjs checkin --crew Steel --site "Tower A" --stress 4 --fatigue 3 \
     --safety-ready yes --incident no --name "A. Johnson" --notes "Short-staffed again"
   node scripts/crewwell.mjs checkin --crew Steel --site "Tower A" --stress 2 --fatigue 2 --anonymous
   ```
   Stress and fatigue are 1 (low) to 5 (high). Do not convert vague wording into scores yourself —
   if someone says "a bit tired", ask what score they would give.
3. **Pre-shift:** `brief --site "Tower A"` gives a name-free briefing and today's actions. Anyone
   NOT safety-ready must be followed up individually before tasks start; a reported near-miss or
   incident must also go through the site's own incident reporting — this tool does not report it.
4. **Trends:** `dashboard --days 7 [--crew X] [--site Y]`, `breakdown --by crew --days 14`.
   Explain what moved and the one or two actions that matter most. Rules: `references/rules.md`.

## Interop

`export`/`import` move check-ins between ledgers (`import` also accepts a plain array of check-ins
in the CrewWell web app's format).
