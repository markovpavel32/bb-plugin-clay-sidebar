import { memo, useId, useState } from "react";
import { useSidebarThreadShortcut, type PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { Icon } from "./components/Icon";
import { Tooltip } from "./components/Tooltip";
import { ChildThreadBadge, ChildThreadList, collapsedWorkingChildThreads } from "./ChildThreadList";
import { CompactRow } from "./CompactRow";
import { RowContextMenu } from "./RowContextMenu";
import { useThreadStatusSnapshot, useWorkingForDisplay } from "./StatusSlot";
import { threadDisplayTitle } from "./inbox";
import { snoozeWakeLabel } from "./lifecycle";
import { ShortcutHint } from "./bb-sdk";
import { rowKeyshortcuts } from "./lib/keyshortcuts";
import { useInboxActivity, useInboxEnvironment, useInboxActions } from "./InboxContext";
import { useRowStatusRuns } from "./useLifecycle";
import { RateLimitRecovery } from "./RateLimitRecovery";
import { projectIconUrl as iconUrl } from "./project-icons";
import { DEFAULT_SIDEBAR_SETTINGS } from "./sidebar-settings";

/**
 * A parked, snoozed, or settled thread: one line instead of a card, with its
 * children behind the same chip as a compact card. Density comes from the user
 * actually parking work, never from the sidebar guessing what still matters.
 *
 * Same structure as the card — a full-bleed anchor under the restore button,
 * because a `<button>` inside an `<a>` is invalid interactive nesting.
 */
export const SlimRow = memo(function SlimRow({
  thread,
  isActive,
  shelf,
  parkedAt,
  wakeAt,
  now,
  childrenExpanded,
}: {
  thread: PluginSidebarThread;
  isActive: boolean;
  shelf: "parked" | "snoozed" | "settled";
  parkedAt?: number | null;
  wakeAt: number | null;
  now: number;
  childrenExpanded: boolean;
}) {
  const { projectNameById, projectIconRevision, snoozePresets, lifecycle, childrenByParentId, sidebarSettings } =
    useInboxEnvironment();
  const { onNavigate, parkThread, settleThread, snoozeThread, toggleChildExpansion } = useInboxActions();
  const { activeThreadId } = useInboxActivity();
  const childThreads = childrenByParentId.get(thread.id) ?? [];
  const childListId = useId();
  const isWorking = useWorkingForDisplay();
  const showChildrenWhenCollapsed =
    sidebarSettings?.showRunningChildrenWhenCollapsed ?? DEFAULT_SIDEBAR_SETTINGS.showRunningChildrenWhenCollapsed;
  // Shelved rows also keep working children and the open thread's path in view.
  const showChildren =
    childThreads.length > 0 &&
    (childrenExpanded ||
      collapsedWorkingChildThreads(
        childThreads,
        childrenByParentId,
        activeThreadId,
        showChildrenWhenCollapsed,
        isWorking,
      ).length > 0);
  // Another plugin's running status keeps the thread where it is.
  const canShelve = !useRowStatusRuns(thread.id);
  const projectName = projectNameById.get(thread.projectId) ?? null;
  const projectIconUrl = iconUrl(thread.projectId, projectIconRevision);
  const onPark = () => parkThread(thread);
  const onSettle = () => settleThread(thread);
  const onSnooze = (until: number) => snoozeThread(thread, until);
  const onRestore = () =>
    shelf === "parked"
      ? void lifecycle.resume(thread.id)
      : shelf === "snoozed"
        ? void lifecycle.unsnooze(thread.id)
        : void lifecycle.unsettle(thread.id);
  const shortcut = useSidebarThreadShortcut(thread.id);
  const title = threadDisplayTitle(thread);
  const rowLabel = projectName ? `${projectName} · ${title}` : title;
  const [isRenaming, setIsRenaming] = useState(false);
  const status = useThreadStatusSnapshot(thread);
  const limit = status.limit;

  return (
    <RowContextMenu
      thread={thread}
      onPark={canShelve && shelf !== "parked" ? onPark : undefined}
      onResume={shelf === "parked" ? onRestore : undefined}
      onSettle={canShelve && shelf !== "settled" ? onSettle : undefined}
      canSnooze={canShelve && shelf !== "snoozed"}
      snoozePresets={snoozePresets}
      onSnooze={onSnooze}
      onWake={shelf === "snoozed" ? onRestore : undefined}
      onUnsettle={shelf === "settled" ? onRestore : undefined}
      onRename={() => setIsRenaming(true)}
    >
      <li className="list-none">
        <CompactRow
          thread={thread}
          tone="muted"
          projectName={projectName}
          projectIconUrl={projectIconUrl}
          now={now}
          timeLabel={
            shelf === "parked" && parkedAt != null
              ? `Waiting ${Math.max(0, Math.floor((now - parkedAt) / 86_400_000))}d`
              : shelf === "snoozed" && wakeAt !== null
                ? snoozeWakeLabel(wakeAt, now)
                : undefined
          }
          label={rowLabel}
          isActive={isActive}
          isRenaming={isRenaming}
          onRenamingChange={setIsRenaming}
          status={status}
          linkProps={{ "aria-keyshortcuts": rowKeyshortcuts(shortcut?.ariaKeyshortcuts, false) }}
          onOpen={onNavigate}
          trailing={
            <>
              {childThreads.length > 0 ? (
                // Positioned, so the chip sits above the row's full-bleed link.
                <span data-clay-trailing="" className="pointer-events-none relative flex shrink-0 items-center">
                  <ChildThreadBadge
                    threads={childThreads}
                    childrenByParent={childrenByParentId}
                    expanded={childrenExpanded}
                    controls={childListId}
                    onToggle={() => toggleChildExpansion(thread.id)}
                  />
                </span>
              ) : null}
              {shortcut ? <ShortcutHint shortcut={shortcut} /> : null}
              {limit ? <RateLimitRecovery thread={thread} /> : null}
              <Tooltip
                label={
                  shelf === "parked" ? "Resume thread" : shelf === "snoozed" ? "Wake thread now" : "Un-settle thread"
                }
              >
                <button
                  type="button"
                  aria-label={
                    shelf === "parked" ? "Resume thread" : shelf === "snoozed" ? "Wake thread now" : "Un-settle thread"
                  }
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onRestore();
                  }}
                  className="bb-clay-restore"
                >
                  <Icon name={shelf === "snoozed" ? "Clock" : "ArrowTurnBackward"} className="size-3.5" />
                </button>
              </Tooltip>
            </>
          }
        />
        {showChildren ? (
          <ChildThreadList
            id={childListId}
            threads={childThreads}
            expanded={childrenExpanded}
            showRunningChildrenWhenCollapsed={showChildrenWhenCollapsed}
            parentProjectId={thread.projectId}
          />
        ) : null}
      </li>
    </RowContextMenu>
  );
});
