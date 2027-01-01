import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface AuditEventDoc {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  actorId: Types.ObjectId | null;
  action: string;
  entityType: "workspace" | "service" | "incident" | "membership";
  entityId: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

const auditSchema = new Schema<AuditEventDoc>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
    },
    actorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    action: { type: String, required: true, maxlength: 80 },
    entityType: {
      type: String,
      enum: ["workspace", "service", "incident", "membership"],
      required: true,
    },
    entityId: { type: String, required: true },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: "audit_events",
  },
);

auditSchema.index({ workspaceId: 1, createdAt: -1 });

export const AuditEvent: Model<AuditEventDoc> =
  (mongoose.models.AuditEvent as Model<AuditEventDoc>) ||
  mongoose.model<AuditEventDoc>("AuditEvent", auditSchema);
