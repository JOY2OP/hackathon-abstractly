type LogDetails = Record<string, unknown>;

function prefix(step: string) {
  return `[Abstractly] ${new Date().toISOString()} ${step}`;
}

export function logStep(step: string, details: LogDetails = {}) {
  console.info(prefix(step), details);
}

export function logFailure(step: string, error: unknown, details: LogDetails = {}) {
  console.error(prefix(step), {
    ...details,
    message: error instanceof Error ? error.message : "Unknown error",
  });
}
