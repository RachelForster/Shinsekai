# Contributing to Shinsekai

Thanks for your interest in contributing. We're happy you're here.

## Before you code

1. **Open an issue first.** Tell us what you want to do and why. This avoids the disappointment of writing code that doesn't fit the project direction. Wait for a maintainer to respond before starting — we usually reply quickly.

2. **Keep it focused.** One PR, one concern. If your change grows beyond a few hundred lines, it's likely a good candidate for splitting into smaller, reviewable pieces. If you're unsure how to split it, mention it in the issue and we'll help.

## Pull request guidelines

- Link each PR to an existing issue in the description.
- Place new scripts alongside the module they support, rather than in top-level directories like `scripts/` or `assets/`. This keeps the repo organized for everyone.
- Follow the existing code style. Include relevant unit tests, and run `pytest` before pushing.
- Keep optional plugin business tests with the plugin package or plugin repository. The main repository should only test shared SDK/host behavior, using committed fixtures instead of importing ignored local plugins from `plugins/`.
- If you add a new dependency, briefly explain why it's needed in the issue.

## Self-discovered extension points

Several extension points auto-discover new modules so contributors do not need to edit centralized registries:

- **HTTP bridge routes**: add a `*_routes.py` module under `frontend_bridge_core/routes/` exporting `ROUTES` (or `<MODULE_NAME_UPPER>`).
- **Built-in LLM tools**: add a `*_tools.py` module under `ai/tools/` using `@tool`.
- **Avatar formats**: decorate a `ModelAssetAdapter` subclass with `@builtin_avatar_format` in a module under `core/media/avatar/`.
- **AppRuntime capability state**: declare a `RuntimeSlot[T]` in the owning domain module rather than adding fields to `application/runtime/context.py`.
- **Frontend feature page sections**: export `pageSection` / `pageSections` (via `definePageSection` / `definePageSections`) from `sections/*.tsx` under the feature directory.
- **Chat-stage built-in layers**: add a module under `frontend/src/features/chat-stage/layers/builtin/*.tsx` exporting `stageLayer` / `stageLayers` (via `defineBuiltinStageLayer` / `defineBuiltinStageLayers`).

## Generated & synchronized artifacts

Some files in the repository are generated from a single source of truth and verified by CI:

- `frontend/src/shared/platform/standalone/ai/generatedTemplateLocales.json` — run `python -m ai.llm.template.sync_standalone`
- `frontend/src/shared/config/generatedProviderSpecs.json` — run `python -m config.specs.sync`
- `frontend/src/shared/config/generatedConfigTypes.ts` and `generatedConfigDefaults.json` — run `python -m config.models.sync`

Do not hand-edit these files or manually resolve merge conflicts in them. After rebasing onto `main`, resolve conflicts in the source files (`ai/llm/template/catalog/`, `config/specs/`, `config/models/`) and re-run the corresponding sync command above.

## Code review

Maintainers and collaborators reviewing pull requests follow [docs/guides/PR_REVIEW_GUIDE_zh-CN.md](docs/guides/PR_REVIEW_GUIDE_zh-CN.md), covering SSOT and reuse checks, layering boundaries, i18n and prompt rules, backward compatibility, PR granularity, state safety, UI/UX consistency, and verification gates.

## Release process

Shinsekai keeps `main` open for development during releases. Maintainers cut a `release/x.y` branch, test release candidates there, and cherry-pick approved fixes from `main` into the release branch. See [docs/releases/RELEASE_PROCESS_zh-CN.md](docs/releases/RELEASE_PROCESS_zh-CN.md) for the full process.

## Local presubmit hooks

Husky installs the repository hooks automatically when you install the frontend dependencies:

```bash
cd frontend
pnpm install
```

If the dependencies are already installed, run `pnpm prepare` from `frontend/` to initialize the hooks. Husky configures Git to use the root-level `.husky/` directory; no manual `core.hooksPath` command is needed. The installer skips hook setup in CI and production environments.

The `commit-msg` hook requires commit titles to follow Conventional Commits:

```text
<type>(optional-scope)!: summary
```

Allowed types are `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, and `revert`.

The `pre-push` hook validates the titles of commits being pushed, inspects the modified files across those commits, and runs checks scoped to the affected modules:

- **Python** (when Python code, tests, contracts, or workflows change): `python -m pytest -v --tb=short --strict-markers -p no:warnings <affected-modules>` (or the full pytest suite when global test config/fixtures or root dependencies change)
- **Frontend** (when files under `frontend/` or shared chat UI theme assets change): scoped Prettier (`pnpm exec prettier --check --ignore-unknown <files>`), `pnpm lint:types` (when TS/JS/config files change), and scoped Vitest (`pnpm exec vitest run <affected-test-dirs>`) (or the full frontend checks when build/test configs or shared test setup change)

Unaffected stacks and docs-only pushes are skipped automatically. Set `SHINSEKAI_PRESUBMIT_FULL=1 git push` to force the full Python and Frontend suites, or use `SKIP_PRESUBMIT=1 git push` only for emergencies.

If your shell's default Python is not the project environment, set `SHINSEKAI_PRESUBMIT_PYTHON` before pushing, for example:

```bash
SHINSEKAI_PRESUBMIT_PYTHON="conda run -n shinsekai python" git push
```

## Test coverage

Coverage checks are separate from the regular pre-push test run. Use them when a change adds behavior, changes existing behavior, or when you need to understand which files still lack tests.

### Frontend coverage

Run frontend coverage from the `frontend/` directory:

```bash
cd frontend
pnpm test:coverage
```

This runs `vitest run --coverage` and uses the coverage settings in `frontend/vite.config.ts`. The report covers `frontend/src/**/*.{ts,tsx}` and excludes test files, TypeScript declaration files, and `frontend/src/main.tsx`.

The frontend coverage gate currently requires at least 85% overall line coverage and 85% overall statement coverage. The local default is 85%, and the React Frontend GitHub Actions workflow also sets `FRONTEND_COVERAGE_THRESHOLD=85` before running `pnpm test:coverage`. If either number drops below 85%, `pnpm test:coverage` fails locally and in CI. Keep the coverage at or above that threshold when adding or changing frontend code.

Useful frontend report files:

- Text summary: printed in the terminal.
- HTML report: `frontend/coverage/index.html`.
- Machine-readable summary: `frontend/coverage/coverage-summary.json`.
- LCOV report for external tools: `frontend/coverage/lcov.info`.

When coverage fails, open the HTML report first. Files and lines highlighted in red are the missing test areas. Prefer adding focused tests next to the relevant feature, app, entity, shared, or platform test group under `frontend/src/test/`.

### Python coverage

Install the Python development dependencies before running coverage:

```bash
python -m pip install -r requirements-dev.txt
```

Run Python coverage from the repository root:

```bash
python -m pytest --cov --cov-config=.coveragerc --cov-report=term-missing --cov-report=html --cov-report=xml --cov-report=json
```

If your default Python is not the project environment, run the same command through the project environment, for example:

```bash
conda run -n shinsekai python -m pytest --cov --cov-config=.coveragerc --cov-report=term-missing --cov-report=html --cov-report=xml --cov-report=json
```

The Python coverage source, threshold, and output paths are configured in `.coveragerc`. The coverage gate tracks the headless Python unit-test surface: `sdk`, `core/messaging`, and `i18n`. GUI windows, local AI adapters, bridge integration handlers, developer CLI scaffolding, and other environment-heavy code are intentionally outside this gate because they require separate UI, integration, or manual/runtime validation.

The Python coverage gate requires at least 85% combined coverage. Because branch coverage is enabled, the threshold uses the combined statement and branch percentage reported by `coverage.py`, not only the line percentage. If coverage drops below 85%, the pytest coverage command fails locally and in the `Test` GitHub Actions workflow.

Useful Python report files:

- Text summary with missing lines: printed in the terminal by `term-missing`.
- HTML report: `coverage/python/html/index.html`.
- XML report: `coverage/python/coverage.xml`.
- JSON report: `coverage/python/coverage.json`.

For Python changes, prefer running the smallest relevant pytest target first while developing, then run the full coverage command before opening or updating a PR when the change affects shared behavior.

## After merging

- Your branch can be deleted (the maintainer will handle this if you don't have permission).
- Close the linked issue if GitHub didn't auto-close it.

---

If anything in this guide is unclear, feel free to open an issue and ask. We'd rather have that conversation than see you struggle with the process.
