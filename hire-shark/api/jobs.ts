import { handleJobs } from "./_lib/jobs.js";

export async function GET(request: Request): Promise<Response> {
  return handleJobs(request, process.env);
}
