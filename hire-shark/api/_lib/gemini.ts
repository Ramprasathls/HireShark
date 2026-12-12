import { GoogleGenAI } from "@google/genai";
import { json, rateLimit, readJson, type Env } from "./http.js";

/**
 * Server-side Gemini gateway. The browser never sees the API key.
 * Prompts live here (not in the client), so this endpoint can't be used as a
 * free general-purpose LLM proxy: it only runs the three HireShark tasks.
 */

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const MAX_TEXT_CHARS = 60_000;
const MAX_FILE_BASE64_CHARS = 4_000_000; // ~3 MB file; Vercel body limit is 4.5 MB
const ALLOWED_FILE_TYPES = new Set(["application/pdf", "image/png", "image/jpeg"]);
const MAX_JOBS_PER_BATCH = 25;

type ResumeInput = { text?: string; file?: { data: string; mimeType: string } };
type JobInput = { title?: string; description?: string; keywords?: string[] };

type GeminiRequest =
  | { task: "parseResume"; input: ResumeInput }
  | { task: "suggestRoles"; input: { resume: unknown } }
  | { task: "extractSkills"; input: { jobs: JobInput[]; limit?: number } };

const RESUME_PROMPT = `
Extract the following information from the resume and return it as a JSON object with this structure:
{
  "name": "", "email": "", "phone": "", "location": "", "summary": "",
  "skills": [],
  "education": [{ "degree": "", "field": "", "institution": "", "location": "", "start": "", "end": "", "gpa": "", "honors": [] }],
  "experiences": [{ "company": "", "title": "", "start": "", "end": "", "bullets": [] }],
  "confidence": { "personalInfo": 0.0, "experience": 0.0, "skills": 0.0, "education": 0.0 }
}

Important:
- Skills must be exhaustive: include hard skills, tools, frameworks, domains, certifications, and relevant soft skills.
- Infer skills from projects/responsibilities even if not in a "Skills" section.
- Keep skill items 1-4 words, deduplicated and normalized.
- Extract all education entries including degrees and certifications.
- If you cannot find any information for a field, leave it as an empty string or an empty array.
- If the uploaded file is not a resume, still return the JSON object with low confidence values.
`.trim();

function rolesPrompt(resume: unknown): string {
  return `Based on the following resume, generate a list of 5-10 potential job roles that would be a good fit for this person. Return ONLY a JSON array of strings. Job titles should be concise and simple.

Resume:
${JSON.stringify(resume, null, 2).slice(0, MAX_TEXT_CHARS)}`;
}

function skillsPrompt(jobs: JobInput[], limit: number): string {
  const blocks = jobs
    .map((job, i) => {
      const description = stripHtml(job.description ?? "").slice(0, 3000);
      const keywords = (job.keywords ?? []).filter(Boolean).join(", ") || "none";
      return `### Job ${i}\nTitle: ${job.title || "(missing)"}\nKeywords: ${keywords}\nDescription:\n${description || "(missing)"}`;
    })
    .join("\n\n");

  return `You extract the most important skills a candidate needs for each job below. Infer required skills even if only implied by responsibilities.
- Focus on technologies, tools, frameworks, domain skills, certifications, and relevant soft skills.
- Exclude locations, schedules, pay/benefits, employment type, headcount, and generic nouns.
- Up to ${limit} unique skill phrases per job, each 1-4 words, title-cased when appropriate.
- Return ONLY a JSON array with exactly ${jobs.length} elements, in the same order as the jobs. Each element is an array of skill strings.

${blocks}`;
}

function stripHtml(value: string): string {
  return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function parseJsonLoose(text: string): unknown {
  const cleaned = text.replace(/```json/gi, "").replace(/```/g, "").trim();
  return JSON.parse(cleaned);
}

export async function handleGemini(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const apiKey = (env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return json({ error: "Server is missing GEMINI_API_KEY." }, 500);

  const limited = rateLimit(request, "gemini", Number(env.RATE_LIMIT_PER_10_MIN || 40));
  if (limited) return limited;

  let body: GeminiRequest;
  try {
    body = (await readJson(request, MAX_FILE_BASE64_CHARS + MAX_TEXT_CHARS)) as GeminiRequest;
  } catch (error) {
    return json({ error: (error as Error).message || "Invalid JSON body" }, 400);
  }

  const ai = new GoogleGenAI({ apiKey });
  const model = (env.GEMINI_MODEL || DEFAULT_MODEL).trim();

  const generate = async (parts: Array<Record<string, unknown>>) => {
    const response = await ai.models.generateContent({
      model,
      contents: [{ role: "user", parts }],
      config: { responseMimeType: "application/json", temperature: 0 },
    });
    return parseJsonLoose(response.text ?? "");
  };

  try {
    switch (body?.task) {
      case "parseResume": {
        const { text, file } = body.input ?? {};
        const parts: Array<Record<string, unknown>> = [{ text: RESUME_PROMPT }];
        if (typeof text === "string" && text.trim()) {
          parts.push({ text: text.slice(0, MAX_TEXT_CHARS) });
        } else if (file?.data && file?.mimeType) {
          if (!ALLOWED_FILE_TYPES.has(file.mimeType)) {
            return json({ error: `Unsupported file type: ${file.mimeType}` }, 415);
          }
          if (file.data.length > MAX_FILE_BASE64_CHARS) {
            return json({ error: "File is too large (max ~3 MB)." }, 413);
          }
          parts.push({ inlineData: { data: file.data, mimeType: file.mimeType } });
        } else {
          return json({ error: "Provide resume text or a file." }, 400);
        }
        return json({ result: await generate(parts) });
      }

      case "suggestRoles": {
        const roles = await generate([{ text: rolesPrompt(body.input?.resume ?? {}) }]);
        const list = Array.isArray(roles) ? roles.filter(r => typeof r === "string").slice(0, 10) : [];
        return json({ result: list });
      }

      case "extractSkills": {
        const jobs = (body.input?.jobs ?? []).slice(0, MAX_JOBS_PER_BATCH);
        const limit = Math.min(Math.max(Number(body.input?.limit) || 10, 1), 20);
        if (!jobs.length) return json({ result: [] });
        const raw = await generate([{ text: skillsPrompt(jobs, limit) }]);
        const lists = Array.isArray(raw) ? raw : [];
        const result = jobs.map((_, i) =>
          Array.isArray(lists[i]) ? (lists[i] as unknown[]).filter(s => typeof s === "string") : [],
        );
        return json({ result });
      }

      default:
        return json({ error: "Unknown task" }, 400);
    }
  } catch (error) {
    const message = (error as Error)?.message || "Gemini request failed";
    console.error("[api/gemini]", message);
    const status = /429|RESOURCE_EXHAUSTED/i.test(message) ? 429 : 502;
    return json({ error: status === 429 ? "AI quota reached, try again shortly." : "AI request failed." }, status);
  }
}
