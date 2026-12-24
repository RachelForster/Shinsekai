import { describe, expect, it, beforeEach } from "vitest";

import { getInitialSettingsPath, markOnboardingSeen } from "../../../features/onboarding/onboardingState";

describe("onboarding startup routing", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("keeps routing to onboarding until onboarding is completed or skipped", () => {
    expect(getInitialSettingsPath()).toBe("/settings/onboarding");
    expect(localStorage.getItem("shinsekai-onboarding-seen")).toBeNull();
    expect(localStorage.getItem("shinsekai-first-install-baseline-pending")).toBe("true");
    expect(getInitialSettingsPath()).toBe("/settings/onboarding");

    markOnboardingSeen();
    expect(localStorage.getItem("shinsekai-onboarding-seen")).toBe("true");
    expect(getInitialSettingsPath()).toBe("/settings/templates");
  });
});
