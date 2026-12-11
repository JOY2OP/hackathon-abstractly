import { z } from "zod";

const serverEnvSchema = z.object({
  OPENAI_API_KEY: z.string().min(1),
  OPENAI_MODEL: z.string().min(1).default("gpt-6.2-sol"),
  STRIPE_SECRET_KEY: z.string().min(1),
  STRIPE_WEBHOOK_SECRET: z.string().min(1),
  APP_SESSION_SECRET: z.string().min(32),
  APP_URL: z.url().default("http://localhost:3000"),
});

let cached: z.infer<typeof serverEnvSchema> | undefined;

export function getServerEnv() {
  if (!cached) {
    cached = serverEnvSchema.parse(process.env);
  }
  return cached;
}

export function getAppUrl() {
  return process.env.APP_URL ?? "http://localhost:3000";
}

