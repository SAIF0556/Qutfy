# Qütfy

**Skip the noise. Curated wisdom, plucked daily.**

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

- `gemini` (default): free tier, handles articles, YouTube links and PDFs. Starts with `gemini-4-hydrogen`;
  when a model hits its free-tier rate limit it falls back to `gemini-3.8-flash`, then `gemini-3.5-flash-lite`.
- `openai`: any OpenAI-compatible endpoint (Groq, OpenRouter free models). Text/articles only.
- `mock`: for testing.

Note: on Gemini's free tier, Google may use prompts to improve its models. Avoid private documents.

## Deploy for phone use (free)

Nothing runs on your laptop once this is deployed.

1. **Turso** (database): sign up at turso.tech, create a database, then copy its URL (`libsql://...`) and
   create an auth token.
2. **GitHub**: push this folder to a (private) repository.
3. **Vercel**: import the repo, then add these environment variables:
   - `APP_PASSPHRASE`: required, because the URL is public.
   - `DATABASE_URL` and `DATABASE_AUTH_TOKEN`: from Turso.
   - `LLM_PROVIDER` plus that provider's key and model (see `.env.example`).
4. Open the Vercel URL on your phone and choose "Add to Home Screen".

Switching LLM later is only an environment-variable change in Vercel (then redeploy): `gemini`, `openai`
(Groq, OpenRouter, OpenAI, DeepSeek, Ollama...), or `anthropic` (Claude API).

## Offline (metro mode)

After one online visit the app shell loads without a connection. Open the Gallery while online and every
learned source is cached, so you can read, learn and use Go Deep branches you already generated. Things you
do offline (marking cards learned, review answers, resume position, "Save for later") are stored on the
phone and synced when you're back online. Capturing with an LLM and generating new Go Deep branches need
internet. Tip: open the Gallery and Today tabs before you go underground.

## Nightly batch with Claude Code (no API key)

During the day, add things with **Save for later** (links or text; they show as "Queued" in the Gallery). In
the evening, on your laptop:

```bash
cp .env.nightly.example .env.nightly   # set QUTFY_URL (your Vercel URL) and QUTFY_PASSPHRASE
npm run nightly                        # writes cards for the queue + pre-builds 40 Go Deep branches
npm run nightly -- --deeper=100        # more branches   (--no-deeper to skip, --dry to just list)
```

It uses `claude -p` (your Claude plan) and uploads the cards to the deployed app, so your phone has
everything ready, including Go Deep branches, which then work offline. Set `NIGHTLY_MODEL=haiku` to go
lighter on plan limits. For YouTube install `brew install yt-dlp` (needs English captions) and for PDF links
`brew install poppler`. Check Anthropic's terms for your plan before automating Claude Code.

## Layout

- `src/lib/store.ts`: libSQL schema and queries (local file or Turso)
- `src/lib/llm.ts`: provider abstraction (Gemini / OpenAI-compatible / Anthropic / mock)
- `public/sw.js`, `src/lib/outbox.ts`: offline cache and change queue
- `src/lib/capture.ts`: URL/PDF/YouTube/text to cards pipeline
- `src/app/api/*`: route handlers, protected by the passphrase cookie
- `src/components/*`: Today (review), Stash, Capture

## Ideas for later

Semantic search and related ideas (embeddings), browser extension, export to Markdown.
