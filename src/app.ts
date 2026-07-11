import express, { Request, Response, NextFunction } from "express";
import dotenv from "dotenv";
import { CacheController } from "./controllers/cache.controller";
import { disconnectDatabase } from "./config/database";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

const cacheController = new CacheController();

// Target route for LLM Semantic Cache Gateway
app.post("/api/v1/chat", cacheController.handlePrompt);

// Global Error Handler Middleware
app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  console.error("Unhandled Error:", err.message || err);
  res.status(500).json({
    error: "Internal Server Error",
    message: err.message || "An unexpected error occurred.",
  });
});

// Start the Express server
const server = app.listen(PORT, () => {
  console.log(
    `[server]: Semantic Cache Gateway is running on http://localhost:${PORT}`,
  );
});

// Handle graceful shutdown for Prisma client disconnect
const shutdown = async () => {
  console.log("\n[server]: Shutting down gracefully...");
  server.close(async () => {
    await disconnectDatabase();
    console.log("[server]: Database disconnected. Process terminated.");
    process.exit(0);
  });
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
