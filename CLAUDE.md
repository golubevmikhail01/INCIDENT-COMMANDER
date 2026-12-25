# CLAUDE.md

## Project

**AI Incident Commander** — diploma project for the Tel-Ran Full-Stack course.
Solo developer. Time frame: 06.12.2026 – end of January 2027 (8 weeks).

The system watches running services, notices failures, explains the cause,
suggests a fix, and runs the fix only with a human's approval (or under a
written policy). Every action goes to an audit log.

It follows **LORM** (Layered Operational Responsibility Model), levels L0–L5.
Spec: `docs/SPEC.md` (v2.0.2, copy of `github.com/Argyronix/lorm`). It is the
source of truth for LORM rules — check it before writing Commander code.
Policy files must validate against `docs/lorm-policy.schema.json`; an example
policy is `docs/full.lorm-policy.yaml`. A Russian translation of the spec is
in `../SPEC.ru.md` (outside the repo).

| Level | The system… | Who allows it |
| :-: | --- | --- |
| L0 | knows the services and their dependencies | nobody needed |
| L1 | watches metrics and `/health` | nobody needed |
| L2 | explains the cause, with evidence and confidence | nobody needed |
| L3 | suggests a fix: risk, rollback, alternatives, "do nothing" | a human decides |
| L4 | runs the fix after approval | a human, every time |
| L5 | runs a known fix on its own | a written policy (version, expiry, 2 signatures) |

Levels belong to single actions (capabilities), never to the whole system.

### Grading checklist (from the course slides)

- Every L2 finding has evidence and a confidence level.
- Every L3 suggestion names the risk, the rollback, and the "do nothing" option.
- Every L4 action is approved one by one and logged: who, what, when.
- L5 (optional): a written, versioned, expiring policy — not a settings checkbox.
- A bad result lowers the level automatically — this must be shown in the demo.
- Deliverables: a working demo + a level manifest (action → level → who allows it).

## Layout

```
incident-commander/
├── shop/          test shop — the "patient" (see docs/Shop.md)
│   ├── orders/    Node.js + Express, MongoDB — main service, calls the others
│   ├── inventory/ Node.js + Express, PostgreSQL — stock, reservations
│   ├── payments/  Python (FastAPI), SQLite — fake payments, idempotency keys
│   └── loadgen/   Node.js — fake customers, live traffic for the Commander
├── commander/     the Incident Commander (Node.js backend + React dashboard)
├── prometheus/    prometheus.yml — which services Prometheus reads, every 5 s
├── tests/         integration tests for the shop (node:test, run against the running shop)
├── docs/          Shop.md, journal.md, chaos.md, metrics.md
├── chaos.sh       buttons to break the shop and to heal it (see docs/chaos.md)
└── docker-compose.yml
```

Planned stack: Docker Compose, Prometheus (metrics), `dockerode` (Docker API),
MongoDB for the Commander's incidents and audit log, React dashboard.
Policy format: LORM JSON Schema; own policy engine in Node.js (the reference
LORM engine is a Claude Code plugin, not a library).

Not in scope: Kubernetes, Grafana, user login, machine learning, fancy design,
a shop UI.

## Decisions so far

- Shop = sportswear store. No UI, only an API. The "customer" is a load generator.
- orders → payments timeout: 5 seconds.
- Three failures: payments slow (10 s delay), inventory database stopped,
  bad orders release (`BUG_MODE=1`, ~30% errors — a restart does not fix it).
- payments is edited in PyCharm (only the `shop/payments/` folder); everything
  else in WebStorm.

## Plan

| Week | Goal |
| :-: | --- |
| 1 (06–12.12) | Shop: 3 services with `/health`, Docker Compose, load generator, failures by hand |
| 2 | Prometheus, metrics, chaos buttons |
| 3 | Skeleton of the whole chain on one failure (key milestone) |
| 4 | All 3 failures, L2 with evidence and confidence, L3 suggestions |
| 5 | Dashboard: service map, incidents, audit log, level manifest |
| 6 | L5 policy + automatic demotion |
| 7 | Buffer; optional: LLM explanations, AWS deploy, tests |
| 8 | Demo script, README, defense rehearsals |

## How to work with the user

- Talk to the user in **Russian**. They are a course graduate, new to real projects.
- Write all project docs, code comments, and commit messages in **simple English**, no jargon.
- Act as a **mentor, not a ghostwriter**. The user writes the code so they can
  defend it. Explain, give hints, review their code, point to what to look up.
  Write code for them only when they clearly ask for it.
- Keep scope small. Push back on features that do not help the demo.
- The user keeps a daily `docs/journal.md` and commits every day; remind them if they forget.
