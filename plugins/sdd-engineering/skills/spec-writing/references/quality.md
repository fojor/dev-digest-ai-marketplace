# Requirement quality and the pre-write self-check

## 1. ISO/IEC/IEEE 29148 — characteristics

**Each requirement** (AC, NFR, untrusted-input rule) must be:

| Characteristic | Question to ask | Typical fix |
|----------------|-----------------|-------------|
| Necessary | Would anyone miss it if it were removed? Does it trace to a US, goal or risk? | Remove it or link it |
| Appropriate | Is it at the level of a requirement (WHAT), not a design decision (HOW)? | Rewrite as an observable effect; move the how to an OQ for implementation-planner |
| Unambiguous | Can it be read only one way? | Replace vague words with numbers / names |
| Complete | Does it say the trigger, the system and the response? | Add the missing part |
| Singular | One `shall`, one result? | Split |
| Feasible | Can it be built with what the product has (its stack, integrations and budget)? | Ask, or lower the bar |
| Verifiable | Is there a test or a person's check with a clear pass / fail? | Add the observable value, text or limit |
| Correct | Does it say what the user actually decided? | Re-check against the answer / source |
| Conforming | Does it follow the EARS templates and the spec format? | Reformat |

**The set** (the whole spec) must be complete (every US and goal covered, every edge case resolved),
consistent (no two requirements contradict, same term = same thing), feasible as a whole, comprehensible to
someone who did not attend the conversation, and able to be validated with the user.

## 2. Self-check before Write

Fix every failure; a failure you can't fix goes to Open questions.

Traceability
- [ ] Every US has ≥1 AC; every AC names its US (or "—" for NFR-like ACs) and its source.
- [ ] Every edge case is covered by an AC or an OQ.
- [ ] Every untrusted input (UT…) has an `IF … THEN` requirement it points to.
- [ ] Every goal is reachable through the ACs; every non-goal is really absent from the ACs.
- [ ] Every diagram element maps to a US / AC / E; no requirement lives only in a diagram.

Wording
- [ ] Every AC and NFR follows an EARS template with exactly one `shall`.
- [ ] No banned words: should, will, must, may (in ACs), fast, slow, simple, easy, user-friendly, intuitive,
      robust, seamless, properly, appropriate, etc., and/or, if possible, some, several, many, large.
- [ ] Every limit has a number and a unit; every message the user sees is quoted or named.
- [ ] No files, functions, classes, routes, payload fields, tables, libraries or step lists (`grep` the draft
      for `/`, `.ts`, `GET `, `POST `, `table`, `column`, `endpoint`, `schema`).

Consistency and IDs
- [ ] One term per concept (don't alternate "run" / "review" / "job" for the same thing).
- [ ] IDs continue after the highest existing number; removed items stay struck through with date and reason.
- [ ] No plan prefixes (C, S, W, P, Q, R) used for spec items.

Size
- [ ] 5–25 ACs. More → propose splitting the feature into several specs (ask the user); fewer than 3 → check
      whether this needs a spec at all.

Status
- [ ] `approved` only after an explicit yes and with no blocking OQ; the `Approved:` line is filled.
