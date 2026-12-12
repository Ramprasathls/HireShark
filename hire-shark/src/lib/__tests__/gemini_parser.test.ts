import { describe, it, expect, vi, afterEach } from "vitest";
import { parseResumeWithGemini, callGemini, ApiError } from "../../lib/gemini_parser";

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(status: number, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("gemini_parser (server gateway client)", () => {
  it("sends PDFs as base64 to /api/gemini and normalizes the result", async () => {
    const fetchMock = stubFetch(200, { result: { skills: ["TS", "React"], name: "Ada" } });
    const file = new File(["dummy"], "resume.pdf", { type: "application/pdf" });

    const result = await parseResumeWithGemini(file);

    expect(fetchMock).toHaveBeenCalledWith("/api/gemini", expect.objectContaining({ method: "POST" }));
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.task).toBe("parseResume");
    expect(sent.input.file.mimeType).toBe("application/pdf");
    expect(sent.input.file.data).toBeTruthy();
    expect(result.skills).toEqual(["TS", "React"]);
    expect(result.fileName).toBe("resume.pdf");
    expect(result.rawText).toBe("");
  });

  it("sends plain text files as text and defaults missing skills to []", async () => {
    const fetchMock = stubFetch(200, { result: { name: "Ada" } });
    const file = new File(["Python, SQL"], "cv.txt", { type: "text/plain" });

    const result = await parseResumeWithGemini(file);

    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.input.text).toBe("Python, SQL");
    expect(result.skills).toEqual([]);
  });

  it("surfaces server errors as ApiError with status", async () => {
    stubFetch(429, { error: "Too many requests. Please wait a few minutes." });
    await expect(callGemini("suggestRoles", {})).rejects.toMatchObject({
      status: 429,
      message: "Too many requests. Please wait a few minutes.",
    });
    await expect(callGemini("suggestRoles", {})).rejects.toBeInstanceOf(ApiError);
  });
});
