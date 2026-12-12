// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- loose fetch mocks */
import { describe, it, expect, vi } from "vitest";
import { handleJobs, searchJobs } from "../_lib/jobs";
import { handleGemini } from "../_lib/gemini";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const remotivePayload = {
  jobs: [
    {
      id: 7,
      title: "Data Analyst",
      company_name: "Acme",
      description: "<p>SQL and Tableau</p>",
      candidate_required_location: "USA",
      salary: "$90k",
      job_type: "full_time",
      url: "https://remotive.com/job/7",
      publication_date: "2026-12-01T00:00:00",
    },
  ],
};

describe("searchJobs fallback chain", () => {
  it("skips Adzuna without keys and uses Remotive", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.includes("remotive.com") ? jsonResponse(remotivePayload) : jsonResponse({}, 500),
    );
    const out = await searchJobs({ what: "data analyst", country: "us" }, {}, fetchMock as any);
    expect(out.source).toBe("remotive");
    expect(out.jobs[0]).toMatchObject({ title: "Data Analyst", company: "Acme", jobType: "full time" });
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("adzuna"))).toBe(false);
  });

  it("uses Adzuna when keys exist, keeping credentials server-side", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      jsonResponse({
        results: [
          {
            id: 1,
            title: "Workday Analyst",
            company: { display_name: "Globex" },
            description: "HCM",
            location: { display_name: "Chicago, IL" },
            salary_min: 90000,
            salary_max: 110000,
            salary_is_predicted: "1",
            contract_time: "full_time",
            redirect_url: "https://adzuna.com/1",
            created: "2026-12-01",
          },
        ],
      }),
    );
    const out = await searchJobs(
      { what: "workday analyst", country: "us", jobType: "full-time" },
      { ADZUNA_APP_ID: "id", ADZUNA_APP_KEY: "key" },
      fetchMock as any,
    );
    expect(out.source).toBe("adzuna");
    expect(out.jobs[0].salary).toBe("Estimated $90,000 - $110,000");
    expect(String(fetchMock.mock.calls[0][0])).toContain("full_time=1");
  });

  it("falls through to Arbeitnow when others return nothing", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("remotive")) return jsonResponse({ jobs: [] });
      return jsonResponse({
        data: [
          { slug: "a", title: "Senior Data Analyst", tags: [], company_name: "X", description: "", remote: true, location: "Berlin", url: "u", job_types: [], created_at: 1764547200 },
          { slug: "b", title: "Chef", tags: [], company_name: "Y", description: "", remote: false, location: "Paris", url: "u", job_types: [] },
        ],
      });
    });
    const out = await searchJobs({ what: "data analyst", country: "us" }, {}, fetchMock as any);
    expect(out.source).toBe("arbeitnow");
    expect(out.jobs.map(j => j.title)).toEqual(["Senior Data Analyst"]);
  });
});

describe("handleJobs", () => {
  it("rejects a missing role", async () => {
    const res = await handleJobs(new Request("http://x/api/jobs"), {}, vi.fn() as any);
    expect(res.status).toBe(400);
  });

  it("rate-limits per IP", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(remotivePayload));
    const env = { RATE_LIMIT_PER_10_MIN: "2" };
    const req = () =>
      new Request("http://x/api/jobs?what=qa+" + Math.random(), { headers: { "x-forwarded-for": "9.9.9.9" } });
    expect((await handleJobs(req(), env, fetchMock as any)).status).toBe(200);
    expect((await handleJobs(req(), env, fetchMock as any)).status).toBe(200);
    expect((await handleJobs(req(), env, fetchMock as any)).status).toBe(429);
  });
});

describe("handleGemini guards", () => {
  const post = (body: unknown) =>
    new Request("http://x/api/gemini", { method: "POST", body: JSON.stringify(body), headers: { "x-forwarded-for": "1.1.1.1" } });

  it("fails clearly without a server key", async () => {
    const res = await handleGemini(post({ task: "suggestRoles", input: {} }), {});
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/GEMINI_API_KEY/);
  });

  it("rejects unknown tasks and unsupported files before calling Gemini", async () => {
    const env = { GEMINI_API_KEY: "test" };
    expect((await handleGemini(post({ task: "freeform", input: {} }), env)).status).toBe(400);
    expect(
      (await handleGemini(post({ task: "parseResume", input: { file: { data: "AA", mimeType: "application/zip" } } }), env)).status,
    ).toBe(415);
    expect((await handleGemini(new Request("http://x/api/gemini"), env)).status).toBe(405);
  });
});
