/* eslint-disable @typescript-eslint/no-explicit-any -- third-party job API payloads are untyped JSON */
import { json, rateLimit, type Env } from "./http.js";

/**
 * Job search with free sources, tried in order:
 *   1. Adzuna (free developer key, US listings with salary data)
 *   2. Remotive (no key, remote jobs, server-side search)
 *   3. Arbeitnow (no key, filtered by title here)
 * Results are normalized to one shape and cached briefly per query.
 */

export type JobListing = {
  jobId: string;
  title: string;
  company: string;
  description: string;
  location?: string;
  salary?: string;
  jobType?: string;
  url?: string;
  postedDate?: string;
  source: "adzuna" | "remotive" | "arbeitnow";
};

type Query = { what: string; jobType?: string; minSalary?: string; maxSalary?: string; country: string };

const CACHE_TTL_MS = 15 * 60 * 1000;
const cache = new Map<string, { at: number; payload: { source: string; jobs: JobListing[] } }>();
const RESULTS = 12;

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

function salaryRange(min?: number, max?: number, predicted?: boolean | string): string | undefined {
  const lo = typeof min === "number" ? usd.format(min) : undefined;
  const hi = typeof max === "number" ? usd.format(max) : undefined;
  if (!lo && !hi) return undefined;
  const prefix = predicted === true || predicted === "1" ? "Estimated " : "";
  if (lo && hi) return lo === hi ? `${prefix}${lo}` : `${prefix}${lo} - ${hi}`;
  return `${prefix}${lo ? `${lo}+` : hi}`;
}

async function fetchJson(url: string, fetchImpl: typeof fetch, timeoutMs = 8000): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: { accept: "application/json", "user-agent": "HireShark portfolio demo" },
    });
    if (!res.ok) throw new Error(`${new URL(url).hostname} responded ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function searchAdzuna(q: Query, env: Env, fetchImpl: typeof fetch): Promise<JobListing[]> {
  const appId = env.ADZUNA_APP_ID?.trim();
  const appKey = env.ADZUNA_APP_KEY?.trim();
  if (!appId || !appKey) return [];
  const params = new URLSearchParams({
    app_id: appId,
    app_key: appKey,
    results_per_page: String(RESULTS),
    what: q.what,
    "content-type": "application/json",
  });
  if (q.minSalary) params.set("salary_min", q.minSalary);
  if (q.maxSalary) params.set("salary_max", q.maxSalary);
  if (q.jobType === "full-time") params.set("full_time", "1");
  if (q.jobType === "part-time") params.set("part_time", "1");
  if (q.jobType === "contract") params.set("contract", "1");

  const data = await fetchJson(
    `https://api.adzuna.com/v1/api/jobs/${q.country}/search/1?${params.toString()}`,
    fetchImpl,
  );
  return (data?.results ?? []).map((job: any): JobListing => ({
    jobId: `adzuna-${job.id}`,
    title: job.title ?? "",
    company: job.company?.display_name ?? "",
    description: job.description ?? "",
    location: job.location?.display_name,
    salary: salaryRange(job.salary_min, job.salary_max, job.salary_is_predicted) ?? "Not provided",
    jobType: (job.contract_time || job.contract_type || "").replace(/_/g, " ") || undefined,
    url: job.redirect_url,
    postedDate: job.created,
    source: "adzuna",
  }));
}

export async function searchRemotive(q: Query, fetchImpl: typeof fetch): Promise<JobListing[]> {
  const params = new URLSearchParams({ search: q.what, limit: String(RESULTS) });
  const data = await fetchJson(`https://remotive.com/api/remote-jobs?${params.toString()}`, fetchImpl);
  return (data?.jobs ?? []).slice(0, RESULTS).map((job: any): JobListing => ({
    jobId: `remotive-${job.id}`,
    title: job.title ?? "",
    company: job.company_name ?? "",
    description: job.description ?? "",
    location: job.candidate_required_location ? `Remote (${job.candidate_required_location})` : "Remote",
    salary: job.salary || "Not provided",
    jobType: (job.job_type || "").replace(/_/g, " ") || undefined,
    url: job.url,
    postedDate: job.publication_date,
    source: "remotive",
  }));
}

export async function searchArbeitnow(q: Query, fetchImpl: typeof fetch): Promise<JobListing[]> {
  const data = await fetchJson("https://www.arbeitnow.com/api/job-board-api", fetchImpl);
  const terms = q.what.toLowerCase().split(/\s+/).filter(t => t.length > 2);
  return (data?.data ?? [])
    .filter((job: any) => {
      const hay = `${job.title} ${(job.tags ?? []).join(" ")}`.toLowerCase();
      return terms.length === 0 || terms.some(t => hay.includes(t));
    })
    .slice(0, RESULTS)
    .map((job: any): JobListing => ({
      jobId: `arbeitnow-${job.slug}`,
      title: job.title ?? "",
      company: job.company_name ?? "",
      description: job.description ?? "",
      location: job.remote ? `Remote / ${job.location ?? ""}`.trim() : job.location,
      salary: "Not provided",
      jobType: (job.job_types ?? [])[0],
      url: job.url,
      postedDate: typeof job.created_at === "number" ? new Date(job.created_at * 1000).toISOString() : undefined,
      source: "arbeitnow",
    }));
}

export async function searchJobs(
  q: Query,
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<{ source: string; jobs: JobListing[]; errors: string[] }> {
  const errors: string[] = [];
  const attempts: Array<[string, () => Promise<JobListing[]>]> = [
    ["adzuna", () => searchAdzuna(q, env, fetchImpl)],
    ["remotive", () => searchRemotive(q, fetchImpl)],
    ["arbeitnow", () => searchArbeitnow(q, fetchImpl)],
  ];
  for (const [name, run] of attempts) {
    try {
      const jobs = await run();
      if (jobs.length) return { source: name, jobs, errors };
    } catch (error) {
      errors.push(`${name}: ${(error as Error).message}`);
    }
  }
  return { source: "none", jobs: [], errors };
}

export async function handleJobs(request: Request, env: Env, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  const limited = rateLimit(request, "jobs", Number(env.RATE_LIMIT_PER_10_MIN || 40));
  if (limited) return limited;

  const url = new URL(request.url);
  const what = (url.searchParams.get("what") || "").replace(/-/g, " ").trim().slice(0, 100);
  if (!what) return json({ error: "Missing 'what' (job role) parameter." }, 400);

  const q: Query = {
    what,
    jobType: url.searchParams.get("jobType") || undefined,
    minSalary: (url.searchParams.get("minSalary") || "").replace(/\D/g, "") || undefined,
    maxSalary: (url.searchParams.get("maxSalary") || "").replace(/\D/g, "") || undefined,
    country: (env.ADZUNA_COUNTRY || "us").toLowerCase(),
  };

  const key = JSON.stringify(q);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return json(hit.payload);

  const { source, jobs, errors } = await searchJobs(q, env, fetchImpl);
  if (errors.length) console.warn("[api/jobs]", errors.join(" | "));
  const payload = { source, jobs };
  if (jobs.length) cache.set(key, { at: Date.now(), payload });
  return json(payload);
}
