import { extractSkillsBatch } from "./gemini_parser";

const DEFAULT_SKILL_LIMIT = 10;
const COMMON_SKILL_CANDIDATES = [
  "python",
  "java",
  "javascript",
  "typescript",
  "react",
  "vue",
  "angular",
  "node.js",
  "express",
  "graphql",
  "rest apis",
  "html",
  "css",
  "sass",
  "sql",
  "nosql",
  "postgresql",
  "mysql",
  "mongodb",
  "redis",
  "aws",
  "azure",
  "gcp",
  "docker",
  "kubernetes",
  "terraform",
  "ci/cd",
  "git",
  "react native",
  "swift",
  "kotlin",
  "c++",
  "c#",
  "go",
  "rust",
  "php",
  "laravel",
  "django",
  "flask",
  "spring boot",
  "machine learning",
  "deep learning",
  "nlp",
  "computer vision",
  "data analysis",
  "data engineering",
  "tableau",
  "power bi",
  "excel",
  "figma",
  "ui/ux design",
  "product management",
  "project management",
  "agile",
  "scrum",
  "jira",
  "leadership",
  "communication",
  "stakeholder management",
  "salesforce",
  "crm",
  "seo",
  "sem",
  "copywriting",
  "content strategy",
  "digital marketing",
  "public speaking",
  "negotiation",
  "customer service",
];

const COMMON_SKILL_SET = new Set(COMMON_SKILL_CANDIDATES.map(skill => skill.toLowerCase()));
const DESCRIPTIVE_SUFFIXES = [
  "less",
  "ness",
  "ment",
  "tion",
  "sion",
  "ance",
  "ence",
  "hood",
  "ship",
  "ism",
  "ist",
  "ity",
  "ment",
  "able",
  "ible",
  "ary",
  "ory",
  "ing",
  "ers",
  "ence",
  "acy",
  "ous",
  "ally",
  "ally",
];
const GENERIC_SKILL_STOPWORDS = new Set([
  "tools",
  "tooling",
  "engagement",
  "engagements",
  "team",
  "teams",
  "customers",
  "clients",
  "people",
  "stakeholders",
  "stakeholder",
  "projects",
  "project",
  "solutions",
  "solution",
  "opportunities",
  "opportunity",
  "experience",
  "requirements",
  "responsibilities",
  "deliverables",
  "work",
  "tasks",
  "initiatives",
  "activities",
]);
const SHORT_SKILL_WHITELIST = new Set(["c", "c++", "c#", "css", "go", "aws", "sql", "seo", "ui", "ux", "nlp"]);
const TECH_KEYWORD_TOKENS = new Set([
  "analytics",
  "analysis",
  "analyst",
  "marketing",
  "sales",
  "product",
  "design",
  "security",
  "finance",
  "financial",
  "accounting",
  "operations",
  "automation",
  "devops",
  "data",
  "ai",
  "ml",
  "robotics",
  "testing",
  "quality",
  "support",
  "strategy",
  "cloud",
  "engineering",
  "research",
  "training",
  "growth",
]);
const SIGNAL_CHAR_REGEX = /[A-Z0-9+#/().&_-]/;
const LEADING_STOP_TOKENS = new Set([
  "our",
  "your",
  "their",
  "his",
  "her",
  "its",
  "the",
  "this",
  "that",
  "these",
  "those",
]);

const SKILL_CACHE = new Map<string, string[]>();
const GEMINI_DISABLED = import.meta.env?.VITE_DISABLE_GEMINI_JD_SKILLS === "true";

type ExtractJobSkillsInput = {
  title?: string;
  description?: string;
  keywords?: string[];
  limit?: number;
};

/**
 * Extracts a concise set of skills for each job posting with ONE Gemini call
 * (server-side batch). Falls back to provided keywords if the AI call fails.
 * Results are cached per job content.
 */
export async function extractJobSkillsBatch(inputs: ExtractJobSkillsInput[]): Promise<string[][]> {
  const prepared = inputs.map(input => {
    const limit = input.limit ?? DEFAULT_SKILL_LIMIT;
    const title = input.title ?? "";
    const description = stripHtml(input.description ?? "").slice(0, 3500);
    const keywords = (input.keywords ?? []).filter(Boolean);
    return { title, description, keywords, limit, key: makeCacheKey(title, description, keywords, limit) };
  });

  const results: string[][] = prepared.map(p => SKILL_CACHE.get(p.key) ?? []);
  const pendingIdx = prepared
    .map((p, i) =>
      SKILL_CACHE.has(p.key) || (!p.title.trim() && !p.description.trim() && !p.keywords.length) ? -1 : i,
    )
    .filter(i => i >= 0);
  if (!pendingIdx.length) return results;

  let aiLists: string[][] = [];
  if (!GEMINI_DISABLED) {
    try {
      aiLists = await extractSkillsBatch(
        pendingIdx.map(i => ({
          title: prepared[i].title,
          description: prepared[i].description,
          keywords: prepared[i].keywords,
        })),
        Math.max(...pendingIdx.map(i => prepared[i].limit)),
      );
    } catch (error) {
      console.warn("Gemini skill extraction failed, using keywords only.", error);
    }
  }

  pendingIdx.forEach((jobIdx, n) => {
    const p = prepared[jobIdx];
    const fromAi = aiLists[n] ?? [];
    const finalSkills = finalizeSkillList(fromAi.length ? fromAi : p.keywords, p.description, p.limit);
    if (fromAi.length) SKILL_CACHE.set(p.key, finalSkills);
    results[jobIdx] = finalSkills;
  });
  return results;
}

/** Single-job convenience wrapper. */
export async function extractJobSkills(input: ExtractJobSkillsInput): Promise<string[]> {
  const [skills] = await extractJobSkillsBatch([input]);
  return skills ?? [];
}

function stripHtml(value?: string): string {
  if (!value) return "";
  return value.replace(/<[^>]+>/g, " ");
}

function finalizeSkillList(skills: string[], description: string, limit: number): string[] {
  const deduped = dedupeSkills(skills);
  const loweredDescription = description.toLowerCase();
  deduped.sort((a, b) => {
    const ia = loweredDescription.indexOf(a.toLowerCase());
    const ib = loweredDescription.indexOf(b.toLowerCase());
    const safeA = ia === -1 ? Number.MAX_SAFE_INTEGER : ia;
    const safeB = ib === -1 ? Number.MAX_SAFE_INTEGER : ib;
    if (safeA !== safeB) return safeA - safeB;
    return a.localeCompare(b);
  });
  return deduped.slice(0, limit);
}

function dedupeSkills(skills: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const rawSkill of skills) {
    const sanitized = sanitizeSkill(rawSkill);
    if (!sanitized) continue;
    const normalized = sanitized.toLowerCase();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(sanitized);
  }
  return result;
}

function makeCacheKey(title: string, description: string, keywords: string[], limit: number): string {
  return JSON.stringify({ title, description, keywords, limit });
}

function sanitizeSkill(value?: string): string | null {
  const trimmed = (value || "").trim();
  if (!trimmed) return null;
  if (!isMeaningfulSkill(trimmed)) return null;
  return trimmed;
}

function isMeaningfulSkill(value: string): boolean {
  const normalized = value.toLowerCase();
  if (GENERIC_SKILL_STOPWORDS.has(normalized)) return false;

  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (!tokens.length) return false;
  if (tokens.every(token => GENERIC_SKILL_STOPWORDS.has(token))) return false;
  const hasTechKeyword = tokens.some(token => TECH_KEYWORD_TOKENS.has(token));
  if (LEADING_STOP_TOKENS.has(tokens[0])) return false;

  if (tokens.length === 1) {
    const token = tokens[0];
    if (token.length <= 2 && !SHORT_SKILL_WHITELIST.has(token)) return false;
    const isAllLower = value === value.toLowerCase();
    const hasSignalChars = SIGNAL_CHAR_REGEX.test(value);
    const inDictionary = COMMON_SKILL_SET.has(token);
    if (!inDictionary && isAllLower && !hasSignalChars && !hasTechKeyword) {
      return false;
    }
    if (looksDescriptive(token) && !inDictionary) {
      return false;
    }
  }

  if (tokens.length > 1) {
    const nonStopTokens = tokens.filter(token => !GENERIC_SKILL_STOPWORDS.has(token));
    if (!nonStopTokens.length) return false;
    if (nonStopTokens.every(looksDescriptive)) return false;
  }

  const signalScore = computeSkillSignal(value, tokens, hasTechKeyword);
  return signalScore > 0;
}

function computeSkillSignal(rawValue: string, tokens: string[], hasTechKeyword: boolean): number {
  let score = 0;
  const original = rawValue.trim();
  const normalized = original.toLowerCase();

  if (COMMON_SKILL_SET.has(normalized)) score += 3;
  if (tokens.some(token => COMMON_SKILL_SET.has(token))) score += 2;
  if (hasTechKeyword) score += 1;

  if (/[A-Z]{2,}/.test(original)) score += 1;
  if (SIGNAL_CHAR_REGEX.test(original)) score += 1;
  if (original.includes(" ") || original.includes("-") || original.includes("/")) score += 1;
  if (tokens.length >= 2) score += 1;

  const descriptorPenalty = tokens.filter(token => looksDescriptive(token) && !COMMON_SKILL_SET.has(token)).length;
  score -= descriptorPenalty;

  return score;
}

function looksDescriptive(token: string): boolean {
  if (!token) return false;
  if (COMMON_SKILL_SET.has(token)) return false;
  return DESCRIPTIVE_SUFFIXES.some(suffix => token.length > suffix.length + 1 && token.endsWith(suffix));
}
