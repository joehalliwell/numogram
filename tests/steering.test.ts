import { describe, expect, it } from "vitest";
import { Itinerary, Steering, pickWindow } from "../src/core/itinerary";
import { SEG_BEATS } from "../src/config";

const win = pickWindow(0);
const inside = win.from + 1;
const before = win.from - 0.5;
const diving = win.until + 0.25;

describe("steering: the user's pick always takes precedence", () => {
  it("a pick inside the window lands at once", () => {
    const it0 = new Itinerary();
    const st = new Steering();
    st.request(3);
    expect(st.apply(it0, 0, 0, inside)).toBe(3);
    expect(it0.to(0)).toBe(3);
  });

  it("a pick before the window opens waits for it, then lands", () => {
    const it0 = new Itinerary();
    const lore = it0.to(0);
    const st = new Steering();
    st.request(lore === 4 ? 6 : 4);
    expect(st.apply(it0, 0, 0, before)).toBeNull();
    expect(it0.to(0)).toBe(lore);
    expect(st.apply(it0, 0, 0, inside)).toBe(lore === 4 ? 6 : 4);
    expect(it0.to(0)).toBe(lore === 4 ? 6 : 4);
  });

  it("a pick during the dive steers the next world", () => {
    const it0 = new Itinerary();
    const st = new Steering();
    st.request(2);
    expect(st.apply(it0, 0, 0, diving)).toBeNull();
    expect(st.apply(it0, 1, 1, pickWindow(1).from - 0.1)).toBeNull();
    expect(st.apply(it0, 1, 1, pickWindow(1).from + 0.1)).toBe(2);
    expect(it0.to(1)).toBe(2);
  });

  it("the user can change their mind, queued or already applied", () => {
    const it0 = new Itinerary();
    const st = new Steering();
    st.request(2);
    st.request(8); // changed before it landed
    expect(st.apply(it0, 0, 0, inside)).toBe(8);
    st.request(5); // changed after it landed
    expect(st.apply(it0, 0, 0, inside + 1)).toBe(5);
    expect(it0.to(0)).toBe(5);
    expect(st.apply(it0, 0, 0, inside + 2)).toBeNull(); // nothing left to apply
  });

  it("any zone, from any world: no confinement overrides the user", () => {
    for (let from = 0; from < 10; from++) {
      for (let zone = 0; zone < 10; zone++) {
        const it0 = new Itinerary();
        it0.pick(0, from, inside);
        const st = new Steering();
        st.request(zone);
        expect(st.apply(it0, 1, 1, pickWindow(1).from + 0.1)).toBe(zone);
        expect(it0.to(1)).toBe(zone);
      }
    }
    expect(SEG_BEATS.length).toBeGreaterThan(1);
  });
});
