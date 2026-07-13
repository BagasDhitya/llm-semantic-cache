import { Request, Response, NextFunction } from "express";
import { CacheService } from "../services/cache.service";

export class CacheController {
  private cacheService: CacheService;

  constructor() {
    this.cacheService = new CacheService();
  }

  public handlePrompt = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { prompt, threshold = 0.92 } = req.body;

      if (!prompt || typeof prompt !== "string") {
        res.status(400).json({
          error: 'Property "prompt" is required and must be a string.',
        });
        return;
      }

      const parsedThreshold = parseFloat(threshold.toString());

      const result = await this.cacheService.handleRequest(
        prompt.trim(),
        parsedThreshold,
      );

      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };
}
