import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface WorkspaceDoc {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  publicStatusEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const workspaceSchema = new Schema<WorkspaceDoc>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    publicStatusEnabled: { type: Boolean, default: true },
  },
  { timestamps: true, collection: "workspaces" },
);

export const Workspace: Model<WorkspaceDoc> =
  (mongoose.models.Workspace as Model<WorkspaceDoc>) ||
  mongoose.model<WorkspaceDoc>("Workspace", workspaceSchema);
