import { useEffect, useState } from "react";

import { p2pConnectionManager, type P2pConnectionState } from "../../shared/platform/p2pConnectionManager";
import {
  getRemoteBridgeConfig,
  isRemotePcActive,
  RUNTIME_MODE_CHANGE_EVENT,
} from "../../shared/platform/runtimeTarget";

export type RemotePcStatus = "connected" | "connecting" | "offline" | "unpaired";

/** How the last request to the computer went; a local-network connection has no other sign of life. */
interface LastRequest {
  isError: boolean;
  isSuccess: boolean;
}

function p2pStatus(state: P2pConnectionState): RemotePcStatus {
  switch (state) {
    case "connected":
      return "connected";
    case "authenticating":
    case "connecting":
    case "discovering":
    case "reconnecting":
      return "connecting";
    default:
      return "offline";
  }
}

/** Re-renders whenever the app switches between running alone and running against a PC. */
function useRuntimeModeRevision() {
  const [, setRevision] = useState(0);
  useEffect(() => {
    const bump = () => setRevision((value) => value + 1);
    window.addEventListener(RUNTIME_MODE_CHANGE_EVENT, bump);
    window.addEventListener("storage", bump);
    return () => {
      window.removeEventListener(RUNTIME_MODE_CHANGE_EVENT, bump);
      window.removeEventListener("storage", bump);
    };
  }, []);
}

/** Whether the phone is linked to a computer right now, and not only set up to be. */
export function useRemotePcStatus(lastRequest: LastRequest): RemotePcStatus {
  useRuntimeModeRevision();
  const [p2pState, setP2pState] = useState(() => p2pConnectionManager.getSnapshot().state);
  useEffect(() => {
    setP2pState(p2pConnectionManager.getSnapshot().state);
    return p2pConnectionManager.subscribe((snapshot) => setP2pState(snapshot.state));
  }, []);

  if (!isRemotePcActive()) {
    return "unpaired";
  }
  if (getRemoteBridgeConfig().transportType === "iroh") {
    return p2pStatus(p2pState);
  }
  if (lastRequest.isError) {
    return "offline";
  }
  return lastRequest.isSuccess ? "connected" : "connecting";
}
