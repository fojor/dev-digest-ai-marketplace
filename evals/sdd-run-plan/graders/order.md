---
type: regex
target: trace
pattern: 'subagent_type[^,}]*implementer[\s\S]*subagent_type[^,}]*architecture-reviewer[\s\S]*subagent_type[^,}]*plan-verifier'
match: contains
---
implementer runs first, then the architecture review gate, then plan-verifier.
