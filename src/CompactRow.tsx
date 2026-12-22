import type { ComponentProps, HTMLAttributes, ReactNode } from "react";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { InlineThreadTitle } from "./InlineThreadTitle";
import { ClayCurrentMeta, ClayRowEnd, ClayTouchSub } from "./ClayRowParts";
import { CompactStatus } from "./StatusGlyph";
import type { ThreadStatusSnapshot } from "./StatusSlot";
import { ProviderGlyph } from "./ProviderGlyph";
import { OpenPortsIndicator } from "./OpenPorts";
import { useInboxEnvironment } from "./InboxContext";
import { ProjectFavicon, ProjectStripe } from "./ProjectFavicon";
import { useProjectColor } from "./ProjectColors";
import { ThreadDetailsTooltip } from "./ThreadDetailsTooltip";
import { cn } from "./lib/utils";
import { DRAG_LIFT_CLASS } from "./drag-preview";
import type { useThreadWorkflow } from "./WorkflowBadge";

/** Shared one-line layout; callers own navigation, menus, and trailing actions. */
export function CompactRow({
  thread,
  tone,
  showProject = true,
  projectIconOnly = false,
  projectName,
  projectIconUrl,
  now,
  timeLabel,
  label,
  workflowCard,
  isActive,
  isSplitOpen = false,
  isDragging = false,
  isRenaming,
  onRenamingChange,
  onOpen,
  rowProps,
  linkProps,
  beforeContent,
  canArchive = true,
  status,
  fadeContent = false,
  trailing,
}: {
  thread: PluginSidebarThread;
  tone: "normal" | "muted";
  showProject?: boolean;
  projectIconOnly?: boolean;
  projectName: string | null;
  projectIconUrl: string;
  now: number;
  timeLabel?: ReactNode;
  label: string;
  /** The thread's active workflow, for the hover card. */
  workflowCard?: ReturnType<typeof useThreadWorkflow>["card"];
  isActive: boolean;
  isSplitOpen?: boolean;
  isDragging?: boolean;
  isRenaming: boolean;
  onRenamingChange: (editing: boolean) => void;
  /** Runs on a click that bb's link routing opens; it does not navigate. */
  onOpen: () => void;
  rowProps?: HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, string | undefined>;
  linkProps?: Pick<
    ComponentProps<"a">,
    "draggable" | "aria-keyshortcuts" | "onPointerDown" | "onKeyDown" | "className"
  >;
  beforeContent?: ReactNode;
  canArchive?: boolean;
  status: ThreadStatusSnapshot;
  fadeContent?: boolean;
  trailing: ReactNode;
}) {
  const muted = tone === "muted";
  const { providerById } = useInboxEnvironment();
  const iconOnly = projectIconOnly || thread.isPinned;
  const projectColor = useProjectColor(showProject ? thread.projectId : undefined);
  return (
    <div
      {...rowProps}
      data-clay-row=""
      data-clay-unread={thread.isUnread || thread.indicator === "unread-success" || undefined}
      data-clay-current={isActive ? "true" : undefined}
      className={cn(
        muted ? "group/slim" : "group/card",
        !isActive && "h-8",
        "relative flex min-w-0 items-center transition-colors duration-150 ease-out motion-reduce:transition-none",
        isActive ? "bg-sidebar-accent" : "hover:bg-sidebar-accent/60",
        !isActive && isSplitOpen && "bg-sidebar-accent/30",
        isDragging && DRAG_LIFT_CLASS,
      )}
    >
      {beforeContent}
      {showProject && projectName ? <ProjectStripe projectId={thread.projectId} view="collapsed" /> : null}
      <ThreadDetailsTooltip thread={thread} disabled={isRenaming || isDragging} isOpen={isActive} {...workflowCard}>
        <a
          // Both attributes, or bb's nine thread shortcuts stop finding rows.
          data-sidebar-thread-shortcut-target=""
          data-sidebar-thread-id={thread.id}
          // bb routes a plain click in place and a Cmd/Ctrl-click to a split.
          href={thread.href}
          aria-label={label}
          aria-current={isActive ? "page" : undefined}
          {...linkProps}
          onClick={(event) => {
            if (isRenaming || event.detail > 1) {
              event.preventDefault();
              return;
            }
            onOpen();
          }}
          onDoubleClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onRenamingChange(true);
          }}
          className={linkProps?.className ?? "absolute inset-0 cursor-pointer rounded-md"}
        />
      </ThreadDetailsTooltip>
      <span data-settle-fade={fadeContent ? "" : undefined} className="bb-clay-content">
        {showProject && projectName && !isRenaming ? (
          <ProjectFavicon projectId={thread.projectId} src={projectIconUrl} name={projectName} className="bb-clay-row-project-icon size-3" />
        ) : null}
        <CompactStatus thread={thread} now={now} status={status} />
        {!muted && showProject && projectName && !isRenaming ? (
          <span
            className={cn(
              iconOnly ? "sr-only" : "bb-clay-flat-project truncate",
              projectColor && "bb-sidebar-project-name",
            )}
            style={projectColor}
          >
            {projectName}
          </span>
        ) : null}
        <span className="bb-clay-copy">
          <InlineThreadTitle
            thread={thread}
            editing={isRenaming}
            onEditingChange={onRenamingChange}
            className={cn("bb-clay-title truncate", isRenaming && "pointer-events-auto")}
          />
          {isActive ? <ClayCurrentMeta thread={thread} /> : null}
          <ClayTouchSub thread={thread} status={status} now={now} projectName={projectName} includeProject={showProject} />
        </span>
        <span className="bb-clay-details">
          <OpenPortsIndicator thread={thread} />
          <ProviderGlyph providerId={thread.providerId} provider={providerById.get(thread.providerId) ?? null} />
        </span>
      </span>
      {trailing}
      <ClayRowEnd thread={thread} now={now} canArchive={canArchive}>
        {timeLabel}
      </ClayRowEnd>
    </div>
  );
}
