import { QueryClient } from "@tanstack/react-query";

/**
 * The data is on this device or on a computer in the same network, so nothing waits for the internet: by default the
 * library holds every request back while the device is offline, and a delete then looks done without having happened.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      gcTime: 30 * 60_000,
      networkMode: "always",
      // Off by default in this mode; a phone that is back in the computer's network loads again.
      refetchOnReconnect: true,
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 5 * 60_000,
    },
    mutations: {
      networkMode: "always",
      retry: 0,
    },
  },
});

queryClient.setQueryDefaults(["characters"], {
  staleTime: 0,
  refetchOnWindowFocus: true,
});
