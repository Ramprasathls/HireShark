import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import type { IncomingMessage, ServerResponse } from "http";
import { viteStaticCopy } from "vite-plugin-static-copy";

/**
 * Serves /api/gemini and /api/jobs during `npm run dev` using the same
 * handlers Vercel runs in production, so local testing needs no Vercel CLI.
 */
function localApi(env: Record<string, string>): Plugin {
  const routes: Record<string, { file: string; handler: string }> = {
    "/api/gemini": { file: "/api/_lib/gemini.ts", handler: "handleGemini" },
    "/api/jobs": { file: "/api/_lib/jobs.ts", handler: "handleJobs" },
  };

  async function toRequest(req: IncomingMessage): Promise<Request> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === "string") headers.set(k, v);
    }
    return new Request(`http://localhost${req.url}`, {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
    });
  }

  return {
    name: "hireshark-local-api",
    configureServer(server: ViteDevServer) {
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const pathname = (req.url || "").split("?")[0];
        const route = routes[pathname];
        if (!route) return next();
        try {
          const mod = await server.ssrLoadModule(route.file);
          const response: Response = await mod[route.handler](await toRequest(req), { ...process.env, ...env });
          res.statusCode = response.status;
          response.headers.forEach((value, key) => res.setHeader(key, value));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (error) {
          console.error("[local api]", error);
          res.statusCode = 500;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ error: "Local API error" }));
        }
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // Load all env vars (not just VITE_*) for the local API only; never exposed to the client bundle.
  const env = loadEnv(mode, process.cwd(), "");
  return {
    base: "/",
    server: {
      host: "::",
      port: 8080,
    },
    plugins: [
      react(),
      localApi(env),
      viteStaticCopy({
        targets: [
          {
            src: "./node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
            dest: "",
          },
        ],
      }),
    ],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    build: {
      chunkSizeWarningLimit: 2500,
    },
  };
});
