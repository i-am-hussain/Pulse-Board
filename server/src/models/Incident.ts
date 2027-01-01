import mongoose, { Schema, type Model, type Types } from "mongoose";
import {
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  type IncidentSeverity,
  type IncidentStatus,
} from "../../../shared/index.ts";

export interface IncidentDoc {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  title: string;
  summary: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  isPublic: boolean;
  serviceIds: Types.ObjectId[];
  createdBy: Types.ObjectId;
  resolvedAt: Date | null;
  lastUpdateAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const incidentSchema = new Schema<IncidentDoc>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
    },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    summary: { type: String, required: true, trim: true, maxlength: 2000 },
    severity: { type: String, enum: INCIDENT_SEVERITIES, required: true },
    status: { type: String, enum: INCIDENT_STATUSES, default: "investigating" },
    isPublic: { type: Boolean, default: true },
    serviceIds: [{ type: Schema.Types.ObjectId, ref: "Service" }],
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    resolvedAt: { type: Date, default: null },
    lastUpdateAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true, collection: "incidents" },
);

incidentSchema.index({ workspaceId: 1, status: 1, createdAt: -1 });
incidentSchema.index({ workspaceId: 1, severity: 1, createdAt: -1 });
incidentSchema.index({ workspaceId: 1, isPublic: 1, createdAt: -1 });
incidentSchema.index({ workspaceId: 1, serviceIds: 1, createdAt: -1 });
incidentSchema.index({ workspaceId: 1, createdAt: -1 });

export const Incident: Model<IncidentDoc> =
  (mongoose.models.Incident as Model<IncidentDoc>) ||
  mongoose.model<IncidentDoc>("Incident", incidentSchema);
