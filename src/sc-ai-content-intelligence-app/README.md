# AI Content Intelligence: Marketplace App

The Next.js Marketplace app for the AI Content Intelligence module. It runs inside the Sitecore Pages Page Context Panel at the `/content-intelligence` route.

```bash
cp .env.local.example .env.local   # add ANTHROPIC_API_KEY and/or OPENAI_API_KEY
npm install
npm run dev                        # or: npm run build && npm start
npm test                           # unit tests
```

- **Install and register the app, and initialize the Sitecore items:** see the [repository README](../../README.md).
- **Architecture and conventions:** see [CLAUDE.md](CLAUDE.md).
