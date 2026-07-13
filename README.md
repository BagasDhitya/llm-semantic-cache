# LLM Semantic Cache Gateway

A token-cost optimization gateway for LLM applications. It sits in front of any LLM provider (via OpenRouter) and intercepts repeated or semantically similar prompts, serving cached responses instead of paying for a new LLM completion every time.

Two layers of caching work together:

1. **Exact-match cache (Redis)** — instant lookup for identical prompts.
2. **Semantic-match cache (Neon Postgres + pgvector)** — catches paraphrased prompts that mean the same thing, using cosine similarity search over embeddings.

If neither cache has a match, the request falls through to a live LLM call, and the result is stored in both caches for future reuse.

## Why this matters

Every LLM API call costs money and time. Many real-world applications receive the same or very similar questions repeatedly ("What's your refund policy?", "Can I get a refund?", "How do refunds work?"). This gateway reduces redundant LLM calls by recognizing when a new prompt is close enough in meaning to something already answered.

## Architecture

```
                          ┌─────────────────────┐
   Client Request ──────► │   Express Controller │
                          └──────────┬───────────┘
                                     │
                                     ▼
                          ┌─────────────────────┐
                          │     CacheService      │
                          └──────────┬───────────┘
                                     │
                    ┌────────────────┼────────────────┐
                    ▼                ▼                ▼
             ┌─────────────┐  ┌─────────────┐  ┌──────────────┐
             │ Redis        │  │ Neon         │  │ OpenRouter    │
             │ (exact match)│  │ (pgvector    │  │ (embeddings + │
             │              │  │  semantic    │  │  chat         │
             │              │  │  search)     │  │  completion)  │
             └─────────────┘  └─────────────┘  └──────────────┘
```

**Request flow:**

1. Check Redis for an exact string match on the prompt → return immediately if found (`cache_exact_redis`).
2. If no exact match, generate an embedding for the prompt via OpenRouter.
3. Search Neon (pgvector) for a stored prompt whose embedding is similar enough (above the configured threshold) → return that cached response (`cache_semantic_neon`), and backfill Redis for next time.
4. If no semantic match either, call the LLM live (`llm_live`), store the new prompt + embedding + response in Neon, and cache it in Redis.

## Tech Stack

| Layer                     | Technology                                        |
| ------------------------- | ------------------------------------------------- |
| Runtime                   | Node.js + TypeScript                              |
| Web framework             | Express                                           |
| Exact-match cache         | Redis (Upstash) via `ioredis`                     |
| Semantic-match cache      | Neon (serverless Postgres) + `pgvector`           |
| ORM                       | Prisma with `@prisma/adapter-pg` (driver adapter) |
| LLM & Embeddings provider | OpenRouter (model-agnostic gateway)               |

## Prerequisites

- Node.js 18+
- A [Neon](https://neon.tech) Postgres database with the `vector` extension enabled
- An [Upstash](https://upstash.com) Redis instance (or any Redis instance that supports TLS)
- An [OpenRouter](https://openrouter.ai) API key with available credits (or a valid free-tier model — see [Notes on model selection](#notes-on-model-selection))

## Setup

### 1. Clone and install dependencies

```bash
git clone <your-repo-url>
cd llm-semantic-cache
npm install
```

### 2. Configure environment variables

Copy the example file and fill in your own credentials:

```bash
cp .env.example .env
```

See [`.env.example`](./.env.example) for the required variables:

```dotenv
# Database Connection (Neon PostgreSQL)
DATABASE_URL="postgresql://username:password@ep-host-name.ap-southeast-1.aws.neon.tech/dbname?sslmode=require"

# API Keys
OPENROUTER_API_KEY="your_openrouter_api_key_here"

# Redis URL — must use rediss:// (TLS) for Upstash
REDIS_URL="rediss://default:your_password@your-endpoint.upstash.io:6379"
```

**Important:** if your Redis password contains special characters, either copy the full connection string directly from your Upstash dashboard's "Connect" tab, or URL-encode special characters manually (e.g. `@` → `%40`).

### 3. Enable pgvector on Neon

Open the Neon SQL Editor for your database and run:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

### 4. Run Prisma migrations

```bash
npx prisma migrate dev --name init
```

This creates the `prompt_caches` table based on `prisma/schema.prisma`.

### 5. (Recommended) Add a vector index for faster similarity search

```sql
CREATE INDEX ON "prompt_caches" USING hnsw (embedding vector_cosine_ops);
```

Without this index, similarity search does a full table scan — fine for small volumes, but it will slow down as the cache grows.

### 6. Start the server

```bash
npm run dev
```

You should see:

```
[server]: Semantic Cache Gateway is running on http://localhost:3000
```

## API Reference

### `POST /api/v1/chat`

**Request body:**

```json
{
  "prompt": "Explain photosynthesis in simple terms",
  "threshold": 0.85
}
```

| Field       | Type   | Required             | Description                                                                         |
| ----------- | ------ | -------------------- | ----------------------------------------------------------------------------------- |
| `prompt`    | string | Yes                  | The user's question or instruction                                                  |
| `threshold` | number | No (default: `0.92`) | Cosine similarity threshold (0–1) for semantic matches. Higher = stricter matching. |

**Response (exact cache hit):**

```json
{
  "source": "cache_exact_redis",
  "response": "...",
  "savings": { "comment": "100% network & embedding bypass" }
}
```

**Response (semantic cache hit):**

```json
{
  "source": "cache_semantic_neon",
  "response": "...",
  "similarity": 0.91,
  "savings": { "embeddingTokensUsed": 12 }
}
```

**Response (cache miss, live LLM call):**

```json
{
  "source": "llm_live",
  "response": "...",
  "usage": { "tokenInput": 24, "tokenOutput": 187 }
}
```

**Error response (validation failure):**

```json
{
  "error": "Property \"prompt\" is required and must be a string."
}
```

## Testing

### Option A — Automated bash script

A test script is included (`test-semantic-cache.sh`) that runs through exact-match, semantic-match, cache-miss, threshold, and validation scenarios automatically, reporting latency and cache source for each.

```bash
chmod +x test-semantic-cache.sh
./test-semantic-cache.sh
```

### Option B — Postman

See [Postman Testing Guide](#postman-testing-guide) below for step-by-step manual testing instructions.

## Postman Testing Guide

1. **Create a new request** in Postman: `POST http://localhost:3000/api/v1/chat`
2. **Headers:** `Content-Type: application/json`
3. **Body → raw → JSON**

Run these scenarios in order:

| #   | Scenario                        | Body                                                                         | Expected `source`                                       |
| --- | ------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------- |
| 1   | Cache miss (new prompt)         | `{"prompt": "Explain photosynthesis for a beginner", "threshold": 0.85}`     | `llm_live`                                              |
| 2   | Exact match (same prompt again) | _(identical body to #1)_                                                     | `cache_exact_redis`                                     |
| 3   | Semantic match (paraphrase)     | `{"prompt": "Can you explain how photosynthesis works?", "threshold": 0.85}` | `cache_semantic_neon`                                   |
| 4   | Unrelated prompt                | `{"prompt": "Recipe for beef rendang", "threshold": 0.85}`                   | `llm_live`                                              |
| 5   | Strict threshold                | Same as #3, but `"threshold": 0.98`                                          | May fall back to `llm_live` if similarity is below 0.98 |
| 6   | Validation error                | `{"prompt": ""}`                                                             | HTTP 400                                                |

**Tip:** Add this script in the **Scripts (Tests)** tab of each request to auto-verify results:

```javascript
pm.test("Status is 200", () => {
  pm.response.to.have.status(200);
});

pm.test("Source matches expectation", () => {
  const json = pm.response.json();
  pm.expect(json.source).to.exist;
});

pm.test("Response time recorded", () => {
  console.log(`Latency: ${pm.response.responseTime}ms`);
});
```

Once all requests have test scripts, use **Run Collection** (Collection Runner) to execute the whole suite and get a pass/fail summary automatically.

## Notes on model selection

OpenRouter's free-tier model lineup changes frequently — models get deprecated or replaced without much notice. Before hardcoding a model slug in `llm.service.ts` or `embedding.service.ts`, verify it's still active at [openrouter.ai/models](https://openrouter.ai/models).

If you see a `402 Payment Required` error, it means the selected model requires paid credits and your OpenRouter balance is insufficient. Either top up credits, or switch to a currently available `:free` model.

## Troubleshooting

| Error                                                         | Cause                                                                                           | Fix                                                                                   |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `ECONNRESET` on Redis connect                                 | Wrong protocol (`redis://` instead of `rediss://`) for a TLS-required provider like Upstash     | Use `rediss://` and ensure the password is URL-encoded                                |
| `WRONGPASS invalid username-password pair`                    | Incorrect/stale Redis password                                                                  | Copy the connection string directly from your provider's dashboard                    |
| `relation "X" does not exist` (Postgres code `42P01`)         | Table name in raw SQL doesn't match the actual table (check `@@map` in schema)                  | Align raw query table name with the Prisma-mapped table name                          |
| `invalid input syntax for type vector` (code `22P02`)         | Passing a raw JS array to a `vector` column instead of a bracket-formatted string               | Format the embedding as `[0.1,0.2,...]` string before inserting                       |
| `null value in column "id"` / `"updatedAt"` (code `23502`)    | Prisma-managed defaults (`@default(uuid())`, `@updatedAt`) don't apply when using `$executeRaw` | Populate these columns manually in the raw query                                      |
| `Request failed with status code 404` from LLM/embedding call | Model slug no longer exists on OpenRouter                                                       | Check [openrouter.ai/models](https://openrouter.ai/models) for the current valid slug |
| `Request failed with status code 402`                         | Insufficient OpenRouter credits for the selected paid model                                     | Top up credits or switch to a `:free` model                                           |

## License

MIT
