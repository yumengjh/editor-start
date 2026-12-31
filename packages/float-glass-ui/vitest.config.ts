import { defineConfig } from "vitest/config";
import { aliases } from "./vite.config.ts";

export default defineConfig({
  resolve: { alias: aliases },
  test: { environment: "jsdom", include: ["**/*.ui-check.{ts,tsx}"] },
});
