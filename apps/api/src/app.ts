import path from "node:path";
import express from "express";
import helmet from "helmet";
import { config } from "./config.js";
import { errorHandler, notFoundHandler } from "./middleware.js";
import { publicRouter } from "./routes/public.js";
import { authRouter } from "./routes/auth.js";
import { workspaceCollectionRouter, workspaceRouter } from "./routes/workspaces.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY); // so req.ip is the visitor, not Nginx
  app.use(helmet());
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", (_req, res) => res.json({ status: "ok" }));

  // The widget script is loaded by other websites, so it must opt out of helmet's same-origin policy for resources.
  app.get("/widget.js", (_req, res) => {
    res.set({ "Cross-Origin-Resource-Policy": "cross-origin", "Cache-Control": "public, max-age=300" });
    res.type("application/javascript").sendFile(path.resolve(import.meta.dirname, "../public/widget.js"));
  });
  app.use("/public", publicRouter);
  app.use(authRouter);
  app.use(workspaceCollectionRouter);
  app.use("/workspaces/:workspaceId", workspaceRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
