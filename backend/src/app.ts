import cors from "cors";
import cookieParser from "cookie-parser";
import express from "express";
import helmet from "helmet";
import { envConfig } from "./config/envConfig";
import { errorHandler, notFoundHandler } from "./middlewares/errorMiddleware";
import { requireProxySecret } from "./middlewares/proxySecretMiddleware";
import { healthRoutes } from "./routes/healthRoutes";
import { accessRoutes } from "./routes/accessRoutes";
import { aiRoutes } from "./routes/aiRoutes";
import { authRoutes } from "./routes/authRoutes";
import { auditRoutes } from "./routes/auditRoutes";
import { invitationRoutes, workspaceInvitationRoutes } from "./routes/invitationRoutes";
import { memberRoutes } from "./routes/memberRoutes";
import { myDayRoutes } from "./routes/myDayRoutes";
import { notificationRoutes } from "./routes/notificationRoutes";
import { noteRoutes } from "./routes/noteRoutes";
import { tagRoutes } from "./routes/tagRoutes";
import { taskRoutes } from "./routes/taskRoutes";
import { commentRoutes } from "./routes/commentRoutes";
import { calendarRoutes } from "./routes/calendarRoutes";
import { dashboardRoutes } from "./routes/dashboardRoutes";
import { teamRoutes } from "./routes/teamRoutes";
import { userRoutes } from "./routes/userRoutes";
import { workspaceRoutes } from "./routes/workspaceRoutes";

export const app = express();

// Proxies in front of the API (TRUST_PROXY, backend/.env.example), so req.ip is the real client.
app.set("trust proxy", envConfig.trustProxy);

app.use(helmet());
app.use(cors({ origin: envConfig.frontendUrl, credentials: true }));

// Open to everyone: Render's health check and uptime monitors call it directly.
app.use("/api/health", healthRoutes);

// Everything else only through the website, when PROXY_SECRET is set.
app.use(requireProxySecret);
app.use(express.json());
app.use(cookieParser());

app.use("/api/auth", authRoutes);
app.use("/api/workspaces", workspaceRoutes, accessRoutes);
app.use("/api/workspaces/:workspaceId", memberRoutes, teamRoutes, workspaceInvitationRoutes, auditRoutes, tagRoutes, noteRoutes, taskRoutes, commentRoutes, calendarRoutes, dashboardRoutes);
app.use("/api/invitations", invitationRoutes);
app.use("/api/users", userRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/my-day", myDayRoutes);
app.use("/api/ai", aiRoutes);

app.use(notFoundHandler);
app.use(errorHandler);
