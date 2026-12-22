import { useEffect, useMemo, useRef, useState } from "react";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { useSidebarThreads } from "./bb-sdk";
import { Icon } from "./components/Icon";
import { useInboxActions, useInboxActivity, useInboxEnvironment } from "./InboxContext";
import { useLimitActions } from "./RateLimits";
import { filterByProjects, threadDisplayTitle, visibleInboxThreads } from "./inbox";
import { limitOf } from "./rate-limit-labels";
import { clayAttentionReason, compareClayAttention } from "./clay-attention";
import { relativeTimeLabel } from "./relative-time";
import { RowContextMenu } from "./RowContextMenu";
import { ClayArchiveButton, ClayMenuButton } from "./ClayRowParts";
import { InlineThreadTitle } from "./InlineThreadTitle";
import { ClayStateGlyph, type ClayState } from "./StatusGlyph";
import { useRowStatusRuns } from "./useLifecycle";

function attentionState(kind: "input" | "error" | "limit"): ClayState {
  if (kind === "input") return "question";
  if (kind === "error") return "error";
  return "limit";
}

function hasRecoveryLookup(thread: { status: string; queuedWork: string }): boolean {
  return thread.status === "error" || thread.queuedWork !== "none";
}

function AttentionRow({
  thread,
  kind,
  label,
  detail,
  projectName,
  now,
}: {
  thread: PluginSidebarThread;
  kind: "input" | "error" | "limit";
  label: string;
  detail: string | null;
  projectName: string | null;
  now: number;
}) {
  const { lifecycle, snoozePresets } = useInboxEnvironment();
  const { onNavigate, parkThread, settleThread, snoozeThread } = useInboxActions();
  const [isRenaming, setIsRenaming] = useState(false);
  const canArchive = lifecycle.canPark(thread);
  const canShelve = !useRowStatusRuns(thread.id) && canArchive;
  const shelf = lifecycle.shelfFor(thread);
  const restore =
    shelf === "parked"
      ? () => void lifecycle.resume(thread.id)
      : shelf === "snoozed"
        ? () => void lifecycle.unsnooze(thread.id)
        : shelf === "settled"
          ? () => void lifecycle.unsettle(thread.id)
          : undefined;
  const title = threadDisplayTitle(thread);
  const timestamp = thread.latestAttentionAt || thread.updatedAt;
  return (
    <RowContextMenu
      thread={thread}
      onPark={canShelve && shelf !== "parked" ? () => parkThread(thread) : undefined}
      onResume={shelf === "parked" ? restore : undefined}
      onSettle={canShelve && shelf !== "settled" ? () => settleThread(thread) : undefined}
      canSnooze={canShelve && shelf !== "snoozed"}
      canArchive={canArchive}
      snoozePresets={snoozePresets}
      onSnooze={(until) => snoozeThread(thread, until)}
      onWake={shelf === "snoozed" ? restore : undefined}
      onUnsettle={shelf === "settled" ? restore : undefined}
      onRename={() => setIsRenaming(true)}
    >
      <li
        data-clay-attention-row=""
        data-clay-unread={thread.isUnread || thread.indicator === "unread-success" || undefined}
        className="list-none"
      >
        <div data-clay-attention-kind={kind} className="bb-clay-attention-row">
          <span
            className="bb-clay-status bb-clay-attention-icon"
            data-clay-state={attentionState(kind)}
            data-clay-attention-icon={kind}
          >
            <ClayStateGlyph state={attentionState(kind)} />
          </span>
          <span className="bb-clay-attention-main min-w-0 flex-1">
            <span className="bb-clay-attention-line">
              <span className="bb-clay-attention-row-title">
                <InlineThreadTitle
                  thread={thread}
                  editing={isRenaming}
                  onEditingChange={setIsRenaming}
                  className="bb-clay-attention-title-text"
                />
              </span>
              <span className="bb-clay-attention-end">
                <time className="bb-clay-attention-time" aria-hidden="true">
                  {relativeTimeLabel(timestamp, now)}
                </time>
                <ClayArchiveButton thread={thread} canArchive={canArchive} />
                <ClayMenuButton label={`Thread actions for ${title}`} />
              </span>
            </span>
            <span className="bb-clay-attention-row-meta">
              {projectName ? <span className="truncate">{projectName}</span> : null}
              {projectName ? <span aria-hidden="true">·</span> : null}
              <span data-clay-attention-reason="">{label}</span>
            </span>
          </span>
          <a
            href={thread.href}
            data-sidebar-thread-id={thread.id}
            data-clay-attention-link=""
            aria-label={`${title}: ${label}${projectName ? `, проект ${projectName}` : ""}`}
            title={detail ?? undefined}
            onClick={(event) => {
              if (isRenaming || event.detail > 1) {
                event.preventDefault();
                return;
              }
              onNavigate();
            }}
            onDoubleClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setIsRenaming(true);
            }}
            className="bb-clay-attention-link"
          />
        </div>
      </li>
    </RowContextMenu>
  );
}

/**
 * A collapsible attention queue above the shelves. Every row is a real anchor
 * to a real thread and uses the shared row context menu (including rename), so
 * its menu actions match the tree. It disappears by itself as soon as the live
 * thread status changes.
 *
 * `data-sidebar-thread-id` is intentional: the installed Spaces bridge marks
 * that anchor's <li> hidden with `data-space-hidden`, so a thread outside the
 * active space cannot surface here. The queue anchors never carry a shortcut
 * target, so keyboard shortcut ordering stays with the tree rows.
 */
export function ClayAttentionQueue({
  scope,
  visibleThreadIds = null,
}: {
  scope: readonly string[];
  /** When present, only these searched thread ids may appear. */
  visibleThreadIds?: ReadonlySet<string> | null;
}) {
  const { threads } = useSidebarThreads();
  const { projectNameById } = useInboxEnvironment();
  const { now } = useInboxActivity();
  const limits = useLimitActions();
  const [expanded, setExpanded] = useState(true);
  const listRef = useRef<HTMLUListElement>(null);

  const scoped = filterByProjects(visibleInboxThreads(threads), scope).filter(
    (thread) => visibleThreadIds === null || visibleThreadIds.has(thread.id),
  );
  const items = useMemo(
    () =>
      scoped
        .flatMap((thread) => {
          const limit = hasRecoveryLookup(thread) ? limitOf(limits?.rows[thread.id]) : null;
          const reason = clayAttentionReason(thread, limit);
          return reason ? [{ thread, ...reason, limit }] : [];
        })
        .sort(compareClayAttention),
    [limits, scoped],
  );
  const rowKey = items.map((item) => item.thread.id).join("|");
  // The installed Spaces bridge marks rows with `data-space-hidden`. Count only
  // rows it leaves visible so the chip, hiding an empty queue and expanding all
  // follow the real space scope instead of the whole thread list.
  const [visibility, setVisibility] = useState({ key: rowKey, count: items.length });
  const visibleCount = visibility.key === rowKey ? visibility.count : items.length;
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      const rows = Array.from(list.querySelectorAll<HTMLLIElement>("li[data-clay-attention-row]"));
      const count = rows.reduce((total, row) => total + (row.hasAttribute("data-space-hidden") ? 0 : 1), 0);
      setVisibility((current) =>
        current.key === rowKey && current.count === count ? current : { key: rowKey, count },
      );
    };
    measure();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(measure);
    observer.observe(list, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-space-hidden"],
    });
    return () => observer.disconnect();
  }, [rowKey]);

  if (items.length === 0) return null;
  const allHidden = visibleCount === 0;

  return (
    <section
      data-clay-attention=""
      data-clay-attention-expanded={expanded ? "true" : "false"}
      aria-label="Требуют внимания"
      className="bb-clay-attention"
      hidden={allHidden}
    >
      <button
        type="button"
        data-clay-attention-toggle=""
        aria-label="Требуют внимания"
        aria-expanded={expanded}
        aria-controls="bb-clay-attention-list"
        onClick={() => setExpanded((open) => !open)}
        className="bb-clay-attention-head"
      >
        <Icon name={expanded ? "ChevronDown" : "ChevronRight"} className="size-3 shrink-0" aria-hidden />
        <span className="bb-clay-attention-title">Требуют внимания</span>
        <span data-clay-attention-count="" className="bb-clay-attention-count" aria-hidden="true">
          {visibleCount}
        </span>
      </button>
      <ul
        ref={listRef}
        id="bb-clay-attention-list"
        className="bb-clay-attention-list flex flex-col gap-px"
        style={expanded ? undefined : { display: "none" }}
      >
        {items.map(({ thread, kind, label, detail }) => (
          <AttentionRow
            key={thread.id}
            thread={thread}
            kind={kind}
            label={label}
            detail={detail}
            projectName={projectNameById.get(thread.projectId) ?? null}
            now={now}
          />
        ))}
      </ul>
    </section>
  );
}
