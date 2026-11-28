# AI Estate Agent — Design

**Date:** 2026-11-28
**Status:** Approved design, v1 scope

## Summary

An AI agent inside Cohold that manages a landlord's properties by reacting to triggers. v1 is built around **tenant email triage**: read emails from known tenants, log them as Cases against the property, flag repairs, draft replies, and source contractors. Self-assessment tax prep and WhatsApp come later on the same foundation.

### Decisions

| Topic | Decision |
|---|---|
| Audience | Single landlord (self-hosted) first; everything keyed per user so it can become a product feature |
| Autonomy | Tiered by action: low-risk actions auto, outward/money/legal actions need approval; user-adjustable policy |
| v1 workflow | Tenant email triage (tax self-assessment next) |
| Email integration | IMAP + SMTP with an app password (Gmail/Outlook/Fastmail). Drafts saved via IMAP APPEND |
| Contractor sourcing | Own directory first, then Google Places, then LLM web search over trade directories |
| Runtime | Deterministic workflows with LLM steps, in-process; open-ended read+draft-only loop as fallback for unclear cases |
| Models | Claude Haiku 5.5 for triage (classify/extract); Claude Opus 5.5 for drafting, ranking, fallback loop |

### Out of scope for v1

WhatsApp, tax-year/self-assessment workflow, Gmail/Outlook OAuth, push notifications, multi-landlord billing.

---

## 1. Architecture and core concepts

```
 Triggers                Engine (server/src/agent/)                 Outputs
 ─────────               ──────────────────────────────            ───────
 IMAP watcher ─┐                                                    Case / notes (auto)
 Scheduler ────┼──▶ AgentJob queue ──▶ Workflow runner ──▶ Action ──▶ Approval inbox
 Manual "ask" ─┘    (SQLite table)     (steps + LLM calls)   gate    IMAP Drafts / SMTP
                                              │                     Landlord notifications
                                         AgentRun log
```

New Prisma models:

- **Integration** — per-user connected account (`type: "imap"` now; WhatsApp later). Encrypted credentials (existing `server/src/services/encryption.ts`), sync state (last UID), status (`active | error | paused`).
- **AgentJob** — a fired trigger awaiting processing, e.g. `{type: "email.received", payload: {messageUid}}`. Fields: status (`pending | claimed | done | failed | dead`), attempts, `claimedAt` (lease), `idempotencyKey` (unique), `runAfter`.
- **AgentRun** — one workflow execution: workflow name, steps log (JSON), LLM inputs/outputs, token usage and cost, final status. The audit trail.
- **AgentAction** — something the agent wants to do: `create_case`, `add_case_note`, `notify_landlord`, `send_ack`, `draft_reply`, `send_reply`, `request_quote`, `accept_quote`, `add_contractor`. Status: `proposed | approved | rejected | sending | sent | failed | executed`. Has a risk tier.
- **ActionPolicy** — per user per action type: `auto | approve | off`. Defaults seeded; some rows locked.
- **Approval** — represented by AgentAction in `proposed` state with `requiresApproval`; stores edits made by the user and rejection reason (kept as feedback).

Workflows are TypeScript modules registered in a registry (same pattern as the onboarding registry). A workflow declares the triggers it handles and its steps. A step either calls the LLM (structured output validated by Zod schemas in `shared/validation/agent/`) or proposes an AgentAction. **No workflow calls an outbound API directly** — every side effect goes through the action gate, which applies ActionPolicy.

## 2. Tenant email triage workflow

1. **Intake.** IMAP watcher (IDLE, 5-minute poll fallback) fetches headers only. If the sender matches `Tenant.email` (or an alias), fetch body + attachments and enqueue `email.received` with idempotency key `Message-ID + workflow`. Other mail is never sent to the LLM. Property resolved via the tenant's active Lease; with several active leases, the LLM picks from the email content and confidence is recorded.
2. **Threading.** If `In-Reply-To`/`References` matches a message already on a Case, attach to that Case instead of opening a new one.
   - New model **Case**: property, tenant, type, urgency, status (`open → awaiting_contractor → scheduled → resolved`), and a timeline of **CaseMessage** / actions / notes.
3. **Classify** (one structured call, Haiku 5.5): category `repair | rent_payment | notice_to_quit | complaint | access_request | general | unclear`; for repairs, urgency `emergency | urgent | routine` and trade; summary; photo attachments as evidence; confidence scores.
   - Emergency examples: gas, no heat/hot water in winter, major leak, security, electrical danger.
4. **Route.**
   - **repair** → open Case, notify landlord (emergency bypasses quiet hours), auto acknowledgement to tenant, start contractor sourcing.
   - **notice_to_quit / complaint** → flag only; holding reply drafted at most.
   - **rent_payment** → look up recent transactions for the lease, draft factual reply.
   - **unclear** / low confidence → fallback read+draft-only loop.

### Default policies

| Action | Default |
|---|---|
| Log email / open Case / add notes | auto |
| Notify landlord | auto |
| Acknowledgement to tenant ("received, logged, we'll be in touch") | auto |
| Any other reply to tenant | approve |
| Contact contractor (`request_quote`) | approve |
| Anything mentioning money, deposits, or legal terms (`accept_quote`, etc.) | approve — **locked**, cannot be set to auto |

Drafts are saved into the user's IMAP Drafts folder, threaded with `In-Reply-To`, and mirrored in the approval inbox, where "Approve" sends via SMTP. Auto actions send immediately.

## 3. Contractor sourcing

**Contractor** model: name, trades[], phone, email, areas (postcode districts), credentials (Gas Safe number, NICEIC), rate notes, `preferred`, own rating (1–5). **CaseContractor**: quoted, hired, cost, outcome — feeds ranking.

**Sources** behind `ContractorSource.search({trade, location, urgency}) → Candidate[]`:

1. **Directory** — matching trade covering the property's postcode district.
2. **Google Places (New) text search** — rating, review count, phone, website, distance.
3. **Web search** — Claude `web_search_20260209` restricted to trade directories (Checkatrade, MyBuilder, TrustATrader, Yell); extracted results marked *unverified*.

**Merge and rank.** Dedupe by normalised phone, website domain, fuzzy name. Directory contractors first (preferred, then good history), then rating × log(review count), then distance. Credential filter: gas jobs exclude or flag ("verify on Gas Safe register") anyone without a Gas Safe number. Shortlist of 3–5 shown on the Case.

**Quote requests (approval).**
- With email: draft quote request containing summary, tenant photos, **postcode district only** (full address only after hire), access windows. Batch-sent on approval.
- Phone only: one-tap call link + short script.
- Emergency: skip quotes; notify landlord with top pick and number to call now.

**Follow-through.** Mail from shortlisted contractors → `contractor.replied` job → extract price/availability onto Case → propose `accept_quote` (locked approve). Accepting sets Case to `scheduled`, drafts tenant access confirmation, offers `add_contractor` for found contractors, and later prompts to log the invoice as a Transaction.

**Cost cap.** Per-user monthly budget for Places + LLM, tracked from AgentRun. When hit, sourcing drops to directory-only.

## 4. Approval inbox and notifications

**`/agent` page**, three tabs:
- **Inbox** — pending approvals, emergencies first. Card: what, why (rationale + AgentRun link), exact content. Buttons: Approve, Edit & approve (edits saved as feedback), Reject (optional reason).
- **Cases** — open Cases by status; Case detail shows the timeline.
- **Activity** — auto actions, with Undo where possible (reopen/delete Case; sent mail can't be undone). Dead jobs with Retry.

Property and tenant pages get an "Agent" panel listing their open Cases.

**Settings → Agent:** IMAP/SMTP connection with test button; policy table (locked rows greyed); quiet hours; monthly budget and spend; signature; **Pause agent** master switch (intake still logs, nothing acts).

**Notifications to landlord:**
- Emergency → immediate email via the existing outbound email service (not the user's IMAP), ignoring quiet hours, with Case deep link and top contractor's number.
- Everything else → in-app badge + optional daily digest of pending approvals and auto actions.
- Approvals untouched for 24h → one reminder in the digest. **Never escalates to auto.**

New composed components: ApprovalCard, CaseTimeline, PolicyTable, ContractorShortlist — each with `*.stories.tsx`. Reuse `primitives/`.

## 5. LLM layer

- `@anthropic-ai/sdk` via a single `server/src/agent/llm.ts` implementing an `LlmClient` interface. Each call names its step and effort; usage and cost logged to AgentRun; typed SDK errors (429/5xx retried by the job queue, 400 not); `stop_reason` checked before reading content. Server-side refusal fallback enabled on Opus calls (`betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"`).

| Step | Model | Effort |
|---|---|---|
| Classify / extract | `claude-haiku-5-5` | `low` |
| Draft reply / quote request | `claude-opus-5-5` | `medium` |
| Contractor web search + ranking | `claude-opus-5-5` | `medium` |
| Fallback loop (max 8 turns) | `claude-opus-5-5` | `high` |

Model per step is configuration, not code.

- **Structured outputs:** `client.messages.parse()` against Zod schemas in `shared/validation/agent/` (`TriageResult`, `QuoteExtraction`, ...).
- **Web search:** `web_search_20260209`, `user_location` = property town, `max_uses: 5`, `allowed_domains` = trade directories.
- **Prompt caching:** stable system prompt + tools first (1h cache), then portfolio/policy summary, then the email. No timestamps/IDs in the cached prefix.
- **Prompt injection:** emails and web results are untrusted, wrapped as quoted data. Structural defences: **recipients always come from DB records (Tenant, Contractor, User), never from LLM output**; fallback loop tools are read + draft only; every send passes the action gate.
- **Fallback loop:** SDK Tool Runner (`betaZodTool`) in-process, since tools need Prisma.
- **Privacy:** tenant data is sent to the Anthropic API; disclose in Settings.

Rough cost (estimate): 20–50p per repair Case before Places fees; capped by the monthly budget.

## 6. Error handling and reliability

- **IMAP:** reconnect with backoff; auth failure → Integration `error`, landlord notified, Settings banner. Last UID + idempotency key prevent duplicates.
- **Jobs:** 3 retries with backoff, then `dead` (visible in Activity with Retry, included in digest). Leases older than 10 minutes are reclaimed; AgentRun step log allows resume.
- **LLM:** schema mismatch → one retry then flag "needs you"; refusal after fallback → flag; low confidence on property or category → treat as `unclear`; budget exhausted → degrade (classification continues, sourcing directory-only, landlord notified).
- **Emergency safety net:** deterministic keyword pre-check (gas, leak, flood, fire, sparks, CO alarm, no heating, break-in, ...) before any LLM call. If it matches and the workflow fails anywhere, forward the raw email to the landlord as an urgent alert.
- **At-most-once send:** mark action `sending` with a pre-generated `Message-ID` before SMTP, then `sent`. Actions stuck in `sending` are never auto-resent; reconcile by searching the IMAP Sent folder for that `Message-ID`. SMTP failure → back to inbox with error.
- **Pause agent** stops all actions instantly; every failure visible in Activity with its AgentRun.

## 7. Testing

- **Unit (Jest, `server/src/agent/**/__tests__/`):** action gate and policy (locked rows, pause), workflow steps against a **FakeLlm** with recorded fixtures (no network in CI), contractor merge/rank/credential filter, keyword safety net (including LLM-down + emergency), threading, at-most-once send reconciliation, **prompt-injection cases** (email asks to send elsewhere / approve a quote → recipients and actions unchanged). Counts toward the 80% coverage threshold.
- **Integration:** `MailProvider` interface with an in-memory fake; a small GreenMail IMAP/SMTP suite for email → Case → draft → approve → sent, asserting Drafts placement and threading headers.
- **Triage eval (manual, costs money — confirm cost before each run):** 60–100 labelled tenant emails (anonymised real + synthetic: casual emergencies, multi-issue, angry, non-English, injection attempts). Metrics: category accuracy, **emergency recall (target 100%)**, urgency confusion. Haiku 5.5 stays on triage only if it matches Opus 5.5 on emergency recall and ≥95% category agreement.
- **UI:** Storybook stories for new components with states (pending, emergency, edited, sent, failed); Playwright smoke test for the approve flow; UAT via `verify-app`.
