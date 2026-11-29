import { describe, expect, it } from "vitest";
import { aq } from "../src/core/aq";

describe("AQ: Anglossic Qabbala (digits at face value, A-Z = 10-35)", () => {
  it("counts digits at face value, letters from 10, case-blind, everything else as nothing", () => {
    expect(aq("0123456789")).toBe(45);
    expect(aq("a")).toBe(10);
    expect(aq("Z")).toBe(35);
    expect(aq("ab")).toBe(aq("A B"));
    expect(aq("'tn'")).toBe(aq("tn"));
    expect(aq("")).toBe(0);
  });
});
