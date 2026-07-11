import { EmbeddingService } from "./embedding.service";
import { LLMService } from "./llm.service";
import { CacheRepository } from "../repositories/cache.repository";

export interface CacheQueryResult {
  source: "cache_semantic" | "llm_live";
  response: string;
  similarity?: number;
  savings?: {
    tokensSaved: number;
  };
}

export class CacheService {
  private embeddingService: EmbeddingService;
  private llmService: LLMService;
  private cacheRepository: CacheRepository;

  constructor() {
    this.embeddingService = new EmbeddingService();
    this.llmService = new LLMService();
    this.cacheRepository = new CacheRepository();
  }

  /**
   * Orchestrates the semantic cache lookup and LLM fallback flow
   */
  public async handleRequest(
    prompt: string,
    threshold = 0.92,
  ): Promise<CacheQueryResult> {
    // 1. Generate embedding for the incoming prompt
    const { embedding } = await this.embeddingService.generate(prompt);

    // 2. Search for semantically similar prompts in Neon Database
    const cacheHit = await this.cacheRepository.findSimilar(
      embedding,
      threshold,
    );

    if (cacheHit) {
      // Async fire-and-forget to increment hit count without blocking the response
      this.cacheRepository.incrementHit(cacheHit.id).catch(console.error);

      return {
        source: "cache_semantic",
        response: cacheHit.response,
        similarity: cacheHit.similarity,
        savings: {
          tokensSaved: cacheHit.tokenInput,
        },
      };
    }

    // 3. Cache Miss: Request full completion from LLM provider
    const llmResult = await this.llmService.getCompletion(prompt);

    // 4. Background Processing: Save new data to cache asynchronously
    this.saveToCacheBackground(
      prompt,
      llmResult.response,
      embedding,
      llmResult.tokenInput,
      llmResult.tokenOutput,
    );

    return {
      source: "llm_live",
      response: llmResult.response,
    };
  }

  /**
   * Asynchronously saves the interaction to Neon Database in the background
   */
  private saveToCacheBackground(
    prompt: string,
    response: string,
    embedding: number[],
    tokenInput: number,
    tokenOutput: number,
  ): void {
    this.cacheRepository
      .save({
        prompt,
        response,
        embedding,
        tokenInput,
        tokenOutput,
      })
      .catch((err) =>
        console.error("Failed to save semantic cache in background:", err),
      );
  }
}
