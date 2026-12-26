import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";

import { useOnboardingSteps } from "../../../features/onboarding/useOnboardingSteps";
import { useIsPhoneViewport } from "../../../shared/hooks/useIsPhoneViewport";
import { stubViewport } from "../chat-workspace/viewport";

function Guide() {
  const { activeStep, isDetour, openFromSummary, show } = useOnboardingSteps(useIsPhoneViewport());
  const { search } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output aria-label="step">{`${activeStep}${isDetour ? " (detour)" : ""}`}</output>
      <output aria-label="address">{search}</output>
      {(["api", "plugins", "characters", "backgrounds", "complete"] as const).map((step) => (
        <button key={step} onClick={() => show(step)} type="button">{`show ${step}`}</button>
      ))}
      <button onClick={() => openFromSummary("characters")} type="button">
        fix characters
      </button>
      <button onClick={() => navigate(".", { state: { activeStep: "api" } })} type="button">
        connect AI
      </button>
      <button onClick={() => navigate(-1)} type="button">
        phone back
      </button>
    </>
  );
}

function open(entry: string | { pathname: string; search?: string; state?: unknown } = "/guide") {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Guide />
    </MemoryRouter>,
  );
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const step = () => screen.getByLabelText("step").textContent;
const address = () => screen.getByLabelText("address").textContent;

describe("the guide's steps", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("follow another page that asks for the same step twice", () => {
    stubViewport(false);
    open();
    press("connect AI");
    press("show characters");
    expect(step()).toBe("characters");
    press("connect AI");
    expect(step()).toBe("api");
  });

  it("go one back with the phone's own back button and with the one on the page", () => {
    stubViewport(true);
    open();
    expect(step()).toBe("api");
    press("show plugins");
    press("show characters");
    expect([step(), address()]).toEqual(["characters", "?step=3"]);
    press("phone back");
    expect(step()).toBe("plugins");
    press("show api");
    expect([step(), address()]).toEqual(["api", ""]);
  });

  it("go back even when the step was opened from its address", () => {
    stubViewport(true);
    open("/guide?step=3");
    press("show plugins");
    press("show api");
    expect([step(), address()]).toEqual(["api", "?step=1"]);
  });

  it("return to the list after fixing one thing from it", () => {
    stubViewport(true);
    open("/guide?step=5");
    press("fix characters");
    expect(step()).toBe("characters (detour)");
    press("show backgrounds");
    expect(step()).toBe("complete");
  });

  it("open the step another page asks for", () => {
    stubViewport(true);
    open({ pathname: "/guide", state: { activeStep: "plugins" } });
    expect(step()).toBe("plugins");
  });

  it("stay out of the address on a wide screen", () => {
    stubViewport(false);
    open();
    press("show characters");
    expect([step(), address()]).toEqual(["characters", ""]);
    press("fix characters");
    expect(step()).toBe("characters");
  });

  it("stay the same when the phone is turned", () => {
    const viewport = stubViewport(true);
    open();
    press("show plugins");
    viewport.turnTo("wide");
    expect(step()).toBe("plugins");
    press("show backgrounds");
    viewport.turnTo("phone");
    expect(step()).toBe("backgrounds");
  });

  it("ignore a step that does not exist", () => {
    stubViewport(true);
    open("/guide?step=9");
    expect(step()).toBe("api");
  });
});
