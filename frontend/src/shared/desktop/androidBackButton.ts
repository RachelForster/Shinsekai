import { isAndroidNativeBridgeAvailable, setAndroidPageClosesOnBack } from "./androidNativeBridge";

type BackHandler = () => void;

interface BackListener {
  unregister(): Promise<void>;
}

/** What is open on top of the page, last opened last. */
const handlers: BackHandler[] = [];
let listening: Promise<BackListener | null> | null = null;

function handleBack() {
  const top = handlers.at(-1);
  if (top) {
    top();
  } else {
    // The press came in between closing the last layer and giving the button back.
    window.history.back();
  }
}

async function startListening(): Promise<BackListener | null> {
  try {
    const { onBackButtonPress } = await import("@tauri-apps/api/app");
    return await onBackButtonPress(handleBack);
  } catch {
    // Without the listener the button keeps doing what it did: back in the page's history.
    return null;
  }
}

/**
 * While a sheet or dialog is open, the Android back button closes it instead of leaving the screen behind it.
 * The app holds the button only while something is open. Returns the function that lets go again.
 */
export function holdAndroidBackButton(handler: BackHandler): () => void {
  if (!isAndroidNativeBridgeAvailable()) {
    return () => undefined;
  }
  const entry: BackHandler = () => handler();
  handlers.push(entry);
  if (!listening) {
    listening = startListening();
    setAndroidPageClosesOnBack(true);
  }
  return () => {
    const index = handlers.indexOf(entry);
    if (index < 0) {
      return;
    }
    handlers.splice(index, 1);
    if (handlers.length === 0) {
      const ending = listening;
      listening = null;
      setAndroidPageClosesOnBack(false);
      void ending?.then((listener) => listener?.unregister()).catch(() => undefined);
    }
  };
}
