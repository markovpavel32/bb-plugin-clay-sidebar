import type { PluginSidebarThread } from "@get-bb/plugin-sdk";
import { threadAsksForInput, threadFailed } from "./child-status";
import type { ThreadLimitState } from "./contract";
import { limitDescription } from "./rate-limit-labels";

type ClayAttentionKind = "input" | "error" | "limit";

interface ClayAttentionReason {
  kind: ClayAttentionKind;
  label: string;
  detail: string | null;
}

const KIND_ORDER: Record<ClayAttentionKind, number> = {
  input: 0,
  error: 1,
  limit: 2,
};

/**
 * Why a real thread belongs in the trial's "Требуют внимания" queue.
 * Ordinary unread success and live work are deliberately not reasons.
 *
 * The SDK exposes one pending-interaction flag for both questions and
 * approvals, so we only call it an approval when the host's own label says so;
 * otherwise the honest label is "Вопрос / разрешение".
 */
export function clayAttentionReason(
  thread: PluginSidebarThread,
  limit: ThreadLimitState | null,
): ClayAttentionReason | null {
  if (thread.isArchived) return null;
  if (threadAsksForInput(thread)) {
    const hint = thread.indicatorLabel ?? "";
    const permission = /permission|approval|approve|grant|разреш/i.test(hint);
    return {
      kind: "input",
      label: permission ? "Разрешение" : "Вопрос / разрешение",
      detail: thread.indicatorLabel,
    };
  }
  if (threadFailed(thread)) {
    return {
      kind: "error",
      label: "Ошибка",
      detail: thread.queuedWork === "failed" ? "A queued message failed to send" : thread.indicatorLabel,
    };
  }
  if (limit) {
    return { kind: "limit", label: "Лимит", detail: limitDescription(limit) };
  }
  return null;
}

export function compareClayAttention(
  left: { thread: PluginSidebarThread; kind: ClayAttentionKind },
  right: { thread: PluginSidebarThread; kind: ClayAttentionKind },
): number {
  return (
    KIND_ORDER[left.kind] - KIND_ORDER[right.kind] ||
    right.thread.latestAttentionAt - left.thread.latestAttentionAt ||
    left.thread.id.localeCompare(right.thread.id)
  );
}
