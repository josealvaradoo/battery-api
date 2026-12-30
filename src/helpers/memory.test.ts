import { describe, test, expect } from "bun:test";
import Memory from "./memory";

describe("Memory", () => {
  test("returns stored value before expiry", () => {
    const memory = Memory.getInstance();
    memory.set("avg-test", 42, 60);
    expect(memory.get("avg-test")).toBe(42);
    memory.delete("avg-test");
  });

  test("returns null for an expired entry (does not serve stale value)", () => {
    const memory = Memory.getInstance();
    memory.set("avg-test", 42, -1);
    expect(memory.get("avg-test")).toBeNull();
    expect(memory.get("avg-test")).toBeNull();
  });

  test("returns null for a missing key", () => {
    expect(Memory.getInstance().get("avg-test-missing")).toBeNull();
  });
});
