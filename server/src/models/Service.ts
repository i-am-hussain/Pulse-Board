import mongoose, { Schema, type Model, type Types } from "mongoose";
import { SERVICE_STATUSES, type ServiceStatus } from "../../../shared/index.ts";

export interface ServiceDoc {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  name: string;
  description: string;
  displayOrder: number;
  isPublic: boolean;
  status: ServiceStatus;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const serviceSchema = new Schema<ServiceDoc>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
    },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, default: "", trim: true, maxlength: 280 },
    displayOrder: { type: Number, default: 0, min: 0 },
    isPublic: { type: Boolean, default: true },
    status: { type: String, enum: SERVICE_STATUSES, default: "operational" },
    archivedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: "services" },
);

serviceSchema.index({
  workspaceId: 1,
  archivedAt: 1,
  displayOrder: 1,
  name: 1,
});

export const Service: Model<ServiceDoc> =
  (mongoose.models.Service as Model<ServiceDoc>) ||
  mongoose.model<ServiceDoc>("Service", serviceSchema);
