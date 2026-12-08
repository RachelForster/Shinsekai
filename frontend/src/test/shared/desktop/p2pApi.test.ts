import { describe, expect, it } from "vitest";

import { parseP2pCommandError } from "../../../shared/desktop/p2pApi";
import { PlatformRequestError } from "../../../shared/platform/errors";

describe("parseP2pCommandError", () => {
  it("extracts bracketed error codes from Error instances before generic object serialization", () => {
    const parsed = parseP2pCommandError(new Error("[PAIR_CODE_EXPIRED] Pairing QR expired"));
    expect(parsed).toEqual({
      errorCode: "PAIR_CODE_EXPIRED",
      message: "Pairing QR expired",
    });
  });

  it("preserves errorCode and errorParams on PlatformRequestError instances", () => {
    const err = new PlatformRequestError("Remote desktop required", 403, "remote_desktop_only", {
      host: "desktop",
    });
    expect(parseP2pCommandError(err)).toEqual({
      errorCode: "remote_desktop_only",
      errorParams: { host: "desktop" },
      message: "Remote desktop required",
    });
  });

  it("extracts lowercase and punctuated codes from raw strings", () => {
    expect(parseP2pCommandError("[PEER_OFFLINE] Host unreachable")).toEqual({
      errorCode: "PEER_OFFLINE",
      message: "Host unreachable",
    });
    expect(parseP2pCommandError("[remote_desktop_only] Host only")).toEqual({
      errorCode: "remote_desktop_only",
      message: "Host only",
    });
  });

  it("extracts code and message from structured error objects", () => {
    expect(parseP2pCommandError({ errorCode: "PAIR_CODE_INVALID", message: "Bad code" })).toEqual({
      errorCode: "PAIR_CODE_INVALID",
      message: "Bad code",
    });
    expect(parseP2pCommandError({ message: "[RELAY_UNREACHABLE] Timeout" })).toEqual({
      errorCode: "RELAY_UNREACHABLE",
      message: "Timeout",
    });
  });

  it("falls back cleanly for primitive or unknown error values", () => {
    expect(parseP2pCommandError(null)).toEqual({ message: "Unknown P2P error" });
    expect(parseP2pCommandError(500)).toEqual({ message: "500" });
  });
});
