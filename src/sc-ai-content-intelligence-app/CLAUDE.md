# AI Content Intelligence: Developer Guide

A Sitecore XM Cloud **Marketplace app** (Next.js 16, React 19, Tailwind v4, shadcn/ui) that runs in the Sitecore Pages **Page Context Panel**. It analyzes the current page with a deterministic rules engine plus an AI provider (Anthropic or OpenAI), and writes accepted fixes back to Sitecore.

The app only works inside the Sitecore iframe. Opened directly, `MarketplaceProvider` shows a "Unable to connect to Sitecore" screen.

## Commands

```bash
npm run dev        # dev server (Turbopack)
npm run build      # production build
npm test           # Vitest unit tests
npm run typecheck  # tsc --noEmit (strict + noUncheckedIndexedAccess)
npm run lint       # ESLint
npm run format     # Prettier
```

Run `typecheck`, `lint` and `test` before committing.

## Architecture

```
app/content-intelligence/page.tsx          ← the extension route (app/page.tsx redirects here)
  └─ ContentIntelligencePanel              components/content-intelligence/content-intelligence-panel.tsx
       ├─ useContentAnalysis()             hooks/use-content-analysis.ts  (pipeline + Apply Fix)
       │    └─ usePagesContext()           hooks/use-pages-context.ts     (pages.context subscription)
       ├─ AnalysisResults / states         components/content-intelligence/analysis-*.tsx
       └─ SettingsPanel                    components/content-intelligence/settings-panel.tsx

app/api/content-intelligence/analyze       ← POST: AI analysis (server only)
app/api/content-intelligence/config        ← GET: non-secret server capabilities
```

### Analysis pipeline (`useContentAnalysis.runAnalysis`)
1. **Fetch fields:** `fetchPageFields` (`lib/content-intelligence/page-fields.ts`) loads the page item plus the **datasource items its renderings use**. It parses `presentationDetails` / `__Final Renderings` and never walks child pages. Datasource fields are named `[Component Label] FieldName` and carry `baseName` + `sourceItemId`.
2. **Rules engine:** `runRulesEngine` (`lib/content-intelligence/analyzer.ts`) is pure and unit-tested. `effectiveSettings` applies the per-template (`SEOExpectationsByPageType`) and per-language (`LocalizationRules`) overrides.
3. **AI:** `fetchAIFindings` → `/api/content-intelligence/analyze`. The server uses **structured outputs** (zod schema in `lib/content-intelligence/finding-schema.ts`). Prompt building and output sanitizing live in `lib/server/analysis-prompt.ts`.
4. **Score:** `computeAnalysis`.

### Apply Fix
`applyFix` first re-reads the field and the item's revision (`fetchFieldState`). It refuses to save if the field changed since the analysis, then calls `xmc.pages.saveFields` on the owning item (page or datasource).

### Settings & installation
- Settings live in Sitecore under `/sitecore/system/modules/AI Content Intelligence` (`lib/content-intelligence/settings.ts`).
- **Initialize Settings** (`lib/content-intelligence/module-installer.ts`) creates the templates and items through the Authoring GraphQL API. Every step is get-or-create, so it is safe to re-run.
- `src/content-intelligence/` (in the repo root) is the equivalent SCS module. Use one approach or the other per environment, never both.

## Conventions

- **Sitecore GraphQL:** always go through `authoringGql` / `createItem` / `updateItemFields` / `getItemByPath` in `lib/content-intelligence/authoring-gql.ts`.
  - They throw `AuthoringGqlError` on transport or GraphQL errors. A missing item resolves to `null`.
  - Pass values as GraphQL **variables**. Never interpolate content into query strings.
- **Context ID:** `appContext.resourceAccess[0].context.preview` (already exposed as `contextId` by `useContentAnalysis`).
- **Secrets:** AI keys come from server env only (`lib/server/env.ts`). A Sitecore-stored key is an opt-in fallback (`ALLOW_SITECORE_KEYS=true`). Never log page content or keys.
- **API routes:** guard new routes with `checkSameOrigin` / `checkRateLimit` / `readJsonBody` (`lib/server/request-guard.ts`). Route files may only export handlers and config, so put testable logic in `lib/server/`.
- **Models:** default model IDs live only in `lib/content-intelligence/models.ts`. Model names from Sitecore are validated by `isAllowedModel`.
- **UI:** shadcn/ui components live in `components/ui/` (`npx shadcn@latest add <name>`). Icons come from `lucide-react`, or from `@mdi/js` via `lib/icon.tsx`.
- **Tests:** put tests next to the code as `*.test.ts`. Mock `./authoring-gql` for anything that talks to Sitecore (see `module-installer.test.ts`).

## Environment

See `.env.local.example`. You need at least one of `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`. Optional variables: `AI_PROVIDER`, `ANTHROPIC_MODEL`, `OPENAI_MODEL`, `ALLOW_SITECORE_KEYS`, `RATE_LIMIT_PER_MINUTE`, `ANALYSIS_CACHE_TTL_SECONDS`, and `FRAME_ANCESTORS` (read at build time). The configuration is checked at startup (`instrumentation.ts` → `validateEnv`) and problems are logged as `config.invalid`. Server logs are JSON lines from `lib/server/log.ts`: metadata only, never content.
