import { Request, Response } from "express";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import Redis from "ioredis";
import axios from "axios";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("Missing DATABASE_URL");

const pool = new pg.Pool({ connectionString: databaseUrl });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379");

const openRouterClient = axios.create({
  baseURL: "https://openrouter.ai/api/v1",
  headers: {
    Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
    "Content-Type": "application/json",
    "HTTP-Referer": "http://localhost:3000",
    "X-Title": "Semantic Cache Gateway",
  },
});

export const handleChatGateway = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const { prompt, threshold = 0.92 } = req.body;

    if (!prompt) {
      res
        .status(400)
        .json({ error: "Bad Request", message: "Prompt is required" });
      return;
    }

    const exactCache = await redis.get(prompt);
    if (exactCache) {
      res.status(200).json({
        source: "cache_exact_redis",
        response: exactCache,
        savings: { comment: "100% network & embedding bypass" },
      });
      return;
    }

    const embeddingResponse = await openRouterClient.post("/embeddings", {
      model: "text-embedding-3-small",
      input: prompt,
    });

    const promptEmbedding = embeddingResponse.data.data[0].embedding;
    const embeddingString = `[${promptEmbedding.join(",")}]`;

    const results: any[] = await prisma.$queryRaw`
      SELECT id, prompt, response, 1 - (embedding <=> ${embeddingString}::vector) AS similarity
      FROM "SemanticCache"
      WHERE 1 - (embedding <=> ${embeddingString}::vector) >= ${parseFloat(threshold.toString())}
      ORDER BY similarity DESC
      LIMIT 1
    `;

    if (results.length > 0) {
      const semanticMatch = results[0];

      await redis.set(prompt, semanticMatch.response, "EX", 3600);

      res.status(200).json({
        source: "cache_semantic_neon",
        response: semanticMatch.response,
        similarity: semanticMatch.similarity,
        savings: { tokensSaved: 54 },
      });
      return;
    }

    const llmResponse = await openRouterClient.post("/chat/completions", {
      model: "openrouter/free",
      messages: [{ role: "user", content: prompt }],
    });

    const aiAnswer = llmResponse.data.choices[0].message.content;

    await prisma.$executeRaw`
      INSERT INTO "SemanticCache" (prompt, response, embedding)
      VALUES (${prompt}, ${aiAnswer}, ${promptEmbedding}::vector)
    `;

    await redis.set(prompt, aiAnswer, "EX", 3600);

    res.status(200).json({
      source: "llm_live",
      response: aiAnswer,
    });
  } catch (error: any) {
    res.status(500).json({
      error: "Internal Server Error",
      message: error.message || "Something went wrong",
    });
  }
};
