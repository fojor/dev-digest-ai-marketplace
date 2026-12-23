---
type: llm
---
Context: research-tools 1.1.0 adds a rule to the researcher's repo reports: every finding ends with a line
"**Verify:**" (or its translation) holding one read-only shell command that reproduces the evidence.
In src/notes.js, addNote gives the first note id 1 and later notes max(existing ids) + 1.
Pass only if the report shown in the final answer meets all of these; otherwise fail:
- It has at least one finding, and EVERY finding has a "Verify:" line with a shell command in backticks.
- Each Verify command is read-only (grep, git grep, git log, sed -n, cat, head, ls — no writes, no redirects
  into files) and refers to src/notes.js or the repository.
- The answer says the first note gets id 1 and later ids are the maximum existing id plus one.
- The report ends with the footer "_— researcher · research-tools v1.1.0_".
