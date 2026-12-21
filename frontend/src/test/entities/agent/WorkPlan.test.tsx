import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { AgentPlanStep } from "../../../entities/agent/events";
import { WorkPlan } from "../../../entities/agent/ui/WorkPlan";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import type { AgentTaskStatus } from "../../../shared/platform/agentTypes";

const plan: AgentPlanStep[] = [
  { title: "看日志", status: "completed" },
  { title: "改配置", status: "in_progress" },
  { title: "写结论", status: "pending" },
];

function renderPlan(steps: AgentPlanStep[], status: AgentTaskStatus) {
  return render(
    <I18nProvider language="zh_CN">
      <WorkPlan plan={steps} status={status} />
    </I18nProvider>,
  );
}

/** Each step as a screen reader gets it: its status, its title, and whether it is the current one. */
function readSteps() {
  return within(screen.getByRole("list", { name: "步骤清单" }))
    .getAllByRole("listitem")
    .map((step) => [
      within(step).getByRole("img").getAttribute("aria-label"),
      step.textContent,
      step.getAttribute("aria-current"),
    ]);
}

describe("assistant step list", () => {
  it("lists the steps in order and names the status of each", () => {
    renderPlan(plan, "running");
    expect(readSteps()).toEqual([
      ["已完成", "看日志", null],
      ["进行中", "改配置", "step"],
      ["未开始", "写结论", null],
    ]);
  });

  it.each<[AgentTaskStatus, string]>([
    ["succeeded", "已完成"],
    ["failed", "没做完"],
    ["cancelled", "没做完"],
    ["interrupted", "没做完"],
  ])("shows no step as running once the task is %s", (status, label) => {
    renderPlan(plan, status);
    expect(readSteps()).toEqual([
      ["已完成", "看日志", null],
      [label, "改配置", null],
      ["未开始", "写结论", null],
    ]);
  });

  it("shows nothing before the assistant wrote a list", () => {
    expect(renderPlan([], "running").container).toBeEmptyDOMElement();
  });
});
