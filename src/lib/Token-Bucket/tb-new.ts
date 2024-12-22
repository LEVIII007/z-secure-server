import RedisStore from "./cache"

interface TokenBucket {
  user_ID: string;
  capacity: number;
  refillRate: number;
  refillIntervalMs: number;
  API_KEY: string;
  store: RedisStore;
  identificationKey: string;
}

async function tokenBucket({
  user_ID,
  capacity,
  refillRate,
  refillIntervalMs,
  API_KEY,
  store,
  identificationKey,
}: TokenBucket): Promise<boolean> {
  try {
    const redisKey = `${API_KEY}.${identificationKey}.${user_ID}`;
    const lastRefillTimeKey = `${redisKey}.lastRefill`;
    const now = Date.now();

    // Fetch the current state of the bucket
    let currentTokens = Number(await store.get(redisKey));
    let lastRefillTime = Number(await store.get(lastRefillTimeKey));

    // Initialize bucket if first time
    if (isNaN(currentTokens) || isNaN(lastRefillTime)) {
      currentTokens = capacity;
      lastRefillTime = now;
      
      // Set initial values with TTL
      await store.set(redisKey, currentTokens, 15000);
      await store.set(lastRefillTimeKey, lastRefillTime, 15000);
      
      // No need to calculate refill for first request
      if (currentTokens < 1) {
        return false;
      }
      
      const remainingTokens = currentTokens - 1;
      await store.set(redisKey, remainingTokens, 15000);
      return true;
    }

    // Calculate elapsed time and tokens to refill
    const elapsedMs = now - lastRefillTime;
    const refillIntervals = Math.floor(elapsedMs / refillIntervalMs);
    const refillTokens = refillIntervals * refillRate;
    const newTokens = Math.min(capacity, currentTokens + refillTokens);

    // Check if request can be allowed
    if (newTokens < 1) {
      return false;
    }

    // Update bucket state
    const remainingTokens = newTokens - 1;
    const updatedRefillTime = refillIntervals > 0 
      ? lastRefillTime + refillIntervals * refillIntervalMs
      : lastRefillTime;

    // Update Redis with new values and preserve TTL
    await store.set(redisKey, remainingTokens, 15000);
    await store.set(lastRefillTimeKey, updatedRefillTime, 15000);

    return true;

  } catch (error) {
    console.error("Error in tokenBucket:", error.message);
    // In case of Redis errors, you might want to fail closed instead of open
    return false;
  }
}

export default tokenBucket;