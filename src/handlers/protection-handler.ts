import { Request, Response } from 'express';
import { redis } from '../config/redis';
import prisma from '../config/db.config';
import fixedWindow from '../lib/Fixed-Window/fs-new';
import tokenBucket from '../lib/Token-Bucket/tb-new';
import leakyBucket from '../lib/Leaky-Bucket/lb-new';
import Protect from '../lib/Shield/sh-new';
import { TokenBucketRedis, ShieldRedis, FixedWindowRedis, LeakyBucketRedis } from '../config/redis-store';

export const ProtectionHandler = async (req: Request, res: Response): Promise<Response> => {
  const { key, identificationKey, rateLimiting, shield, userId } = req.body;

  if (!key || !identificationKey) {
    return res.status(400).json({ message: 'Missing required parameters' });
  }

  try {
    // Validate API Key
    let apiKey: string | null;
    try {
      apiKey = await redis.get(`api_key:${key}`);
    } catch (redisError) {
      console.error('Redis error:', redisError);
      return res.status(500).json({ message: 'Error accessing Redis', error: redisError.message });
    }

    if (!apiKey) {
      let apiKeyFromDB;
      try {
        apiKeyFromDB = await prisma.apiKey.findUnique({
          where: { key },
          include: { user: true },
        });
      } catch (dbError) {
        console.error('Database error:', dbError);
        return res.status(500).json({ message: 'Error accessing database', error: dbError.message });
      }

      if (!apiKeyFromDB) {
        return res.status(400).json({ message: 'Invalid API Key' });
      }

      apiKey = apiKeyFromDB.user.id;

      try {
        await redis.set(`api_key:${key}`, apiKey, 'EX', 3600);
      } catch (redisSetError) {
        console.error('Redis set error:', redisSetError);
        // Log error but continue, as the API key has been validated via DB.
      }
    }

    let result = true;
    let shieldResult = true;

    // Rate Limiting
    if (rateLimiting) {
      const { algorithm } = rateLimiting.rule;

      try {
        switch (algorithm) {
            case 'TokenBucketRule': {
              const { refillRate, capacity , refillIntervalMs} = rateLimiting.rule;
              result = await tokenBucket({
                refillIntervalMs: refillIntervalMs,
                user_ID: userId,
                refillRate,
                capacity,
                API_KEY: key,
                store: TokenBucketRedis,
                identificationKey,
              });
              break;
            }
            case 'FixedWindowRule': {
              const { windowMs, limit } = rateLimiting.rule;
              result = await fixedWindow({
                user_ID: userId,
                windowMs,
                limit,
                API_KEY: key,
                store: FixedWindowRedis,
                identificationKey,
              });
              break;
            }
            case 'LeakyBucketRule': {
              const { leakRate, capacity, timeout } = rateLimiting.rule;
              result = await leakyBucket({
                user_ID: userId,
                capacity,
                refillRate: leakRate,
                refillIntervalMs: timeout,
                API_KEY: key,
                store: LeakyBucketRedis,
                identificationKey,
              });
              break;
            }
            default:
              console.error('Unrecognized rate-limiting algorithm:', algorithm);
              return res.status(400).json({ message: `Unsupported algorithm: ${algorithm}` });
          }          
      } catch (rateLimitError) {
        console.error('Rate limiting error:', rateLimitError);
        return res.status(500).json({ message: 'Error processing rate-limiting rule', error: rateLimitError.message });
      }
    }

    // Shield
    if (shield) {
      try {
            const { windowMs, limit, threshold, request } = shield;
            console.log(request)
            shieldResult = await Protect({
                req : request,
                user_ID: userId,
                limit,
                windowMs,
                API_KEY: key,
                store: ShieldRedis,
                identificationKey
            });
      } catch (shieldError) {
        console.error('Shield processing error:', shieldError);
        return res.status(500).json({ message: 'Error processing shield rule', error: shieldError.message });
      }
    }

    // Response Handling
    if (result && shieldResult) {
      return res.status(200).json({ message: 'Request allowed', isDenied: false });
    }

    return res.status(result ? 403 : 429).json({
      message: result ? 'Harmful content detected' : 'Rate limit exceeded',
      isDenied: true,
    });
  } catch (error) {
    console.error('Unexpected error:', error);
    return res.status(500).json({ message: 'Internal server error', error: error.message });
  }
};
