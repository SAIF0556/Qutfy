# IdeaNest

A personal, Deepstash-style app: paste an article, YouTube link, PDF or text and an LLM
distills it into idea cards. Cards live in your stash (tags, collections, search, stars) and
resurface daily with spaced repetition. Installable on your phone as a PWA.

## How learning works

- **Depth:** pick Quick (3-5 ideas), Standard (6-10), Deep (12-20) or Auto per capture. Auto lets the
  model choose from how dense the content is, not how long it is.
- **Gallery:** every captured video, article or PDF is saved with its progress. "Save for later" parks
  a link without using the LLM; pick a depth and start whenever you like. Resume picks up where you left off.
- **Go Deep:** on any card, tap Go Deep to branch into 3-6 more detailed cards (up to 3 levels). Return
  to the main path any time; the Map shows the whole tree.
- **Clipboard:** tapping the capture box pastes a copied link automatically (needs HTTPS or localhost
  and clipboard permission).

## Run locally

```bash
cp .env.example .env.local   # then set GEMINI_API_KEY (free: aistudio.google.com/apikey)
npm install
npm run dev
```

`.env.local` currently uses `LLM_PROVIDER=mock` (no network, fake cards) so you can click around.
Switch it to `gemini` once you have a key.

## LLM providers (free options)

- `gemini` (default): free tier, handles articles, YouTube links and PDFs.
- `openai`: any OpenAI-compatible endpoint (Groq, OpenRouter free models). Text/articles only.
- `mock`: for testing.

Note: on Gemini's free tier, Google may use prompts to improve its models. Avoid private documents.

## Deploy for phone use (free)

1. Create a Turso database (free) and set `DATABASE_URL` / `DATABASE_AUTH_TOKEN`.
2. Push to GitHub and import into Vercel.
3. Set env vars: `APP_PASSPHRASE` (required, the URL is public), `GEMINI_API_KEY`, the Turso vars.
4. Open the URL on your phone and use "Add to Home Screen". On Android, IdeaNest also appears in
   the share sheet. iOS doesn't support share targets, so paste links on iOS.

## Layout

- `src/lib/store.ts`: libSQL schema and queries (local file or Turso)
- `src/lib/llm.ts`: provider abstraction (Gemini / OpenAI-compatible / mock)
- `src/lib/capture.ts`: URL/PDF/YouTube/text to cards pipeline
- `src/app/api/*`: route handlers, protected by the passphrase cookie
- `src/components/*`: Today (review), Stash, Capture

## Ideas for later

Semantic search and related ideas (embeddings), browser extension, export to Markdown.
