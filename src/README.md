# Source Code

| Folder | What it is |
|--------|------------|
| [`sc-ai-content-intelligence-app/`](sc-ai-content-intelligence-app/) | The **Marketplace app**: a Next.js application that runs inside Sitecore Pages, plus the server-side AI analysis API. Deploy this to your host (e.g. Vercel). |
| [`content-intelligence/`](content-intelligence/) | The **Sitecore items**: Sitecore Content Serialization (SCS) module with the templates and configuration items under `/sitecore/templates/modules/AI Content Intelligence` and `/sitecore/system/modules/AI Content Intelligence`. Optional: the app can create these items itself via **Initialize Settings**. Push with `dotnet sitecore ser push`. |
