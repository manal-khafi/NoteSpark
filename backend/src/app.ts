import cors from "cors";
import cookieParser from "cookie-parser";
import express from "express";
import helmet from "helmet";
import { envConfig } from "./config/envConfig";
import { errorHandler, notFoundHandler } from "./middlewares/errorMiddleware";
import { accessRoutes } from "./routes/accessRoutes";
import { authRoutes } from "./routes/authRoutes";
import { workspaceRoutes } from "./routes/workspaceRoutes";

export const app = express();

app.use(helmet());
app.use(cors({ origin: envConfig.frontendUrl, credentials: true }));
app.use(express.json());
app.use(cookieParser());

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.use("/api/auth", authRoutes);
app.use("/api/workspaces", workspaceRoutes, accessRoutes);

app.use(notFoundHandler);
app.use(errorHandler);
