import type { NextFunction, Request, Response } from "express";
import type { ZodTypeAny, z } from "zod";
import { AppError } from "./errors.ts";

type Source = "body" | "query" | "params";

/**
 * Validate a request part against a Zod schema and replace it with the parsed value.
 * Throws a 400 AppError with field-level details on failure.
 */
export function validate<S extends ZodTypeAny>(source: Source, schema: S) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req[source] ?? {});
    if (!result.success) {
      next(
        new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid request",
          result.error.issues.map((i) => ({
            path: [source, ...i.path].join("."),
            message: i.message,
          })),
        ),
      );
      return;
    }
    if (source === "body") req.body = result.data;
    else if (source === "query")
      (req as unknown as { query: unknown }).query = result.data;
    else req.params = result.data;
    next();
  };
}

export function validated<T extends ZodTypeAny>(
  schema: T,
  value: unknown,
): z.infer<T> {
  return schema.parse(value);
}
