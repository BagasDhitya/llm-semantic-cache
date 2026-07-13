import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import Redis from "ioredis";
import dotenv from "dotenv";
import { randomUUID } from "crypto";
import { EmbeddingService } from "./embedding.service";
import { LLMService } from "./llm.service";

dotenv.config();

export class CacheService {
  private prisma: PrismaClient;
  private redis: Redis;
  private embeddingService: EmbeddingService;
  private llmService: LLMService;

  constructor() {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error("Missing DATABASE_URL");

    const pool = new pg.Pool({ connectionString: databaseUrl });
    const adapter = new PrismaPg(pool);
    this.prisma = new PrismaClient({ adapter });

    this.redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
      maxRetriesPerRequest: null,
    });
    this.redis.on("error", (err) => {
      console.error("[Redis] Connection error dropped:", err.message);
    });

    this.embeddingService = new EmbeddingService();
    this.llmService = new LLMService();
  }

  public async handleRequest(prompt: string, threshold: number) {
    const exactCache = await this.redis.get(prompt);
    if (exactCache) {
      return {
        source: "cache_exact_redis",
        response: exactCache,
        savings: { comment: "100% network & embedding bypass" },
      };
    }

    // ganti axios.post manual -> pakai EmbeddingService
    const { embedding: promptEmbedding, tokens: embeddingTokens } =
      await this.embeddingService.generate(prompt);
    const embeddingString = `[${promptEmbedding.join(",")}]`;

    const results: any[] = await this.prisma.$queryRaw`
      SELECT id, prompt, response, 1 - (embedding <=> ${embeddingString}::vector) AS similarity
      FROM "prompt_caches"
      WHERE 1 - (embedding <=> ${embeddingString}::vector) >= ${threshold}
      ORDER BY similarity DESC
      LIMIT 1
    `;

    if (results.length > 0) {
      const semanticMatch = results[0];
      try {
        await this.redis.set(prompt, semanticMatch.response, "EX", 3600);
      } catch (redisError) {
        console.error(
          "Failed to write to Redis during Semantic Hit:",
          redisError,
        );
      }

      return {
        source: "cache_semantic_neon",
        response: semanticMatch.response,
        similarity: Number(semanticMatch.similarity),
        savings: { embeddingTokensUsed: embeddingTokens },
      };
    }

    // ganti axios.post manual -> pakai LLMService
    const {
      response: aiAnswer,
      tokenInput,
      tokenOutput,
    } = await this.llmService.getCompletion(prompt);

    await this.prisma.$executeRaw`
  INSERT INTO "prompt_caches" (id, prompt, response, embedding, "tokenInput", "tokenOutput", "updatedAt")
  VALUES (${randomUUID()}, ${prompt}, ${aiAnswer}, ${embeddingString}::vector, ${tokenInput}, ${tokenOutput}, NOW())
`;

    try {
      await this.redis.set(prompt, aiAnswer, "EX", 3600);
    } catch (redisError) {
      console.error("Failed to write to Redis during LLM Live:", redisError);
    }

    return {
      source: "llm_live",
      response: aiAnswer,
      usage: { tokenInput, tokenOutput },
    };
  }
}
