import type { JobPreferences } from "../types";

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
  source: string;
};

/** Fetches jobs from the server-side /api/jobs route (Adzuna → Remotive → Arbeitnow). */
export async function fetchJobs(preferences: JobPreferences): Promise<{ source: string; jobs: JobListing[] }> {
  const role =
    preferences.jobRole === "other" ? preferences.customJobRole : preferences.jobRole || preferences.customJobRole;
  const what = (role || "").replace(/-/g, " ").trim();
  if (!what) return { source: "none", jobs: [] };

  const params = new URLSearchParams({ what });
  if (preferences.jobType) params.set("jobType", preferences.jobType);
  if (preferences.minSalary) params.set("minSalary", preferences.minSalary);
  if (preferences.maxSalary) params.set("maxSalary", preferences.maxSalary);

  try {
    const res = await fetch(`/api/jobs?${params.toString()}`);
    if (!res.ok) throw new Error(`Job search failed (${res.status})`);
    const data = await res.json();
    return { source: data.source ?? "none", jobs: Array.isArray(data.jobs) ? data.jobs : [] };
  } catch (error) {
    console.error("Error fetching jobs:", error);
    return { source: "none", jobs: [] };
  }
}
