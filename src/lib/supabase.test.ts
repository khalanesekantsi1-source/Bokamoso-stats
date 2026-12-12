import { describe, expect, it } from "vitest";
import { getErrorMessage } from "./supabase";

describe("getErrorMessage", () => {
  it("uses messages from plain API error objects", () => {
    expect(getErrorMessage({ message: "The is_forfeit column is missing." }))
      .toBe("The is_forfeit column is missing.");
  });

  it("uses standard Error and Zod messages", () => {
    expect(getErrorMessage(new Error("Request failed."))).toBe("Request failed.");
  });

  it("falls back when an error has no usable message", () => {
    expect(getErrorMessage({ code: "UNKNOWN" })).toBe("Something went wrong. Please try again.");
  });
});
