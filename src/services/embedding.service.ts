import { openRouterClient } from "../config/openrouter";

export class EmbeddingService {
  /**
   * Converts a prompt text into a vector embedding (1536 dimensions) via OpenRouter
   * @param text Raw prompt from the user
   * @returns An object containing the 1536-dimensional array and the number of input tokens used
   */
  public async generate(
    text: string,
  ): Promise<{ embedding: number[]; tokens: number }> {
    try {
      // Clean up excess whitespaces in the prompt for cache consistency
      const sanitizedText = text.trim().replace(/\s+/g, " ");

      const response = await openRouterClient.post("/embeddings", {
        model: "openai/text-embedding-3-small",
        input: sanitizedText,
      });

      const embedding = response.data?.data?.[0]?.embedding;
      const tokens = response.data?.usage?.prompt_tokens || 0;

      if (!embedding || !Array.isArray(embedding)) {
        throw new Error(
          "Invalid embedding structure returned from OpenRouter.",
        );
      }

      return {
        embedding,
        tokens,
      };
    } catch (error: any) {
      console.error(
        "Error generating embedding:",
        error?.response?.data || error.message,
      );
      throw new Error(`Embedding generation failed: ${error.message}`);
    }
  }
}
