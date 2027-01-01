import mongoose, { Schema, type Model, type Types } from "mongoose";
import {
  INCIDENT_STATUSES,
  UPDATE_VISIBILITIES,
  type IncidentStatus,
  type UpdateVisibility,
} from "../../../shared/index.ts";

export interface IncidentUpdateDoc {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  incidentId: Types.ObjectId;
  authorId: Types.ObjectId;
  message: string;
  visibility: UpdateVisibility;
  statusChange?: { from: IncidentStatus; to: IncidentStatus } | null;
  createdAt: Date;
}

const updateSchema = new Schema<IncidentUpdateDoc>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
    },
    incidentId: {
      type: Schema.Types.ObjectId,
      ref: "Incident",
      required: true,
    },
    authorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    message: { type: String, required: true, trim: true, maxlength: 2000 },
    visibility: { type: String, enum: UPDATE_VISIBILITIES, default: "public" },
    statusChange: {
      type: new Schema(
        {
          from: { type: String, enum: INCIDENT_STATUSES, required: true },
          to: { type: String, enum: INCIDENT_STATUSES, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: "incident_updates",
  },
);

updateSchema.index({ incidentId: 1, createdAt: 1 });
updateSchema.index({ incidentId: 1, visibility: 1, createdAt: 1 });
updateSchema.index({ workspaceId: 1, createdAt: -1 });

export const IncidentUpdate: Model<IncidentUpdateDoc> =
  (mongoose.models.IncidentUpdate as Model<IncidentUpdateDoc>) ||
  mongoose.model<IncidentUpdateDoc>("IncidentUpdate", updateSchema);
