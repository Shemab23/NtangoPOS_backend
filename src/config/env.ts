import "dotenv/config";
import { z } from "zod";

const optionalPostgresUrl = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === "" ? undefined : value,
  z.url("Must be a valid Postgres connection URL").optional(),
);

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "production", "test"])
      .default("development"),

    PORT: z.coerce.number().int().positive().max(65535).default(4000),

    CORS_ORIGINS: z
      .string()
      .default("http://localhost:3000")
      .transform((value) =>
        value
          .split(",")
          .map((origin) => origin.trim())
          .filter(Boolean),
      ),

    DATABASE_URL: optionalPostgresUrl,
    DIRECT_DATABASE_URL: optionalPostgresUrl,

    AUTH_SECRET: z
      .string()
      .min(32, "AUTH_SECRET must be at least 32 characters")
      .default("dev-only-insecure-auth-secret-change-in-prod-32chars"),
  })
  .refine(
    (data) =>
      data.NODE_ENV !== "production" ||
      data.AUTH_SECRET !==
        "dev-only-insecure-auth-secret-change-in-prod-32chars",
    {
      message: "You must set a strong AUTH_SECRET in production",
      path: ["AUTH_SECRET"],
    },
  );

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

export function getEnv(): Env {
  if (cached) return cached;

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error("Invalid environment variables:");
    console.error(z.treeifyError(parsed.error));
    process.exit(1);
  }

  cached = parsed.data;
  return cached;
}
