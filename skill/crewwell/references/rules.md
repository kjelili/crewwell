# CrewWell rules

High-risk check-in: stress ≥ 4 **or** fatigue ≥ 4 **or** not safety-ready.

| Output | Rule |
|---|---|
| Alert: stress rising | Average stress of the latest 3 check-ins is ≥ 0.8 above the 3 before |
| Alert: fatigue rising | Same rule for fatigue |
| Alert: not safety-ready | Any of the latest 3 check-ins is not safety-ready |
| Recommendation: rebalance | Average stress ≥ 3.5 |
| Recommendation: stagger breaks | Average fatigue ≥ 3.5 |
| Recommendation: readiness follow-up | Any not-safety-ready check-in |
| Recommendation: participation | Fewer than 5 check-ins |
| Nudge: walkthrough | 2 or more high-risk check-ins |
| Nudge: safety debrief | Any near-miss/incident flag |
| Nudge: psychological safety | 60%+ of check-ins anonymous |
| Nudge: coverage | Fewer than 8 check-ins |
| Incident correlation | High-risk rate with vs without an incident flag; ±10 points is reported as higher/lower. Needs ≥ 5 check-ins on each side |
| Referral: EAP | Average stress ≥ 3.5 |
| Referral: fatigue | Average fatigue ≥ 3.5 |
| Referral: safety coaching | Any incident flag or not-safety-ready |

`breakdown` folds any crew or site with fewer than 5 check-ins (configurable, minimum 3) into
"Other (small groups)", and hides its figures if that combined group is still under the threshold.

These are prompts for a supervisor's judgement, not clinical or HR assessments.
