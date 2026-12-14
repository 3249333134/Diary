import { syncIdentity } from "./obsidian-sync.js";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { pool, queryRows } from "./db.js";
import { config } from "./config.js";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 天

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

function generateToken(): string {
  return crypto.randomBytes(48).toString("hex");
}

export async function createSession(userId: number): Promise<string> {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await pool.query(
    "INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)",
    [token, userId, expiresAt]
  );
  return token;
}

export async function verifySession(token: string): Promise<number | null> {
  const rows = await queryRows<{ user_id: number; expires_at: Date }>("SELECT user_id, expires_at FROM sessions WHERE token = ?", [token]);
  if (rows.length === 0) return null;
  const row = rows[0];
  if (new Date(row.expires_at) < new Date()) {
    await pool.query("DELETE FROM sessions WHERE token = ?", [token]);
    return null;
  }
  return row.user_id;
}

export async function destroySession(token: string): Promise<void> {
  await pool.query("DELETE FROM sessions WHERE token = ?", [token]);
}

export function setSessionCookie(reply: FastifyReply, token: string) {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  const forwarded = reply.request.headers["x-forwarded-proto"];
  const isHttps = String(forwarded || "").split(",")[0].trim() === "https" || reply.request.protocol === "https";
  // 跨站来源（如 App 的 localhost 壳访问云服务器）必须 SameSite=None 才能带上 Cookie；None 要求 Secure
  const origin = reply.request.headers.origin;
  const host = reply.request.headers.host;
  const crossSite = !!origin && !!host && !String(origin).includes(String(host));
  const sameSite = crossSite && isHttps ? "SameSite=None" : "SameSite=Lax";
  const secure = isHttps ? "; Secure" : "";
  reply.header(
    "Set-Cookie",
    `session=${token}; HttpOnly; ${sameSite}; Path=/; Max-Age=${maxAge}${secure}`
  );
}

export function clearSessionCookie(reply: FastifyReply) {
  reply.header(
    "Set-Cookie",
    "session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT"
  );
}

export function getSessionToken(request: FastifyRequest): string | null {
  const raw = request.headers.cookie;
  if (!raw) return null;
  const match = raw.split(";").map((s) => s.trim()).find((s) => s.startsWith("session="));
  return match ? decodeURIComponent(match.slice("session=".length)) : null;
}

declare module "fastify" {
  interface FastifyRequest {
    userId: number | null;
  }
}

/* ── 登录 / 注册限流：同一来源在窗口内最多尝试 N 次，防止公网爆破 ── */
const AUTH_WINDOW_MS = 10 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 12;
const authAttempts = new Map<string, { count: number; resetAt: number }>();

export function clientIp(request: FastifyRequest): string {
  const header = request.headers["x-forwarded-for"];
  const raw = Array.isArray(header) ? header[0] : header;
  const first = raw ? String(raw).split(",")[0].trim() : "";
  return first || request.ip || "unknown";
}

/** 记一次认证尝试；返回 0 表示放行，否则返回需要等待的秒数 */
export function authThrottle(request: FastifyRequest): number {
  const ip = clientIp(request);
  const now = Date.now();
  if (authAttempts.size > 5000) {
    for (const [key, value] of authAttempts) if (value.resetAt <= now) authAttempts.delete(key);
  }
  const entry = authAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    authAttempts.set(ip, { count: 1, resetAt: now + AUTH_WINDOW_MS });
    return 0;
  }
  entry.count += 1;
  if (entry.count > AUTH_MAX_ATTEMPTS) return Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
  return 0;
}

export function authThrottleReset(request: FastifyRequest): void {
  authAttempts.delete(clientIp(request));
}

/** 凭据规范化：全角转半角（中文输入法常见误输入）、去首尾空格 */
export function normalizeCredential(value: unknown): string {
  return String(value ?? "").normalize("NFKC").trim();
}

export function registerAuth(server: FastifyInstance) {
  server.decorateRequest("userId", null);

  // 解析 session 的 preHandler：所有 /api/* 路由（除 /api/auth/* 和 /api/health）
  server.addHook("preHandler", async (request, reply) => {
    const url = request.url;
    if (url.startsWith("/api/auth/") || url === "/api/health") return;
    // 匿名 AI 文本解析：不读取任何用户数据，供本地优先的 App 在未登录时调用
    if (url.startsWith("/api/capture/parse/anon")) return;
    if (!url.startsWith("/api/")) return;
    if(config.demoDatabase && config.host==='127.0.0.1'&&!getSessionToken(request)){request.userId=1;return;}

    if(url.startsWith('/api/obsidian-sync/v1/')) {
      const token=request.headers.authorization?.match(/^Bearer (.+)$/)?.[1]||'';
      const userId=await syncIdentity(token);
      if(!userId){reply.code(401).send({error:'设备授权无效或已撤销',code:'AUTH_REQUIRED'});return;}
      request.userId=userId;return;
    }
    const token = getSessionToken(request);
    if (!token) {
      reply.code(401).send({ error: "未登录",code:'AUTH_REQUIRED',requestId:request.id });
      return;
    }
    const userId = await verifySession(token);
    if (!userId) {
      reply.code(401).send({ error: "登录已过期",code:'AUTH_REQUIRED',requestId:request.id });
      return;
    }
    request.userId = userId;
  });
}
