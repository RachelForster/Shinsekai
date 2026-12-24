import { isTauriDesktop } from "./desktopApi";

export interface DesktopMonitorBounds {
  height: number;
  width: number;
  x: number;
  y: number;
}

export async function getDesktopCurrentMonitorBounds(): Promise<DesktopMonitorBounds | null> {
  if (!isTauriDesktop()) {
    return null;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const bounds = await invoke<DesktopMonitorBounds | null>("desktop_window_current_monitor_bounds");
    return bounds && bounds.width > 0 && bounds.height > 0 ? bounds : null;
  } catch {
    return null;
  }
}

export async function setDesktopWindowScreenshotOverlay(active: boolean): Promise<DesktopMonitorBounds | null> {
  if (!isTauriDesktop()) {
    return null;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const bounds = await invoke<DesktopMonitorBounds | null>("desktop_window_set_screenshot_overlay", { active });
    return bounds && bounds.width > 0 && bounds.height > 0 ? bounds : null;
  } catch {
    return null;
  }
}
