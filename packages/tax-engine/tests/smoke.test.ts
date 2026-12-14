import { describe, expect, it } from "vitest";
import { TAX_ENGINE_VERSION } from "../src/index";

describe("tax-engine smoke", () => {
  it("exports TAX_ENGINE_VERSION", () => {
    expect(TAX_ENGINE_VERSION).toBe("0.0.0");
  });
});
