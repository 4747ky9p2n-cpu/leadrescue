import type { OrgMode, Role } from "@prisma/client";

declare global {
  namespace Express {
    interface AuthUser {
      id: string;
      organizationId: string;
      role: Role;
      orgMode: OrgMode;
      name: string;
      email: string;
      sessionId: string;
    }
    interface Request {
      user?: AuthUser;
    }
  }
}

export {};
