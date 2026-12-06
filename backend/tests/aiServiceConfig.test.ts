import { afterEach, describe, expect, it } from "vitest";
import { envConfig } from "../src/config/envConfig";

// The waiting chain for "Structure with AI": AI service model deadline (8 s) < backend wait
// (default 12 s, at most 18 s) < browser timeout (20 s).
const saved = process.env.AI_SERVICE_TIMEOUT_MS;
afterEach(() => {
  if (saved === undefined) delete process.env.AI_SERVICE_TIMEOUT_MS;
  else process.env.AI_SERVICE_TIMEOUT_MS = saved;
});

describe("AI_SERVICE_TIMEOUT_MS", () => {
  it.each([
    [undefined, 12_000],
    ["", 12_000],
    ["abc", 12_000],
    ["500", 12_000],
    ["1000", 1_000],
    ["15000", 15_000],
    ["60000", 18_000],
  ])("%s -> %i ms", (value, expected) => {
    if (value === undefined) delete process.env.AI_SERVICE_TIMEOUT_MS;
    else process.env.AI_SERVICE_TIMEOUT_MS = value;
    expect(envConfig.aiService.timeoutMs).toBe(expected);
  });
});
