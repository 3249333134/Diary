import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dirname, "../../..");
dotenv.config({ path: path.join(projectRoot, ".env"), quiet: true });

/** AI 配置可在数据卷 ai-config.json 中热覆盖（优先级高于环境变量），避免重建容器。 */
const dataDir = process.env.DIARY_DATA_DIR ? path.resolve(process.env.DIARY_DATA_DIR) : path.join(projectRoot, "data");
let aiOverride: Record<string, unknown> = {};
try {
  const parsed = JSON.parse(fs.readFileSync(path.join(dataDir, "ai-config.json"), "utf8"));
  if (parsed && typeof parsed === "object") aiOverride = parsed as Record<string, unknown>;
} catch { /* 没有覆盖文件时使用环境变量 */ }
const aiValue = (name: string, fallback: string) => {
  const value = aiOverride[name];
  return typeof value === "string" && value.trim() ? value.trim() : process.env[name] || fallback;
};

export const config = {
  host: process.env.HOST || "127.0.0.1",
  port: Number(process.env.PORT || 4319),
  vaultRoot: path.resolve(process.env.OBSIDIAN_DIR || "D:/prj/obsidian"),
  dataDir,
  timezone: process.env.DIARY_TIMEZONE || "Asia/Shanghai",
  demoDatabase: process.env.DIARY_DEMO_DB || '',
  db: {
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "diary",
  },
  sessionSecret: process.env.SESSION_SECRET || "dev-secret-change-me",
  ai: {
    url: aiValue("AI_API_URL", "https://api.openai.com/v1").replace(/\/$/, ""),
    key: aiValue("AI_API_KEY", ""),
    model: aiValue("AI_MODEL", "gpt-4o-mini"),
    automatic: aiValue("AI_AUTO_SUMMARY", "false") === "true",
    proxy: aiValue("AI_PROXY", ""),
    timeout: Number(aiValue("AI_TIMEOUT_MS", "18000")),
  },
} as const;

export const vaultPaths = {
  daily: "00_INPUT-输入池/每日记录",
  weekly: "01_UNDERSTAND-理解层/周复盘/独立日记",
  material: "02_CONTENT-内容引擎/素材库/独立日记",
  system: "07_SYSTEM-系统/独立日记",
} as const;
