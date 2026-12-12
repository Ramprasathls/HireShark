import { handleGemini } from "./_lib/gemini.js";

export async function POST(request: Request): Promise<Response> {
  return handleGemini(request, process.env);
}
