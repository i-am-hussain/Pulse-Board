import type { Types } from "mongoose";
import { AuditEvent } from "../models/index.ts";
import { logger } from "../lib/logger.ts";

interface AuditInput {
  workspaceId: Types.ObjectId | string;
  actorId: Types.ObjectId | string | null;
  action: string;
  entityType: "workspace" | "service" | "incident" | "membership";
  entityId: string;
  metadata?: Record<string, unknown>;
}

/** Record an audit event. Never pass secrets (passwords, tokens, cookies) as metadata. */
export async function recordAudit(input: AuditInput): Promise<void> {
  try {
    await AuditEvent.create({
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      metadata: input.metadata ?? {},
    });
  } catch (err) {
    logger.error("Failed to write audit event", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
