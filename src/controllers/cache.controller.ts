import { Request, Response, NextFunction } from "express";
import { CacheService } from "../services/cache.service";

export class CacheController {
  private cacheService: CacheService;

  constructor() {
    this.cacheService = new CacheService();
  }

  /**
   * Handles incoming prompt requests and routes through the semantic cache service
   */
  public handlePrompt = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { prompt, threshold } = req.body;

      if (!prompt || typeof prompt !== "string") {
        res
          .status(400)
          .json({
            error: 'Property "prompt" is required and must be a string.',
          });
        return;
      }

      // threshold is optional, will fallback to 0.92 in service if not provided
      const parsedThreshold = threshold
        ? parseFloat(threshold as string)
        : undefined;

      const result = await this.cacheService.handleRequest(
        prompt,
        parsedThreshold,
      );

      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };
}
