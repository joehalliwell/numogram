import { describe, expect, it } from "vitest";
import { parse, tx } from "../src/core/tx";

describe("tic xenotation", () => {
  it("encodes fundamental anchors", () => {
    expect(tx(1)).toBe("");
    expect(tx(2)).toBe(":");
    expect(tx(3)).toBe("(:)");
    expect(tx(4)).toBe("::");
    expect(tx(5)).toBe("((:))");
    expect(tx(6)).toBe(":(:)");
  });

  it("round-trips integers 1..499", () => {
    for (let n = 1; n < 500; n++) {
      expect(parse(tx(n))).toBe(n);
    }
  });

  it("rejects non-positive integers", () => {
    expect(() => tx(0)).toThrow();
    expect(() => tx(-3)).toThrow();
  });
});
