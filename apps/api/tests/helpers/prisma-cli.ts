import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/**
 * Resolves the Prisma CLI JavaScript entrypoint independent of npm/pnpm/yarn hoisting
 * so tests can execute `process.execPath` directly without relying on `.bin/prisma.cmd`.
 */
export function resolvePrismaCliEntrypoint(): string {
  return require.resolve("prisma");
}
