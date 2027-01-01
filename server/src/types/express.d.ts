import type { AuthContext, WorkspaceContext } from "../lib/session.ts";

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext | null;
      workspace?: WorkspaceContext;
    }
  }
}

export {};
