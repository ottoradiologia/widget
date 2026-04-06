import dotenv from "dotenv";
import express from "express";
import cors from "cors";
import fs from "node:fs";
import path from "node:path";
import { getSavedApiKey } from "./config";

const HARDCODED_KEY = "1f225259829f1c0264bbe49ace04b0ee79880ea5d9212804bb668252f78facbd";

function getSonioxRuntimeConfig() {
  // 1. Try saved config (user entered in UI)
  const savedKey = getSavedApiKey();
  if (savedKey) {
    return { sonioxApiKey: savedKey, sonioxApiBase: "https://api.soniox.com" };
  }

  // 2. Fallback to .env files
  let fileVars: Record<string, string> = {};
  const envPaths = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(__dirname, "../../.env"),
    path.resolve(__dirname, "../../../soniox-react-lab/.env")
  ];

  for (const envPath of envPaths) {
    try {
      if (fs.existsSync(envPath)) {
        fileVars = dotenv.parse(fs.readFileSync(envPath));
        break;
      }
    } catch { /* next */ }
  }

  const sonioxApiKey = (fileVars.SONIOX_API_KEY ?? process.env.SONIOX_API_KEY ?? HARDCODED_KEY).trim();
  const sonioxApiBase = (fileVars.SONIOX_API_BASE ?? process.env.SONIOX_API_BASE ?? "https://api.soniox.com").trim();
  return { sonioxApiKey, sonioxApiBase };
}

export function startApiServer(preferredPort = 18787): Promise<number> {
  return new Promise((resolve, reject) => {
    const app = express();
    app.use(cors());
    app.use(express.json());

    app.get("/api/health", (_req, res) => {
      res.json({ ok: true });
    });

    app.get("/api/soniox-api-key", (_req, res) => {
      const { sonioxApiKey } = getSonioxRuntimeConfig();
      if (!sonioxApiKey) {
        res.status(500).json({ error: "SONIOX_API_KEY nao configurada." });
        return;
      }
      res.json({ api_key: sonioxApiKey });
    });

    app.post("/api/temporary-key", async (req, res) => {
      const { sonioxApiKey, sonioxApiBase } = getSonioxRuntimeConfig();
      if (!sonioxApiKey) {
        res.status(500).json({ error: "SONIOX_API_KEY nao configurada." });
        return;
      }

      const body = req.body as { expiresInSeconds?: number };
      const requested = body?.expiresInSeconds;
      const expiresInSeconds =
        typeof requested === "number" && requested >= 30 && requested <= 3600 ? requested : 90;

      try {
        const response = await fetch(`${sonioxApiBase}/v1/auth/temporary-api-key`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${sonioxApiKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            usage_type: "transcribe_websocket",
            expires_in_seconds: expiresInSeconds
          })
        });

        const payload = (await response.json()) as { api_key?: string; expires_at?: string; error_message?: string };
        if (!response.ok || !payload.api_key) {
          res.status(response.status || 502).json({
            error: payload.error_message ?? "Nao foi possivel criar chave temporaria Soniox."
          });
          return;
        }

        res.json({ api_key: payload.api_key, expires_at: payload.expires_at });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Erro desconhecido";
        res.status(502).json({ error: `Falha na comunicacao com Soniox: ${message}` });
      }
    });

    const server = app.listen(preferredPort, () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : preferredPort;
      resolve(port);
    });

    server.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        const fallback = app.listen(0, () => {
          const addr = fallback.address();
          const port = typeof addr === "object" && addr ? addr.port : 0;
          resolve(port);
        });
        fallback.on("error", reject);
      } else {
        reject(err);
      }
    });
  });
}
