import mammoth from "mammoth";
import { ResumeParsed } from "../types";

/**
 * Client for the server-side Gemini gateway (/api/gemini).
 * The Gemini API key lives only on the server; nothing sensitive ships to the browser.
 */

type GeminiTask = "parseResume" | "suggestRoles" | "extractSkills";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function callGemini<T>(task: GeminiTask, input: unknown): Promise<T> {
  const response = await fetch("/api/gemini", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ task, input }),
  });
  let payload: { result?: T; error?: string } = {};
  try {
    payload = await response.json();
  } catch {
    // non-JSON error page
  }
  if (!response.ok) {
    throw new ApiError(payload.error || `AI request failed (${response.status})`, response.status);
  }
  return payload.result as T;
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = typeof reader.result === "string" ? reader.result : "";
      resolve(value.split(",")[1] ?? "");
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function readAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

async function buildResumeInput(file: File): Promise<{ text?: string; file?: { data: string; mimeType: string } }> {
  if (file.type === DOCX_TYPE || /\.docx$/i.test(file.name)) {
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return { text: result.value };
  }
  if (file.type.startsWith("text/") || /\.(txt|md)$/i.test(file.name)) {
    return { text: await readAsText(file) };
  }
  return { file: { data: await readAsBase64(file), mimeType: file.type || "application/pdf" } };
}

export async function parseResumeWithGemini(file: File): Promise<ResumeParsed> {
  const input = await buildResumeInput(file);
  const parsed = await callGemini<Partial<ResumeParsed>>("parseResume", input);
  return {
    ...parsed,
    skills: Array.isArray(parsed?.skills) ? parsed.skills : [],
    rawText: "",
    fileName: file.name,
  } as ResumeParsed;
}

export async function suggestJobRoles(resume: unknown): Promise<string[]> {
  const roles = await callGemini<string[]>("suggestRoles", { resume });
  return Array.isArray(roles) ? roles : [];
}

export async function extractSkillsBatch(
  jobs: Array<{ title?: string; description?: string; keywords?: string[] }>,
  limit = 10,
): Promise<string[][]> {
  const result = await callGemini<string[][]>("extractSkills", { jobs, limit });
  return Array.isArray(result) ? result : [];
}
