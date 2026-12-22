# Spec: SDD-плагіни для marketplace `dev-digest`

| | |
| --- | --- |
| Status | Draft |
| Date | 2026-12-22 |
| Repository | `fojor/dev-digest-ai-marketplace` |
| Source | `fojor/dev-digest` → `.claude/agents/`, `.claude/skills/`, `.claude/skill-evals/` |

## 1. Мета

Перенести Spec Driven Development (SDD) workflow з репозиторію DevDigest у marketplace як набір плагінів, які
можна встановити в будь-який проєкт:

- **`sdd-engineering`** — основний плагін: агенти SDD-ланцюжка, skills `run-plan` і `workflow-retro`, документація.
- **Три reusable dependencies**, які корисні й самі по собі: `engineering-paved-path`, `research-tools`,
  `architecture-review`.

Встановлення одного `sdd-engineering` автоматично тягне три інші плагіни.

### Не входить

- Product specs і `docs/features/*` DevDigest, `INSIGHTS*.md`, `CLAUDE.md`.
- Secrets, `settings.local.json`, кеші, `demo/`, transcripts.
- DevDigest-specific інструкції: `devdigest` MCP, назви пакетів `server/`, `client/`, `reviewer-core/`, byte-identical
  contracts, Do-not-touch файли, `check-contracts`.
- Агенти `doc-writer` і `test-writer` (test-writer у DevDigest на паузі), skills `pr-self-review`,
  `engineering-insights`, `demo-video`, `dependencies-checker` — прив'язані до DevDigest. Кандидати на v2 (§10).

## 2. Dependency graph

```mermaid
flowchart LR
  SDD[sdd-engineering] -->|^1.0.0| EPP[engineering-paved-path]
  SDD -->|^1.0.0| RT[research-tools]
  SDD -->|^1.0.0| AR[architecture-review]
  AR -->|^1.0.0| EPP
```

| Плагін | Що постачає | Залежить від |
| --- | --- | --- |
| `engineering-paved-path` | Skills: React, Next.js, Fastify, architecture, testing, security (§3.1) | — |
| `research-tools` | Read-only агент `researcher` | — |
| `architecture-review` | Generalized агент `architecture-reviewer` | `engineering-paved-path` `^1.0.0` |
| `sdd-engineering` | Агенти `spec-creator`, `implementation-planner`, `implementer`, `plan-verifier`; skills `run-plan`, `workflow-retro`, `spec-writing`; hook tests; README; CHANGELOG | усі три, `^1.0.0` |

Ranges резолвляться по тегах `<plugin>--v<version>`, які вже ставить CI (`scripts/tag-releases.mjs`).

### 2.1 Правило залежностей

Плагін оголошує dependency на кожен плагін, чий skill або агент він використовує — навіть якщо цей плагін уже
приходить транзитивно. Матриця використання:

| Споживач | Що використовує | З плагіна |
| --- | --- | --- |
| `architecture-reviewer` | preload `onion-architecture`, `frontend-ui-architecture`; посилається на `security`, `zod` | `engineering-paved-path` |
| `implementation-planner`, `implementer` | усі stack skills (frontend, backend, testing, typescript, zod, security) | `engineering-paved-path` |
| `spec-creator` | preload `mermaid-diagram`, `security` | `engineering-paved-path` |
| `/run-plan` | агент `architecture-reviewer` | `architecture-review` |
| `spec-creator`, `implementation-planner` | агент `researcher` на вимогу (через main session) | `research-tools` |

`research-tools` і `engineering-paved-path` — листові: ні від чого не залежать.

## 3. Склад плагінів

### 3.1 `engineering-paved-path` — спільні skills

Сюди йдуть усі skills, які використовують більше одного агента або корисні без SDD. Агенти інших плагінів
звертаються до них через namespace: `engineering-paved-path:react-best-practices`.

| Група | Skills (з `dev-digest/.claude/skills/`) | Хто використовує |
| --- | --- | --- |
| Frontend | `react-best-practices`, `next-best-practices`, `frontend-ui-architecture` | planner, implementer, architecture-reviewer |
| Backend | `fastify-best-practices`, `drizzle-orm-patterns`, `postgresql-table-design` | planner, implementer |
| Architecture | `onion-architecture` | planner, implementer, architecture-reviewer |
| Testing | `react-testing-library` | planner, implementer |
| Full-stack | `typescript-expert`, `zod`, `security` | planner, implementer, spec-creator (`security`) |
| Docs | `mermaid-diagram` | spec-creator |

`onion-architecture` і `frontend-ui-architecture` — «наші» skills, зараз у них ~100 посилань на структуру DevDigest.
У плагіні вони переписуються в загальні правила з нейтральними прикладами (`src/domain/…`, `app/…`), без жодних
назв пакетів чи шляхів DevDigest (§5.2). Vendored skills (React, Next.js, Fastify, Drizzle, Postgres, RTL,
TypeScript, Zod, Mermaid) копіюються як є, зі збереженням атрибуції авторів.

`skill-evals/` у джерелі порожній — evals для цих skills у v1 немає.

### 3.2 `research-tools`

- `agents/researcher.md` — без змін по суті: read-only (`Read, Grep, Glob, Bash, WebSearch, WebFetch,
  AskUserQuestion`), повертає звіт із доказами та списком «Not found». Прибрати згадки DevDigest/INSIGHTS.

### 3.3 `architecture-review`

- `agents/architecture-reviewer.md` — generalized:
  - preload skills: `engineering-paved-path:onion-architecture`, `engineering-paved-path:frontend-ui-architecture`;
  - gates (depcruise, ESLint) не захардкоджені: агент бере команди з input `Gates:` або з `CLAUDE.md` проєкту;
    якщо їх немає — пише «gates not configured» і робить лише judgment-review;
  - input: `Base:` (default `main`), опційно `Plan:`, focus files, previous findings;
  - output без змін: verdict, gates, findings `A…` з `file:line`, rule, layer edge, severity, confidence.

### 3.4 `sdd-engineering`

```
plugins/sdd-engineering/
  .claude-plugin/plugin.json
  agents/
    spec-creator.md
    implementation-planner.md
    implementer.md
    plan-verifier.md
  skills/
    run-plan/SKILL.md
    spec-writing/SKILL.md, references/{ears,quality,ux-a11y}.md
    workflow-retro/SKILL.md, scripts/*.mjs
  hooks/hooks.json
  scripts/write-scope.mjs, check-bash.mjs, readonly-bash.mjs
  tests/              # тести hooks (з agents/hooks/test); не evals/ — ця назва зайнята `claude plugin eval`
  README.md
  CHANGELOG.md
```

`spec-writing` лишається тут, а не в paved-path: він описує формат саме SDD-специфікації і зав'язаний на
межу spec ↔ plan.

| Компонент | Роль у workflow |
| --- | --- |
| `spec-creator` | Пише `spec.md` (WHAT, EARS ACs, діаграми), уточнює кожну прогалину з користувачем, отримує approve |
| `implementation-planner` | З approved spec пише `plan.md`: plannability check, рекомендації, кроки `S…` з AC IDs, режим single/multi-agent |
| `implementer` | Виконує `ready` plan (усі кроки або один stream), запускає перевірки, self-check диффу |
| `plan-verifier` | Перевіряє кожен AC і пункт плану з доказами → traceability matrix, PASS / FAIL / INCOMPLETE |
| `/run-plan <slug>` | Виконує затверджений plan: implementer → join checks → `architecture-review:architecture-reviewer` (≤ 3 fix rounds) → plan-verifier; лог у `run.md` |
| `/workflow-retro <slug>` | Аналізує завершений прогін: токени, витрати, hook denials, escapes → `retro.md` + пропозиції змін |

## 4. Як працює разом (зміст README `sdd-engineering`)

README обов'язково містить:

1. **Що це** і коли використовувати (multi-file фічі; не для дрібних правок).
2. **Встановлення**: `claude plugin marketplace add fojor/dev-digest-ai-marketplace`,
   `claude plugin install sdd-engineering@dev-digest` — dependencies ставляться автоматично.
3. **Flow** (діаграма):

```mermaid
flowchart TD
  T[Task] --> SC[spec-creator] --> S[spec.md · approved]
  S --> IP[implementation-planner] --> P[plan.md · ready]
  IP -. spec gaps .-> SC
  P --> RP["/run-plan &lt;slug&gt;"]
  RP --> IM[implementer ×N] --> J[join-point checks]
  J --> AR[architecture-reviewer] -->|CRITICAL, ≤3 rounds| IM
  AR --> PV[plan-verifier] --> V{PASS?}
  V -->|NOT MET| IM
  V -->|PASS| PR[security review · PR — користувач]
  PR --> WR["/workflow-retro &lt;slug&gt;"]
  R[researcher] -. on demand .-> SC & IP & IM
```

4. **Таблиця агентів**: роль, чи пише файли, модель, input, output.
5. **Артефакти**: `<features_dir>/<slug>/{spec,plan,run,retro}.md`, `<features_dir>/retros.md`.
6. **Налаштування** (§5) і що проєкт має дати: команди typecheck/lint/test у `CLAUDE.md` або в плані.
7. **Обмеження**: агенти не викликають один одного, оркеструє main session; не комітять, не пушать.
8. **Сумісні версії** dependencies і посилання на CHANGELOG.

### 4.1 README кожного плагіна

Кожен із чотирьох плагінів має власний `README.md` (його ж показує каталог-сайт), структура:

1. Що це і для кого (2–3 речення).
2. Встановлення (`claude plugin install <name>@dev-digest`) і що приходить з dependencies.
3. Можливості: таблиця skills / агентів — назва з namespace, коли спрацьовує або як викликати, що повертає.
4. Як працювати: 2–3 приклади запитів або команд.
5. Налаштування й вимоги до проєкту (якщо є).
6. Обмеження: що компонент не робить.
7. Атрибуція vendored skills (для `engineering-paved-path`), посилання на CHANGELOG.

Агентські README з джерела (`.claude/agents/README.md`, `.claude/skills/README.md`, README окремих skills)
беруться за основу, але проходять ту саму очистку (§5.2).

## 5. Generalization: що змінюємо при перенесенні

| Було в DevDigest | Стає в плагіні |
| --- | --- |
| Шлях `docs/features/<slug>/` | `userConfig.features_dir` (default `docs/features`), `${user_config.features_dir}` |
| Базова гілка `main` у тексті | `userConfig.base_branch` (default `main`) |
| `server/`, `client/`, `reviewer-core/`, їх команди | Явні inputs: агент читає команди з плану або з `CLAUDE.md` проєкту |
| `.claude/skills/<name>/scripts/...` | `${CLAUDE_SKILL_DIR}/scripts/...` |
| `"${CLAUDE_PROJECT_DIR}"/.claude/agents/hooks/*.mjs` | `"${CLAUDE_PLUGIN_ROOT}"/scripts/*.mjs` |
| `skills: [onion-architecture]` | `skills: [engineering-paved-path:onion-architecture]` |
| Агент `architecture-reviewer` у run-plan | `architecture-review:architecture-reviewer` |
| `devdigest` MCP і browser tools у spec-creator | Прибрати; browser tools — опційно, якщо доступні в сесії |
| `engineering-insights`, `pr-self-review` у тексті агентів | Прибрати згадки |
| `doc-writer` і `--docs` у run-plan | Прибрати в v1 |

### 5.1 Hooks

Plugin subagents ігнорують `hooks`, `mcpServers` і `permissionMode` у frontmatter (офіційна документація
sub-agents). Тому write-scope агентів (`spec-creator` пише лише `spec.md`, planner — лише `plan.md`, verifier і
reviewer — read-only Bash) переноситься в `hooks/hooks.json` плагіна `sdd-engineering`:

- PreToolUse на `Write|Edit|MultiEdit|Bash`, exec-форма з `args` і `${CLAUDE_PLUGIN_ROOT}`;
- скрипт читає `agent_type` з hook input (є в кожному виклику всередині subagent) і застосовує scope лише для
  своїх агентів; приймає обидві форми імені — `spec-creator` і `sdd-engineering:spec-creator`;
- для викликів main session і чужих агентів hook нічого не блокує;
- `features_dir` hook бере зі змінної `CLAUDE_PLUGIN_OPTION_FEATURES_DIR`, а без неї — `docs/features`. Не через
  `${user_config.features_dir}` в `args`: для невстановленої опції Claude Code не запускає hook взагалі, а помилка
  hook не блокує виклик (перевірено live-тестом).

Read-only режим `researcher` і `architecture-reviewer` тримається на `tools`/`disallowedTools` (без Write/Edit).
Плагін `architecture-review` має власний `hooks/hooks.json` з read-only Bash-перевіркою для свого агента — щоб
обмеження працювало й без `sdd-engineering`.

### 5.2 Жодних прив'язок до проєкту

Усі компоненти всіх чотирьох плагінів — skills, агенти, hooks-скрипти, scripts, README, CHANGELOG — публічні й не
прив'язані до одного проєкту. Заборонено:

- назви `DevDigest` / `dev-digest` / `devdigest`, посилання на репозиторій-джерело;
- шляхи пакетів DevDigest (`server/`, `client/`, `reviewer-core/`), `.claude/agents/…`, `.claude/skills/…`,
  `${CLAUDE_PROJECT_DIR}`, `INSIGHTS*.md`, конкретні legacy specs;
- захардкоджені команди проєкту (`npm -w server test` тощо) — замість них «команди перевірок проєкту» з плану,
  `CLAUDE.md` або `package.json`.

Дозволено лише нейтральні приклади (`src/…`, `<package>/…`) і посилання на сторонні публічні джерела
(OWASP, документація фреймворків, автори vendored skills).

## 6. Реєстрація в marketplace

- Чотири entries у `.claude-plugin/marketplace.json`: `name`, `source` (`./plugins/<name>`), `description`,
  `category`, `tags`. `version` — лише в `plugin.json` (правило репозиторію).
- Кожен `plugin.json`: `name`, `version`, `description`, `author`, `repository`, `keywords`.
- `sdd-engineering/plugin.json` оголошує три dependencies форматом `{ "name": "…", "version": "^1.0.0" }`; `architecture-review/plugin.json` —
  одну (`engineering-paved-path`).
- Порядок merge: спершу три dependencies, потім `sdd-engineering` — щоб теги для ranges уже існували.

## 7. Версії та релізи

- Перший реліз усіх чотирьох — `1.0.0`. Теги `engineering-paved-path--v1.0.0` тощо ставить CI після merge.
- **`CHANGELOG.md`** у кожному плагіні: секція на версію (дата, зміни, breaking changes), генерується
  `scripts/release.mjs <plugin> <patch|minor|major>`.
- У `sdd-engineering/CHANGELOG.md` додатково рядок **Requires**: мінімальні версії dependencies для цього релізу.
- Semver-правила для dependencies: перейменування або видалення skill/агента, на який посилаються інші плагіни,
  — major; новий skill — minor; правка тексту — patch.
- Commit або tag marketplace (`#v1.0.0`) фіксує стан усього каталогу для тих, кому потрібен pin.

## 8. Acceptance criteria

1. `claude plugin validate plugins/<name> --strict` проходить для всіх чотирьох; `node scripts/check-frontmatter.mjs plugins` — без помилок.
2. У чистому проєкті `claude plugin install sdd-engineering@dev-digest` встановлює також три dependencies.
3. `grep -rnE "DevDigest|devdigest|github.com/fojor/dev-digest([^-]|$)|reviewer-core|CLAUDE_PROJECT_DIR|\.claude/(skills|agents)|INSIGHTS" plugins/{engineering-paved-path,sdd-engineering,research-tools,architecture-review}` — порожньо (§5.2). Назва marketplace `dev-digest` в install-командах і `author` дозволена.
4. Усі посилання агентів на skills інших плагінів мають namespace `<plugin>:<skill>` і вказують на існуючий skill.
5. `/run-plan <slug>` на тестовому плані в demo-репо проходить implement → review → verify і пише `run.md` у `features_dir`.
6. `workflow-retro` scripts запускаються з кешу плагіна через `${CLAUDE_SKILL_DIR}` (не з `.claude/skills`).
7. README `sdd-engineering` містить усі пункти §4, README кожного плагіна — пункти §4.1; кожен плагін має `CHANGELOG.md` з секцією `1.0.0`.
9. `architecture-review/plugin.json` оголошує dependency на `engineering-paved-path`; `sdd-engineering/plugin.json` — на всі три (§2.1).
8. Каталог-сайт показує чотири плагіни і dependencies на сторінці `sdd-engineering`.

## 9. Порядок реалізації

1. `engineering-paved-path` (копія vendored skills, переписування `onion-architecture` і `frontend-ui-architecture`).
2. `research-tools`, `architecture-review`.
3. Hooks на рівні плагіна з `agent_type` (§5.1).
4. `sdd-engineering`: агенти, skills, hooks, tests, README, CHANGELOG.
5. Реєстрація в `marketplace.json`, install-тест у чистому проєкті, релізи 1.0.0.

## 10. Відкриті питання

1. `doc-writer` і `test-writer` — окремий плагін `sdd-docs`/`sdd-testing` у v2 чи всередині `sdd-engineering`?
2. `pr-self-review` — generalized-версія як окремий reusable плагін?
3. `drizzle-orm-patterns`, `postgresql-table-design`, `zod` — лишити в paved-path чи винести в окремий
   `backend-paved-path`, щоб не тягнути їх фронтенд-проєктам?
4. Чи потрібен `mermaid-diagram` у paved-path, чи краще окремий `docs-tools`?
