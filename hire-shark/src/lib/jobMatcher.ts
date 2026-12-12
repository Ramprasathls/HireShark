import type { ResumeParsed, MatchResult, JobPreferences } from "../types";
import { fetchJobs } from "./jobsApi";
import { extractJobSkillsBatch } from "./skillExtractor";

const MATCH_THRESHOLD = 0.5;
const MAX_SKILL_BADGES = 10;

type SkillVector = {
  raw: string;
  normalized: string;
  vector: number[];
};

type SkillEmbeddingEngine = {
  vectorize(text: string): number[];
  cosine(a: number[], b: number[]): number;
};

export async function matchJobs(resume: ResumeParsed, preferences: JobPreferences, limit = 10): Promise<MatchResult[]> {
  const { source, jobs: listings } = await fetchJobs(preferences);
  if (!listings.length) return [];

  const jobs = listings.map(j => ({
    id: j.jobId,
    title: j.title,
    company: j.company,
    description: j.description || "",
    keywords: [] as string[],
    location: j.location,
    applyUrl: j.url,
    jobUrl: j.url,
    salary: j.salary,
    jobType: j.jobType,
    postedDate: j.postedDate,
    source: j.source || source,
  }));

  const resumeSkills = dedupeSkills(resume.skills ?? []);
  const resumeSkillMap = new Map(resumeSkills.map(skill => [normalizeSkill(skill), skill]));

  let jobSkillLists: string[][] = [];
  try {
    const batches = await extractJobSkillsBatch(
      jobs.map(job => ({ title: job.title ?? "", description: job.description ?? "", keywords: job.keywords })),
    );
    jobSkillLists = batches.map(list => dedupeSkills(list ?? []));
  } catch (error) {
    console.warn("Failed to extract job skills", error);
    jobSkillLists = jobs.map(() => []);
  }

  const skillCorpus = Array.from(new Set([...resumeSkills, ...jobSkillLists.flat()])).filter(Boolean);
  const embeddingEngine = skillCorpus.length ? await buildSkillEmbeddingEngine(skillCorpus) : null;
  const vectorCache = new Map<string, number[]>();
  const getVector = (text: string): number[] => {
    const key = normalizeSkill(text);
    if (vectorCache.has(key)) {
      return vectorCache.get(key)!;
    }
    const vec = embeddingEngine ? embeddingEngine.vectorize(text) : [];
    vectorCache.set(key, vec);
    return vec;
  };

  const resumeSkillVectors: SkillVector[] = embeddingEngine
    ? resumeSkills.map(skill => ({
        raw: skill,
        normalized: normalizeSkill(skill),
        vector: getVector(skill),
      }))
    : [];

  const results: MatchResult[] = jobs.map((job, idx) => {
    const jobSkills = jobSkillLists[idx] ?? [];
    const jobSkillVectors: SkillVector[] = jobSkills.map(skill => ({
      raw: skill,
      normalized: normalizeSkill(skill),
      vector: getVector(skill),
    }));

    const matchedSkills: string[] = [];
    const missingSkills: string[] = [];
    let coverageSum = 0;

    for (const jobSkill of jobSkillVectors) {
      if (!jobSkill.normalized) continue;

      if (resumeSkillMap.has(jobSkill.normalized)) {
        matchedSkills.push(jobSkill.raw);
        coverageSum += 1;
        continue;
      }

      let bestScore = 0;
      if (embeddingEngine && vectorHasMagnitude(jobSkill.vector) && resumeSkillVectors.length) {
        for (const resumeSkill of resumeSkillVectors) {
          if (!vectorHasMagnitude(resumeSkill.vector)) continue;
          const similarity = embeddingEngine.cosine(jobSkill.vector, resumeSkill.vector);
          if (similarity > bestScore) {
            bestScore = similarity;
          }
        }
      }

      const contribution = Math.max(0, Math.min(1, bestScore));
      coverageSum += contribution;
      if (bestScore >= MATCH_THRESHOLD) {
        matchedSkills.push(jobSkill.raw);
      } else if (contribution < 1) {
        missingSkills.push(jobSkill.raw);
      }
    }

    const totalRequired = jobSkills.length;
    const matchedCount = matchedSkills.length;
    const missingCount = missingSkills.length;
    const coverage = totalRequired ? coverageSum / totalRequired : 0;

    return {
      jobId: job.id,
      title: job.title,
      company: job.company ?? "",
      score: Math.min(1, coverage),
      matchedSkills: matchedSkills.slice(0, MAX_SKILL_BADGES),
      missingSkills: missingSkills.slice(0, MAX_SKILL_BADGES),
      matchedSkillCount: matchedCount,
      missingSkillCount: missingCount,
      totalJobSkills: totalRequired,
      snippet: job.description ? job.description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300) : undefined,
      location: job.location,
      salary: job.salary,
      jobType: job.jobType,
      url: job.jobUrl || job.applyUrl,
      applyUrl: job.applyUrl || job.jobUrl,
      postedDate: job.postedDate,
      source: job.source,
    } as MatchResult;
  });

  return results.sort((a, b) => b.score - a.score).slice(0, limit);
}

function normalizeSkill(value: string): string {
  const lowered = (value || "")
    .toLowerCase()
    .replace(/[^\w\s#+/./-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return stemSkill(lowered);
}

function stemSkill(value: string): string {
  let result = value;
  result = result.replace(/\b(development|developing)\b/g, "develop");
  result = result.replace(/\b(engineering|engineer|engineers)\b/g, "engineer");
  result = result.replace(/\b(programming|programmer|programmers)\b/g, "program");
  result = result.replace(/\b(designer|designers|designing)\b/g, "design");
  result = result.replace(/\b(optimization|optimisation|optimizing)\b/g, "optimize");
  result = result.replace(/\b(maintenance|maintaining)\b/g, "maintain");
  result = result.replace(/\b(problem solving|problem-solving)\b/g, "problem solving");
  // Drop simple plurals.
  result = result.replace(/\b(\w+?)s\b/g, "$1");
  return result.trim();
}

function dedupeSkills(list: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of list) {
    const normalized = normalizeSkill(item || "");
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(item.trim());
  }
  return result;
}

function vectorHasMagnitude(vec: number[]): boolean {
  return Array.isArray(vec) && vec.some(v => Math.abs(v) > 1e-6);
}

async function buildSkillEmbeddingEngine(corpus: string[]): Promise<SkillEmbeddingEngine> {
  try {
    const { getSkipGramAdapter } = await import("./skipgramAdapter");
    const adapter = await getSkipGramAdapter(corpus);
    if (adapter) {
      return {
        vectorize: (text: string) => adapter.vectorizeText(normalizeSkill(text)),
        cosine: (a: number[], b: number[]) => adapter.cosineSimilarity(a, b),
      };
    }
  } catch (error) {
    console.warn("Skip-gram adapter unavailable, falling back to TF-IDF", error);
  }

  const { buildVectorizer, cosineSimilarity } = await import("./embeddings");
  const vectorizer = buildVectorizer(corpus.map(normalizeSkill));
  return {
    vectorize: (text: string) => vectorizer.vectorize(normalizeSkill(text)),
    cosine: (a: number[], b: number[]) => cosineSimilarity(a, b),
  };
}
