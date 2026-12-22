import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import type { ReactNode } from "react";
import { Icon } from "./components/Icon";
import { Tooltip } from "./components/Tooltip";
import { cn } from "./lib/utils";
import { useThreadActions } from "./bb-sdk";
import { relativeTimeLabel } from "./relative-time";
import { limitStatus } from "./rate-limit-labels";
import { useTouchLayout } from "./InboxContext";
import { threadStatusLabel } from "./StatusSlot";
import type { ThreadStatusSnapshot } from "./StatusSlot";
import { useWorkingSinceContext } from "./useWorkingSince";
import { threadDisplayTitle } from "./inbox";
import { useThreadArchive } from "./useThreadArchive";

/** Open the same Radix trigger as right-click / long press, anchored at the keyboard-accessible button. */
export function ClayMenuButton({ label }: { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-haspopup="menu"
      className="bb-clay-more"
      onClick={(event) => {
        event.stopPropagation();
        const button = event.currentTarget;
        const rect = button.getBoundingClientRect();
        button.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            button: 2,
            clientX: rect.left,
            clientY: rect.bottom,
          }),
        );
      }}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <circle cx="3" cy="8" r="1.25" />
        <circle cx="8" cy="8" r="1.25" />
        <circle cx="13" cy="8" r="1.25" />
      </svg>
    </button>
  );
}

export function ClayRowEnd({
  thread,
  now,
  canArchive = true,
  children,
}: {
  thread: PluginSidebarThread;
  now: number;
  canArchive?: boolean;
  children?: ReactNode;
}) {
  return (
    <span className="bb-clay-end">
      <span className="bb-clay-time">{children ?? relativeTimeLabel(thread.updatedAt, now)}</span>
      <ClayArchiveButton thread={thread} canArchive={canArchive} />
      <ClayMenuButton label={`Thread actions for ${threadDisplayTitle(thread)}`} />
    </span>
  );
}

/** Desktop hover quick archive; the row styles hide it on touch. */
export function ClayArchiveButton({
  thread,
  canArchive = true,
  card = false,
}: {
  thread: PluginSidebarThread;
  canArchive?: boolean;
  card?: boolean;
}) {
  const touchLayout = useTouchLayout();
  if (!canArchive || touchLayout) return null;
  return <ClayArchiveAction thread={thread} card={card} />;
}

function ClayArchiveAction({ thread, card }: { thread: PluginSidebarThread; card: boolean }) {
  const { archive, run, canArchive } = useThreadArchive(thread);
  if (!archive || !canArchive) return null;
  const title = threadDisplayTitle(thread);
  return (
    <Tooltip label="Archive thread">
      <button
        type="button"
        data-clay-archive=""
        aria-label={`Archive ${title}`}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          run();
        }}
        className={cn("bb-clay-archive", card && "bb-clay-archive-card")}
      >
        <Icon name="Archive" className="size-3.5" aria-hidden="true" />
      </button>
    </Tooltip>
  );
}

export function ClayCurrentMeta({ thread }: { thread: PluginSidebarThread }) {
  const branch = thread.environment?.branchName;
  const host = thread.host?.name;
  if (!branch && !host) return null;
  return (
    <span data-clay-current-meta="">
      {branch ? <Icon name="GitBranch" aria-hidden className="size-[13px] shrink-0" /> : null}
      {branch ? <span className="truncate">{branch}</span> : null}
      {branch && host ? <span>·</span> : null}
      {host ? <span className="truncate">{host}</span> : null}
    </span>
  );
}

export function ClayUnpinButton({
  thread,
  compact,
  showParkActions,
}: {
  thread: PluginSidebarThread;
  compact: boolean;
  showParkActions: boolean;
}) {
  const [pin] = useThreadActions(thread, { keys: ["bb--core/pin"] });
  return (
    <Tooltip label="Unpin thread">
      <button
        type="button"
        aria-label={`Unpin ${threadDisplayTitle(thread)}`}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void pin?.action.run();
        }}
        className={cn(
          "shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground",
          "pointer-events-auto",
          (compact || !showParkActions) &&
            "opacity-0 transition-opacity duration-150 ease-out focus-visible:opacity-100 group-hover/card:opacity-100 motion-reduce:transition-none [@media(hover:none)]:opacity-100",
        )}
      >
        <Icon name="PinOff" className="size-3.5" />
      </button>
    </Tooltip>
  );
}

/** Touch-only second line: real loaded status, branch/host, and project instead of an invented preview. */
export function ClayTouchSub(props: {
  thread: PluginSidebarThread;
  status: ThreadStatusSnapshot;
  now: number;
  projectName?: string | null;
  includeProject?: boolean;
}) {
  const touchLayout = useTouchLayout();
  if (!touchLayout) return null;
  return <ClayTouchSubContent {...props} />;
}

function ClayTouchSubContent({
  thread,
  status,
  now,
  projectName = null,
  includeProject = false,
}: {
  thread: PluginSidebarThread;
  status: ThreadStatusSnapshot;
  now: number;
  projectName?: string | null;
  includeProject?: boolean;
}) {
  const workingSince = useWorkingSinceContext();
  const { thread: shown, rowStatus, limit, retry } = status;
  const signal =
    rowStatus?.label ??
    (limit ? limitStatus(limit) : threadStatusLabel(shown, workingSince.get(thread.id), now, retry));
  const branch = thread.environment?.branchName ?? null;
  const host = thread.host?.name ?? null;
  const parts = [signal, branch, host, includeProject ? projectName : null].filter(
    (part): part is string => Boolean(part),
  );
  if (parts.length === 0 && projectName) parts.push(projectName);
  if (parts.length === 0) return null;
  const text = parts.join(" · ");
  return (
    <span data-clay-touch-sub="" className="bb-clay-touch-sub" title={text}>
      {text}
    </span>
  );
}
