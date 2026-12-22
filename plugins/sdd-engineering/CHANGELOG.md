# Changelog

## 1.0.1 (2026-12-22)

**Requires:** engineering-paved-path ^1.0.0 · research-tools ^1.0.0 · architecture-review ^1.0.0

- sdd-engineering: run workflow-retro only on explicit request (0477588)
- sdd-engineering: spec-creator and implementation-planner load engineering skills on demand instead of preloading them (2a680a6)

## 1.0.0 (2026-12-22)

**Requires:** engineering-paved-path ^1.0.0 · research-tools ^1.0.0 · architecture-review ^1.0.0

- First release of the Spec Driven Development workflow as a plugin
- Agents: spec-creator, implementation-planner, implementer, plan-verifier
- Skills: /run-plan (implement → join checks → architecture review → verification, with a resumable run log), /workflow-retro (token and quality retrospective of a run, with ready-to-apply proposals), spec-writing (preloaded by spec-creator)
- Hooks: per-agent write and Bash scopes in hooks/hooks.json (spec-creator → spec.md only, implementation-planner → plan.md only, plan-verifier → read-only plus the project's checks, spec-creator's browser → look only)
- Settings: features_dir (default docs/features) and base_branch (default main)
- Tests: allow/deny tables for every hook and frontmatter checks (`node --test "plugins/sdd-engineering/tests/*.test.mjs"`)
