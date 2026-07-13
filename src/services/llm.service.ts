import { openRouterClient } from "../config/openrouter";

export interface LLMResponse {
  response: string;
  tokenInput: number;
  tokenOutput: number;
}

export class LLMService {
  /**
   * Fetches chat completion from OpenRouter when cache miss occurs
   * @param prompt User prompt text
   */
  public async getCompletion(prompt: string): Promise<LLMResponse> {
    try {
      const response = await openRouterClient.post("/chat/completions", {
        model: "nvidia/nemotron-3-ultra-550b-a55b:free", // You can change this to any preferred model
        messages: [
          {
            role: "user",
            content: prompt,
          },
        ],
      });

      const choice = response.data?.choices?.[0];
      const textResponse = choice?.message?.content;
      const usage = response.data?.usage;

      if (!textResponse) {
        throw new Error("Empty response received from LLM provider.");
      }

      return {
        response: textResponse.trim(),
        tokenInput: usage?.prompt_tokens || 0,
        tokenOutput: usage?.completion_tokens || 0,
      };
    } catch (error: any) {
      console.error(
        "LLM Service Error:",
        error?.response?.data || error.message,
      );
      throw new Error(`LLM completion failed: ${error.message}`);
    }
  }
}
