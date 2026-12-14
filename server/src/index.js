import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { router } from "./routes.js";
import { startLateFeeCron } from "./lateFeeEngine.js";

const app = express();
app.use(helmet());
app.use(cors({ origin: process.env.CLIENT_URL || "http://localhost:5173", credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.use("/api", router);
app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

app.use((error, _req, res, _next) => {
  const status = error.status || 500;
  res.status(status).json({ error: status === 500 ? "Internal server error" : error.message });
});

if (process.env.NODE_ENV !== "test") {
  startLateFeeCron();
}

const port = Number(process.env.PORT || 5000);
if (process.env.NODE_ENV !== "test") {
  app.listen(port, () => console.log(`Rentify API listening on http://localhost:${port}`));
}

export default app;
