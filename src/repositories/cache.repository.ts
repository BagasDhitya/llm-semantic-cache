import { prisma } from "../config/database";
import { PromptCache } from "@prisma/client";

export class CacheRepository {
  /**
   * Performs semantic search using Cosine Similarity via pgvector raw SQL
   */
  public async findSimilar(
    embedding: number[],
    threshold: number = 0.92,
  ): Promise<(PromptCache & { similarity: number }) | null> {
    // Format array to string representation compatible with pgvector format e.g., '[0.1, 0.2, ...]'
    const vectorString = `[${embedding.join(",")}]`;

    const results = await prisma.$queryRawUnsafe<any[]>(`
      SELECT id, prompt, response, "tokenInput", "tokenOutput", "hitCount", "createdAt", "updatedAt",
             (1 - (embedding <=> '${vectorString}'::vector)) as similarity
      FROM prompt_caches
      WHERE (1 - (embedding <=> '${vectorString}'::vector)) > ${threshold}
      ORDER BY embedding <=> '${vectorString}'::vector ASC
      LIMIT 1;
    `);

    if (!results || results.length === 0) return null;

    return {
      ...results[0],
      similarity: Number(results[0].similarity),
    };
  }

  /**
   * Saves a new prompt, its response, and its vector embedding to the database
   */
  public async save(data: {
    prompt: string;
    response: string;
    embedding: number[];
    tokenInput: number;
    tokenOutput: number;
  }): Promise<void> {
    const vectorString = `[${data.embedding.join(",")}]`;

    await prisma.$executeRawUnsafe(
      `
      INSERT INTO prompt_caches (id, prompt, response, embedding, "tokenInput", "tokenOutput", "hitCount", "createdAt", "updatedAt")
      VALUES (
        gen_random_uuid(), 
        $1, 
        $2, 
        '${vectorString}'::vector, 
        $3, 
        $4, 
        0, 
        NOW(), 
        NOW()
      );
    `,
      data.prompt,
      data.response,
      data.tokenInput,
      data.tokenOutput,
    );
  }

  /**
   * Increments the hit counter whenever a cache hit occurs
   */
  public async incrementHit(id: string): Promise<void> {
    await prisma.promptCache.update({
      where: { id },
      data: { hitCount: { increment: 1 } },
    });
  }
}
