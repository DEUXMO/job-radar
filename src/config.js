import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PROJECT_ROOT = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(PROJECT_ROOT, '.env') });

function parseBool(value, defaultValue) {
  if (value === undefined || value === '') return defaultValue;
  return ['1', 'true', 'yes', 'si', 'on'].includes(String(value).trim().toLowerCase());
}

function parseIntOr(value, defaultValue) {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) ? n : defaultValue;
}

function parseFloatOr(value, defaultValue) {
  const n = Number.parseFloat(String(value ?? ''));
  return Number.isFinite(n) ? n : defaultValue;
}

function resolveFromRoot(p, fallback) {
  const raw = (p || fallback || '').trim();
  return path.isAbsolute(raw) ? raw : path.resolve(PROJECT_ROOT, raw);
}

export const STATE_DIR = path.join(PROJECT_ROOT, 'state');
export const STATE_PATH = path.join(STATE_DIR, 'db.json');
export const DATA_DIR = path.join(PROJECT_ROOT, 'data');
export const SCREENSHOTS_DIR = path.join(DATA_DIR, 'screenshots');
export const PROFILE_PATH = path.join(PROJECT_ROOT, 'profile.json');

export function loadProfile(customPath = PROFILE_PATH) {
  const raw = fs.readFileSync(customPath, 'utf8');
  return JSON.parse(raw);
}

export const profile = loadProfile();

export const config = {
  telegramBotToken: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
  telegramChatId: (process.env.TELEGRAM_CHAT_ID || '').trim(),
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  geminiModel: (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim(),

  minMatchScore: parseIntOr(process.env.MIN_MATCH_SCORE, 35),
  maxNotificationsPerRun: parseIntOr(process.env.MAX_NOTIFICATIONS_PER_RUN, 12),
  maxAgeDays: parseFloatOr(process.env.MAX_AGE_DAYS, 7),
  preferUnderHours: parseFloatOr(process.env.PREFER_UNDER_HOURS, 24),
  maxApplicants: parseIntOr(process.env.MAX_APPLICANTS, 25),
  preferMaxExpYears: parseFloatOr(
    process.env.PREFER_MAX_EXP_YEARS,
    profile.experience?.preferredMaxYears ?? 2,
  ),
  maxAcceptableExpYears: parseFloatOr(
    process.env.MAX_ACCEPTABLE_EXP_YEARS,
    profile.experience?.acceptableMaxYears ?? 3,
  ),
  strictMaxExpYears: parseBool(process.env.STRICT_MAX_EXP_YEARS, false),
  searchIntervalHours: parseFloatOr(process.env.SEARCH_INTERVAL_HOURS, 4),

  enableLinkedin: parseBool(process.env.ENABLE_LINKEDIN, true),
  enableGetonbrd: parseBool(process.env.ENABLE_GETONBRD, true),
  enableComputrabajo: parseBool(process.env.ENABLE_COMPUTRABAJO, true),
  enableElempleo: parseBool(process.env.ENABLE_ELEMPLEO, true),
  enableMagneto: parseBool(process.env.ENABLE_MAGNETO, true),
  enableMitrabajo: parseBool(process.env.ENABLE_MITRABAJO, true),
  enableTalent: parseBool(process.env.ENABLE_TALENT, true),
  enableRemotive: parseBool(process.env.ENABLE_REMOTIVE, true),
  enableJobicy: parseBool(process.env.ENABLE_JOBICY, true),
  enableHimalayas: parseBool(process.env.ENABLE_HIMALAYAS, true),
  enableRemoteok: parseBool(process.env.ENABLE_REMOTEOK, true),
  enableWeworkremotely: parseBool(process.env.ENABLE_WEWORKREMOTELY, true),

  browserPath: resolveFromRoot(process.env.BROWSER_PATH, '/usr/bin/google-chrome'),
  browserProfileDir: resolveFromRoot(
    process.env.BROWSER_PROFILE_DIR,
    path.join(os.homedir(), '.config', 'job-radar-browser'),
  ),
  cvPath: resolveFromRoot(process.env.CV_PATH, path.join(DATA_DIR, 'cv.pdf')),
  headlessBrowser: parseBool(process.env.HEADLESS_BROWSER, false),
};
