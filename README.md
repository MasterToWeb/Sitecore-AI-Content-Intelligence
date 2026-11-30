# AI Content Intelligence for SitecoreAI

[![CI](https://github.com/MasterToWeb/Sitecore-AI-Content-Intelligence/actions/workflows/ci.yml/badge.svg)](https://github.com/MasterToWeb/Sitecore-AI-Content-Intelligence/actions/workflows/ci.yml)

**AI-powered content quality analysis inside Sitecore Pages.** A Sitecore Marketplace app that grades the page you're editing on accessibility, SEO, readability, completeness and governance. It explains every finding against the field that caused it, and writes approved fixes back to Sitecore in one click.

<img src="docs/images/analyze2.png" alt="Analysis results: score 75/100, grade B, category breakdown and critical findings" width="420" />

## Features

- **Lives in the editor:** runs in the Sitecore Pages **Page Context Panel**, next to the page you're editing.
- **Analyzes the page and its components:** reads the page item plus the datasource items its renderings actually use. Sub-pages are never included.
- **Two engines:**
  - a fast, deterministic **rules engine** (title and meta-description length, missing alt text, thin content, passive voice, placeholder text, banned phrases);
  - **AI review** with Anthropic Claude or OpenAI (tone, reading level, clarity, completeness, language mismatches, governance, Schema.org opportunities).
- **Scored and graded:** five weighted categories roll up into a 0–100 score and an A–F grade.
- **One-click Apply Fix, with Undo:**
  - AI rewrites are saved to the correct field, on the page or its datasource, keeping any HTML structure;
  - before saving, the app re-reads the field and refuses to save if someone else changed it after the analysis.
- **Configured in Sitecore:** tone, reading level, a free-text "content vibe", banned phrases, required Schema.org types, SEO thresholds, scoring weights, plus overrides per template and per language.
- **Secure by default:**
  - API keys live in the app server's environment, never in the browser;
  - requests are guarded (same-origin, rate limiting, size cap) and page content is treated as untrusted data in the prompt;
  - a CSP `frame-ancestors` header limits which sites can embed the app.
- **Cost-aware:** identical re-analyses are served from a cache, and an "AI off" mode runs the rules engine only.

## How it works

```
Sitecore Pages ──► Marketplace app (Next.js, iframe)
                     │
                     ├─ Authoring GraphQL ──► page item + rendering datasources
                     ├─ Rules engine (browser)
                     ├─ /api/content-intelligence/analyze (server) ──► Anthropic / OpenAI
                     │     structured output · caching · request guards
                     └─ Apply Fix / Undo ──► xmc.pages.saveFields (after a conflict check)
```

Findings from both engines are merged. When both flag the same field for the same category, the duplicate is dropped. The merged findings are then scored per category: each critical finding subtracts 25 points, each warning 15, and each suggestion 5. The category scores are weighted into the overall score.

## Requirements

- **SitecoreAI (XM Cloud)** with access to **App Studio** in the Sitecore Cloud Portal
- **Node.js 20+** to build and host the app (any Next.js host; Vercel works out of the box)
- An **Anthropic** or **OpenAI** API key
- *Optional:* **Sitecore CLI 5.x+**, only if you deploy the module items with serialization (see [Option B](#option-b--sitecore-cli-scs))

## Installation

There are three steps: deploy the app, register it in App Studio, then create the module's Sitecore items.

### 1. Deploy the app

```bash
git clone https://github.com/MasterToWeb/Sitecore-AI-Content-Intelligence.git
cd Sitecore-AI-Content-Intelligence/src/sc-ai-content-intelligence-app
npm install
cp .env.local.example .env.local   # add at least one provider key
npm run build
npm start                          # http://localhost:3000
```

On a hosting platform, set the [environment variables](#environment-variables) in its secret store instead of `.env.local`. The app must be reachable over HTTPS from Sitecore. For local development, run `npm run dev` and use a tunnel such as ngrok.

### 2. Register the app in App Studio

1. In the Sitecore Cloud Portal, open **App Studio** → **Create app**, name it **AI Content Intelligence**, and choose **Custom**.
2. Under **Extension points**, enable **Page context panel** and set the route to **`/content-intelligence`**.
3. Under **API access**, select **SitecoreAI APIs**. The app uses the Authoring GraphQL API.
4. Set the **Deployment URL** to your deployed app.
5. Upload the app logo ([`docs/images/app_icon.png`](docs/images/app_icon.png)), then save, activate, and install the app in your environment.

<img src="docs/images/createapp1.png" alt="App Studio with the Create app button" width="600" />

<img src="docs/images/createapp2.png" alt="App configuration: Page context panel at /content-intelligence, API access, deployment URL and logo" width="600" />

### 3. Create the module items

The module stores its configuration under `/sitecore/system/modules/AI Content Intelligence`. Pick **one** of these options per environment.

#### Option A — Initialize from the app (recommended)

1. Open any page in Sitecore Pages and open **AI Content Intelligence** in the Page Context Panel.
2. On the **Settings** tab, click **Initialize Settings**.

<img src="docs/images/extensions4.png" alt="Setup required banner with the Initialize Settings button" width="420" />

The app creates the templates (with field types, help text, icons and standard values), the Global Settings item, the vendor items, and the dropdown option items. Initialization is **resumable**: if a run is interrupted, click it again and it creates only what's missing, keeping any values that were already changed.

#### Option B — Sitecore CLI (SCS)

```bash
# from the repository root (where sitecore.json lives)
dotnet sitecore login
dotnet sitecore ser push --include "AI Content Intelligence"
```

The module definition is [`src/content-intelligence/sitecore/content-intelligence.module.json`](src/content-intelligence/sitecore/content-intelligence.module.json). Templates are fully synced on every push. Configuration items are created only if they're missing (`CreateOnly`), so authors' settings are never overwritten.

> **Don't mix the two options.** SCS items have fixed IDs, while Initialize Settings creates new ones. Pushing SCS items into an environment that was initialized from the app puts a second item at the same path. To switch an environment to SCS, delete both module folders first.

## Configuration

### Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | — | Provider keys. At least one is required unless `ALLOW_SITECORE_KEYS=true`. |
| `AI_PROVIDER` | auto | `anthropic` or `openai`. Used when no vendor is selected in Settings. |
| `ANTHROPIC_MODEL` / `OPENAI_MODEL` | `claude-sonnet-5-5` / `gpt-4o` | Default model when none is set in Settings. |
| `ALLOW_SITECORE_KEYS` | `false` | Opt-in "bring your own key" fallback. Allows a key stored on the Sitecore vendor item, for vendors with no server key. That key is stored in plain text and readable by authors. |
| `RATE_LIMIT_PER_MINUTE` | `20` | Maximum `/analyze` requests per client IP per minute, counted per server instance. `0` disables the limit. |
| `ANALYSIS_CACHE_TTL_SECONDS` | `600` | How long (in seconds) an AI result is reused for identical content, settings and model. `0` disables the cache. |
| `FRAME_ANCESTORS` | `'self' https://*.sitecorecloud.io` | Sites allowed to embed the app (the CSP `frame-ancestors` value). **Read at build time.** |

The server validates this configuration at startup and logs problems as `config.invalid` or `config.warning`.

### Settings tab

All other configuration lives on the Sitecore **Global Settings** item and can be edited from the **Settings** tab. Changes apply to the next analysis.

<img src="docs/images/settings2.png" alt="The Settings tab: tone, reading level, content vibe, banned phrases, SEO thresholds and weights" width="420" />

| Setting | Default | Description |
|---------|---------|-------------|
| Enable AI Analysis | on | When off, only the rules engine runs (no AI cost). |
| AI Vendor / Model Name | — | Anthropic or OpenAI, and optionally a specific model (blank uses the default). |
| Preferred Tone | Formal | Formal, Conversational or Technical: the register AI rewrites aim for. |
| Reading Level | College | Elementary, High School, College or Expert (target Flesch-Kincaid grade). |
| Content Vibe | — | Free-text site personality that all suggestions follow. |
| Banned Phrases | — | One per line. Matches are flagged as governance warnings. |
| Required Schema Types | — | One Schema.org type per line. The AI suggests missing structured data. |
| Meta Description Min / Max | 70 / 165 | Character range for the meta description (plain text, HTML stripped). |
| Title Min / Max | 10 / 70 | Character range for the page title. |
| Min Body Words | 100 | Minimum body word count, combined across the page and its components. |
| Passive Voice Threshold | 40% | Maximum share of passive-voice sentences. |
| Accessibility Threshold | AA | WCAG 2.2 AA or AAA. |
| Category weights | 30 / 25 / 20 / 15 / 10 | Accessibility / SEO / Readability / Completeness / Governance. They must total 100. |

### Per-template and per-language overrides

Two JSON fields on the Global Settings item (edited in Content Editor) override thresholds for specific templates and languages:

```jsonc
// SEO Expectations by Page Type (keys are template names)
{ "Article Page": { "titleMin": 20, "titleMax": 65, "metaDescMax": 160 } }

// Localization Rules (keys are language codes)
{ "fr-FR": { "bodyMinWords": 80, "bannedPhrases": ["cliquez ici"] } }
```

Only numeric thresholds can be overridden. Per-language banned phrases are added to the global list rather than replacing it.

## Using the app

1. Open a page in **Sitecore Pages** and open **AI Content Intelligence** in the Page Context Panel.
2. Click **Analyze Page**.
3. Review the results: an overall score and grade, a breakdown by category, and findings grouped by severity (Critical, Warning, Suggestion). Each finding names its field, including component fields such as `[Hero Banner] Title`.
4. Expand a finding to see the current value, the evidence, the relevant standard, why it matters, and the suggested fix. When an AI rewrite is available, choose **Copy** or **Apply Fix**.
5. An applied fix is marked **Fixed** and can be reverted with **Undo**. Run **Re-analyze** to refresh the score.

<img src="docs/images/analyze3.png" alt="An expanded finding with an AI suggested rewrite and the Apply Fix button" width="420" />

| Grade | Score |
|-------|-------|
| A | 90–100 |
| B | 75–89 |
| C | 60–74 |
| D | 40–59 |
| F | 0–39 |

The results footer shows which provider and model produced the AI findings, and marks results served from the cache. If the AI call fails, the panel says so and shows rules-only results.

## Security and privacy

- **Keys:** provider keys are read from the server environment and never reach the browser. The Sitecore-stored key fallback is opt-in (`ALLOW_SITECORE_KEYS`) and clearly labeled in the UI.
- **Requests:** `/api/content-intelligence/analyze` rejects cross-site requests, rate-limits per client IP, and caps request bodies at 200 KB. Model names coming from Sitecore are validated before use.
- **What is sent to the AI provider:** the text values of the page's fields and its components' fields, plus the editorial settings. System fields, layout XML, and image and link fields are excluded. Page content is wrapped in delimiters, and the model is told to treat it as data, not instructions.
- **Logs:** structured JSON with metadata only (vendor, model, token counts, timing). Page content and keys are never logged.
- **Embedding:** `Content-Security-Policy: frame-ancestors` restricts which sites can embed the app, and standard hardening headers are set.

> The same-origin check and the rate limit reduce abuse but are not user authentication. For stricter deployments, put the app behind your platform's access controls or a shared rate limiter.

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| The panel is blank, or the browser reports a refused frame | Your Sitecore host isn't in `FRAME_ANCESTORS`. Set it and **rebuild**, because the value is read at build time. |
| "Unable to connect to Sitecore" | The app was opened outside Sitecore, or the extension point or route is wrong. The route must be `/content-intelligence`. |
| "AI analysis unavailable — showing rules-only results" | Check the message shown. Usually there's no server key for the selected vendor, the key was rejected, or the model name is invalid. Check the logs for `config.invalid` or `analyze.provider_error`. |
| "This field was changed after the analysis ran" | Someone edited the field after the analysis. Re-analyze, then apply the fix again. |
| "Configuration error" on the Settings tab | The message shown with it gives the Sitecore error, usually a permissions problem. |
| Model stays on an old version after an upgrade | A **Model Name** saved in Settings takes priority over the default. Clear it to use the default. |

## Module items

```
/sitecore/system/modules/AI Content Intelligence/
  Global Settings          ← thresholds, weights, tone, banned phrases, overrides
  Vendors/
    Anthropic              ← VendorName, ModelName (APIKey only used with ALLOW_SITECORE_KEYS)
    OpenAI
  Config/
    Tones/                 ← formal | conversational | technical
    Reading Levels/        ← elementary | high-school | college | expert
    Accessibility Levels/  ← AA | AAA

/sitecore/templates/modules/AI Content Intelligence/
  AI CI Global Settings · AI CI Vendor · AI CI Config Option
```

<img src="docs/images/contenttree.png" alt="The module items in Content Editor" width="300" />

## Development

```bash
cd src/sc-ai-content-intelligence-app
npm run dev            # dev server
npm test               # Vitest unit tests
npm run typecheck      # strict TypeScript
npm run lint           # ESLint
npm run format:check   # Prettier
```

| Path | Contents |
|------|----------|
| [`src/sc-ai-content-intelligence-app/`](src/sc-ai-content-intelligence-app/) | The Marketplace app (Next.js 16, React 19, Tailwind v4, shadcn/ui). See its [CLAUDE.md](src/sc-ai-content-intelligence-app/CLAUDE.md) for architecture and conventions. |
| [`src/content-intelligence/`](src/content-intelligence/) | The SCS module with the serialized templates and configuration items. |
| [`.github/workflows/ci.yml`](.github/workflows/ci.yml) | CI that runs typecheck, lint, format check, tests and build on every PR. |

## History

AI Content Intelligence began as an entry in the **Sitecore Hackathon 2026** (category *Best Marketplace App for AI*). It has since been hardened into a production-ready Marketplace module. A [demo video](https://drive.google.com/drive/folders/1z95xYTwvMlOq2RX8U0FUlmgVG7GEI9JS?usp=sharing) from the hackathon shows an earlier version of the UI.
