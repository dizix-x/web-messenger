import { Redis } from "ioredis";
import { env } from "./config.js";

class MemoryRedis {
  private store = new Map<string, { value: string; exp?: number }>();
  private sets = new Map<string, Set<string>>();

  async get(key: string) {
    const e = this.store.get(key);
    if (!e) return null;
    if (e.exp && Date.now() > e.exp) {
      this.store.delete(key);
      return null;
    }
    return e.value;
  }

  async set(key: string, value: string, mode?: string, ttl?: number) {
    const exp = mode === "EX" && ttl ? Date.now() + ttl * 1000 : undefined;
    this.store.set(key, { value, exp });
    return "OK";
  }

  async incr(key: string) {
    const cur = Number((await this.get(key)) ?? "0") + 1;
    const existing = this.store.get(key);
    this.store.set(key, { value: String(cur), exp: existing?.exp });
    return cur;
  }

  async expire(key: string, seconds: number) {
    const e = this.store.get(key);
    if (!e) return 0;
    e.exp = Date.now() + seconds * 1000;
    return 1;
  }

  async sadd(key: string, member: string) {
    if (!this.sets.has(key)) this.sets.set(key, new Set());
    this.sets.get(key)!.add(member);
    return 1;
  }

  async srem(key: string, member: string) {
    this.sets.get(key)?.delete(member);
    return 1;
  }

  async smembers(key: string) {
    return [...(this.sets.get(key) ?? [])];
  }

  async del(...keys: string[]) {
    for (const key of keys) {
      this.store.delete(key);
      this.sets.delete(key);
    }
    return keys.length;
  }
}

type RedisLike = {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string, mode?: string, ttl?: number) => Promise<unknown>;
  incr: (key: string) => Promise<number>;
  expire: (key: string, seconds: number) => Promise<number | unknown>;
  sadd: (key: string, member: string) => Promise<number | unknown>;
  srem: (key: string, member: string) => Promise<number | unknown>;
  smembers: (key: string) => Promise<string[]>;
  del: (...keys: string[]) => Promise<number | unknown>;
};

let redis: RedisLike;
let usingMemory = false;

export async function initRedis(): Promise<RedisLike> {
  try {
    const client = new Redis(env.redisUrl, {
      maxRetriesPerRequest: 1,
      connectTimeout: 1500,
      retryStrategy: () => null,
      lazyConnect: true,
    });
    client.on("error", () => {
      /* suppress unhandled error noise while probing */
    });
    await client.connect();
    await client.ping();
    redis = {
      get: (key) => client.get(key),
      set: async (key, value, mode?, ttl?) => {
        if (mode === "EX" && typeof ttl === "number") {
          return client.set(key, value, "EX", ttl);
        }
        return client.set(key, value);
      },
      incr: (key) => client.incr(key),
      expire: (key, seconds) => client.expire(key, seconds),
      sadd: (key, member) => client.sadd(key, member),
      srem: (key, member) => client.srem(key, member),
      smembers: (key) => client.smembers(key),
      del: (...keys) => client.del(...keys),
    };
    usingMemory = false;
    console.log("[redis] connected");
    return redis;
  } catch (err) {
    console.warn("[redis] unavailable, using in-memory store:", (err as Error).message);
    redis = new MemoryRedis();
    usingMemory = true;
    return redis;
  }
}

export function getRedis() {
  if (!redis) throw new Error("Redis not initialized");
  return redis;
}

export function isMemoryRedis() {
  return usingMemory;
}

const FAIL_KEY = (ip: string) => `auth:fail:${ip}`;
const BLACKLIST_SET = "ip:blacklist";

export async function recordAuthFailure(ip: string, reason: string) {
  const r = getRedis();
  const key = FAIL_KEY(ip);
  const count = await r.incr(key);
  if (count === 1) await r.expire(key, 3600);
  await r.sadd(BLACKLIST_SET, ip);
  return { count, reason };
}

export async function isIpBlocked(ip: string) {
  const r = getRedis();
  const members = await r.smembers(BLACKLIST_SET);
  return members.includes(ip);
}

export async function unblockIp(ip: string) {
  await getRedis().srem(BLACKLIST_SET, ip);
  await getRedis().del(FAIL_KEY(ip));
}

export async function listBlockedIpsFromRedis() {
  return getRedis().smembers(BLACKLIST_SET);
}
