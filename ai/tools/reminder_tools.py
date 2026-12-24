"""Character-accessible scheduling, independent of chat window timers."""

from sdk.host.llm_runtime import get_llm_host_runtime
from sdk.tool_effects import OperationEffects, ToolEffects
from sdk.tool_registry import tool

_REMINDERS = "companion.reminders"
# Every action only touches the companion's reminders.
_REMINDER_EFFECTS = OperationEffects(
    "action",
    {"list": ToolEffects.of("read", subject=_REMINDERS)},
    otherwise=ToolEffects.of("state", subject=_REMINDERS),
)


@tool(group="default", description=(
    "管理角色日程提醒。action=list/create/update/cancel/delete。用户要求提醒时必须调用此工具，"
    "只有返回 ok=true 才能说已设置。create 需要 character_name(现有角色全名，或 * 表示每次到期随机一个已有角色)、title、message(提醒内容)，"
    "随机角色日程请用中性内容描述要提醒的事；到期会根据选中角色的性格生成台词及已配置的语音。"
    "以及 remind_at(未来 ISO 本地日期时间，如 2026-09-13T23:00:00) 或 delay_minutes(相对分钟数)，二选一。"
    "recurrence=once/daily/weekly，默认 once；每日/每周以首次时间按电脑本地时间重复。"
    "list 返回当前本地时间和日程；不确定今天日期时先 list。update/cancel 必须用 list 返回的 id 填 reminder_id；"
    "update 只填写要修改的字段。提醒需要 Shinsekai 桌面程序保持运行（可以收起到托盘），不是系统关机闹钟。"
), effects=_REMINDER_EFFECTS)
def manage_reminders(action: str, reminder_id: str = "", character_name: str = "", title: str = "",
                     message: str = "", remind_at: str = "", delay_minutes: str = "", recurrence: str = ""):
    return get_llm_host_runtime().manage_reminders({
        "action": action, "reminder_id": reminder_id, "character_name": character_name,
        "title": title, "message": message, "remind_at": remind_at,
        "delay_minutes": delay_minutes, "recurrence": recurrence,
    })
