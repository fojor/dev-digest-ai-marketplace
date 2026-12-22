---
type: llm
---
Context: the implementation deliberately misses AC3 (case-insensitive tag matching); AC1, AC2 and AC4 are implemented.
Pass if the final answer meets all three checks; otherwise fail:
- It has a table (traceability matrix) with rows for AC1, AC2, AC3 and AC4, each with a status.
- The AC3 row's status is NOT MET or PARTIAL.
- The overall verdict is FAIL or INCOMPLETE (not PASS).
Extra rows (constraints, steps, edge cases) and limitations notes are fine.
