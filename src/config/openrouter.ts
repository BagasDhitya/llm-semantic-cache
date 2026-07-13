import axios from "axios";
import dotenv from "dotenv";

dotenv.config();

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;

if (!OPENROUTER_API_KEY) {
  throw new Error("Missing OPENROUTER_API_KEY in environment variables.");
}

export const openRouterClient = axios.create({
  baseURL: "https://openrouter.ai/api/v1",
  timeout: 30000,
  headers: {
    Authorization: `Bearer ${OPENROUTER_API_KEY}`,
    "Content-Type": "application/json",
    "HTTP-Referer": "https://github.com/BagasDhitya/llm-semantic-cache",
    "X-Title": "LLM Semantic Cache Gateway",
  },
});
