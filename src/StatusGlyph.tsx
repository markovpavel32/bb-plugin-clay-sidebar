import type { PluginSidebarThreadIndicator } from "@get-bb/plugin-sdk";
import type { AnimationEvent } from "react";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { Icon } from "./components/Icon";
import { isKnownIndicator, threadFailed, unhandledIndicator } from "./child-status";
import { StillThreadStatusGlyph } from "./StillThreadStatusGlyph";
import { cn } from "./lib/utils";
import { limitStatus } from "./rate-limit-labels";
import {
  shortStatusLabel,
  statusToneClass,
  retryingStatus,
  threadShortStatus,
} from "./StatusSlot";
import type { ThreadStatusSnapshot } from "./StatusSlot";
import { useWorkingSinceContext } from "./useWorkingSince";
import { useInboxEnvironment } from "./InboxContext";
import type { ThreadShelf } from "./lifecycle";
import { RateLimitRecovery } from "./RateLimitRecovery";
import { relativeTimeLabel } from "./relative-time";
import "./working-pulse.css";

// The detail popover and aggregate badges retain bb's glyphs. Tree rows use ClayStateGlyph below.

/**
 * Pin a working pulse to the start of the document timeline, so every working
 * glyph, however late it mounted, is at the same point of the cycle and they
 * all change in the same frames.
 */
export function syncWorkingPulse(event: AnimationEvent<HTMLElement>) {
  if (event.animationName !== "bb-sidebar-working-pulse") return;
  for (const animation of event.currentTarget.getAnimations()) {
    if ("animationName" in animation && animation.animationName === "bb-sidebar-working-pulse") {
      animation.startTime = 0;
    }
  }
}

export function StatusGlyph({
  indicator,
  label,
  className,
}: {
  indicator: PluginSidebarThreadIndicator;
  label: string | null;
  className?: string;
}) {
  const shared = cn("size-3.5 shrink-0", className);
  const aria = label ?? undefined;

  switch (indicator) {
    case "unread-error":
      return <Icon name="CircleX" aria-label={aria} className={cn(shared, statusToneClass(indicator))} />;
    case "waiting-for-input":
      return <Icon name="CircleQuestion" aria-label={aria} className={cn(shared, statusToneClass(indicator))} />;
    case "runtime":
      return (
        <span className="bb-sidebar-working-pulse inline-flex shrink-0" onAnimationStart={syncWorkingPulse}>
          <Icon name="Working" aria-label={aria} className={cn(shared, statusToneClass(indicator))} />
        </span>
      );
    case "workflow":
      return <ActivityIcon name="Workflow" label={aria} className={cn(shared, statusToneClass(indicator))} />;
    case "background-agent":
      return <ActivityIcon name="UserRoundPlus" label={aria} className={cn(shared, statusToneClass(indicator))} />;
    case "background-command":
      return <ActivityIcon name="Terminal" label={aria} className={cn(shared, statusToneClass(indicator))} />;
    case "plan-mode":
      return <ActivityIcon name="ListTodo" label={aria} className={cn(shared, statusToneClass(indicator))} />;
    case "draft":
    case "working-draft":
      return <Icon name="Edit" aria-label={aria} className={cn(shared, statusToneClass(indicator))} />;
    case "unread-success":
      // The notification dot, in a box the size of every other glyph, the way
      // bb centers its own trailing indicators. Right-aligned on its own, a
      // 5px dot would sit ~4px off the column the icons share.
      return (
        <span aria-label={aria} className={cn("flex items-center justify-center", shared, statusToneClass(indicator))}>
          <span className="size-[5px] rounded-full bg-current" />
        </span>
      );
    case "queued-failed":
    case "queued-waiting":
      // bb's own glyphs: the sidebar has no shape of its own for a queued send.
      return <HostIndicatorGlyph indicator={indicator} label={aria} className={shared} />;
    case "none":
      return null;
    default:
      return <HostIndicatorGlyph indicator={unhandledIndicator(indicator)} label={aria} className={shared} />;
  }
}

/**
 * bb's glyph for an indicator this sidebar does not draw itself, held still
 * like every other glyph here and sized to the same box.
 */
function HostIndicatorGlyph({
  indicator,
  label,
  className,
}: {
  indicator: PluginSidebarThreadIndicator;
  label: string | undefined;
  className: string;
}) {
  return (
    <span
      aria-label={label}
      role={label ? "img" : undefined}
      className={cn("inline-flex items-center justify-center [&_svg]:size-full", className)}
    >
      <StillThreadStatusGlyph indicator={indicator} size="compact" />
    </span>
  );
}

function ActivityIcon({
  name,
  label,
  className,
}: {
  name: "Workflow" | "UserRoundPlus" | "Terminal" | "ListTodo";
  label: string | undefined;
  className: string;
}) {
  return <Icon name={name} aria-label={label} className={cn("opacity-75", className)} />;
}

export type ClayState = "running" | "idle" | "question" | "error" | "limit" | "done" | "paused" | "scheduled";

const CLAY_PATHS: Record<ClayState, string> = {
  running: "M12 3a9 9 0 1 1-8.8 7M5 6l.3-.3",
  idle: "M18 12a6 6 0 1 1-12 0 6 6 0 1 1 12 0Z",
  question: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9.4 9a2.7 2.7 0 1 1 4.1 2.4Q12 12 12 14m0 3h.1",
  error: "M12 3 22 20H2ZM12 9v5m0 3h.1",
  limit: "M5 3h14M5 21h14M7 3v4l10 10v4M17 3v4L7 17v4M8 18h8",
  done: "m5 12 5 5L20 6",
  paused: "M9 5v14M15 5v14",
  scheduled: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l4 2",
};

const CLAY_MARK: Record<ClayState, string> = {
  running: "working",
  idle: "idle",
  question: "input",
  error: "error",
  limit: "limit",
  done: "done",
  paused: "paused",
  scheduled: "scheduled",
};

/** The exact Clay status artwork, shared by tree rows, pinned rows, children and the queue. */
export function ClayStateGlyph({ state }: { state: ClayState }) {
  return (
    <svg
      aria-hidden="true"
      data-clay-mark={CLAY_MARK[state]}
      data-clay-state={state}
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={CLAY_PATHS[state]} />
    </svg>
  );
}

function clayState(
  thread: PluginSidebarThread,
  limit: ThreadStatusSnapshot["limit"],
  waiting: ReturnType<typeof retryingStatus>,
  rowStatus: ThreadStatusSnapshot["rowStatus"],
  shelf: ThreadShelf,
): ClayState | null {
  if (rowStatus) return null;
  if (thread.hasPendingInteraction || thread.indicator === "waiting-for-input") return "question";
  if (limit) {
    if (limit.retry?.failed || limit.scheduled?.failed) return "error";
    return limit.retry || limit.scheduled ? "scheduled" : "limit";
  }
  if (waiting) return "scheduled";
  if (
    threadFailed(thread) ||
    (thread.status === "error" && (thread.indicator === "none" || thread.indicator === "unread-success"))
  )
    return "error";
  if (
    thread.indicator === "runtime" ||
    thread.indicator === "workflow" ||
    thread.indicator === "background-agent" ||
    thread.indicator === "background-command" ||
    thread.indicator === "plan-mode" ||
    thread.indicator === "working-draft"
  )
    return "running";
  if (thread.indicator === "unread-success") return "done";
  if (shelf === "settled") return "done";
  if (shelf === "snoozed") return "scheduled";
  if (shelf === "parked") return "paused";
  if (thread.queuedWork === "waiting" || thread.indicator === "queued-waiting" || thread.indicator === "draft")
    return "paused";
  return isKnownIndicator(thread.indicator) ? "idle" : null;
}

// A request can arrive while bb still reports a running turn. An unread flag
// alone is only a fallback, and never replaces an actionable status.
function rowIndicator(thread: PluginSidebarThread): PluginSidebarThreadIndicator {
  if (thread.hasPendingInteraction) return "waiting-for-input";
  if (thread.queuedWork === "failed") return "queued-failed";
  if (thread.indicator === "none" && thread.queuedWork === "waiting") return "queued-waiting";
  if ((thread.indicator === "none" || thread.indicator === "unread-success") && thread.status === "error")
    return "unread-error";
  if (thread.indicator === "none" && thread.isUnread) return "unread-success";
  return thread.indicator;
}

/** One mark per tree row. Full cards retain the original age and special status controls. */
export function CompactStatus({
  thread: listedThread,
  now,
  full = false,
  className,
  status: snapshot,
}: {
  thread: PluginSidebarThread;
  now: number;
  full?: boolean;
  className?: string;
  status: ThreadStatusSnapshot;
}) {
  const { thread, rowStatus, limit, retry } = snapshot;
  const workingSince = useWorkingSinceContext();
  const { lifecycle } = useInboxEnvironment();
  const waiting = retryingStatus(thread, retry);
  const indicator = rowIndicator(thread);
  const shelf = lifecycle.shelfFor(listedThread);
  const state = clayState(thread, limit, waiting, rowStatus, shelf);
  const resolved = indicator === thread.indicator ? thread : { ...thread, indicator, indicatorLabel: null };
  const status = threadShortStatus(resolved, retry);
  const label = status ? shortStatusLabel(status, workingSince.get(thread.id), now) : resolved.indicatorLabel;
  const accessible = status?.ariaLabel ?? resolved.indicatorLabel ?? label;
  const text =
    label && !limit ? (
      <span role="img" aria-label={accessible ?? undefined} className={cn("sr-only font-medium", status?.className)}>
        {label}
      </span>
    ) : null;

  const mark = state ? (
    <span
      className={cn("bb-clay-status", className)}
      data-clay-status={indicator}
      data-clay-state={state}
      title={state === "limit" && limit ? limitStatus(limit) : undefined}
    >
      <ClayStateGlyph state={state} />
      {!full && text}
    </span>
  ) : rowStatus ? (
    <span className={cn("bb-clay-status", className)} data-clay-status="custom">
      <StillThreadStatusGlyph indicator="none" rowStatus={rowStatus} size="compact" />
      {!full && text}
    </span>
  ) : (
    <span className={cn("bb-clay-status", className)} data-clay-status={indicator}>
      <StatusGlyph indicator={indicator} label={null} />
      {!full && text}
    </span>
  );

  if (full && limit && !rowStatus) {
    return (
      <>
        {mark}
        <RateLimitRecovery thread={listedThread} />
        {text}
      </>
    );
  }
  return (
    <>
      {mark}
      {full && state === "idle" && !rowStatus && !limit ? (
        <span className="tabular-nums text-2xs text-muted-foreground">{relativeTimeLabel(thread.updatedAt, now)}</span>
      ) : null}
      {full ? text : null}
    </>
  );
}
