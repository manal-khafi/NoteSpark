import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import request from "supertest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { createSessionToken } from "../src/services/authService";

// Test users and workspaces for the member and team tests. Every user gets a unique email and
// a Personal workspace (as registration creates it); cleanup() deletes only the workspaces these
// users belong to (all created by the tests) and then the users.
export const PASSWORD = "Bright1dea";

export function createFixtures(prefix: string) {
  const userIds: number[] = [];
  const tag = randomUUID().slice(0, 8);

  async function makeUser(
    label: string,
    options: { password?: boolean; firstName?: string; verified?: boolean; language?: "en" | "fr" | "ar" } = {},
  ) {
    const passwordHash = options.password === false ? null : await bcrypt.hash(PASSWORD, 4);
    const user = await prisma.user.create({
      data: {
        firstName: options.firstName ?? label,
        lastName: "Tester",
        email: `${prefix}-${label}-${randomUUID()}@notespark.test`,
        passwordHash,
        emailVerifiedAt: options.verified === false ? null : new Date(),
        ...(options.language ? { preferredLanguage: options.language } : {}),
        memberships: {
          create: { role: "admin", isOwner: true, workspace: { create: { name: "Personal", type: "personal" } } },
        },
      },
      select: { id: true, email: true, passwordHash: true, memberships: { select: { workspaceId: true } } },
    });
    userIds.push(user.id);
    return {
      id: user.id,
      email: user.email,
      personalId: user.memberships[0].workspaceId,
      cookie: `notespark_session=${createSessionToken(user.id, user.passwordHash)}`,
    };
  }

  async function makeWorkspace(ownerId: number, name = `WS ${tag} ${randomUUID().slice(0, 6)}`) {
    const workspace = await prisma.workspace.create({
      data: { name, type: "team", members: { create: { userId: ownerId, role: "admin", isOwner: true } } },
      select: { id: true, name: true },
    });
    return workspace;
  }

  async function addMember(workspaceId: number, userId: number, role: "admin" | "member" = "member") {
    await prisma.workspaceMember.create({ data: { workspaceId, userId, role } });
  }

  async function cleanup() {
    await prisma.workspace.deleteMany({ where: { members: { some: { userId: { in: userIds } } } } });
    // Audit entries keep their actor (RESTRICT): only these users' entries go first.
    await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }

  // A unique address with no account.
  const newEmail = (label: string) => `${prefix}-${label}-${randomUUID()}@notespark.test`;

  return { tag, makeUser, makeWorkspace, addMember, cleanup, newEmail };
}

export type TestUser = { id: number; email: string; personalId: number; cookie: string };

export function call(user: TestUser) {
  return {
    get: (path: string) => request(app).get(path).set("Cookie", user.cookie),
    post: (path: string, body: object = {}) => request(app).post(path).set("Cookie", user.cookie).send(body),
    patch: (path: string, body: object = {}) => request(app).patch(path).set("Cookie", user.cookie).send(body),
    delete: (path: string) => request(app).delete(path).set("Cookie", user.cookie),
  };
}
