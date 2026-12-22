import type { PluginSidebarThread } from "@get-bb/plugin-sdk";
import { threadDisplayTitle } from "./inbox";

export interface ThreadSearchResult {
  /** Normalized, trimmed query that produced this result. */
  query: string;
  /** Every thread that should stay on screen with the query active. */
  ids: ReadonlySet<string>;
  threads: PluginSidebarThread[];
  childrenByParentId: ReadonlyMap<string, readonly PluginSidebarThread[]>;
  /** Parents whose matching children should stay unfolded while searching. */
  expandedParentIds: ReadonlySet<string>;
}

function branchLabel(thread: PluginSidebarThread): string {
  return thread.environment?.branchName ?? thread.environment?.name ?? "";
}

/** The text a thread search matches: title, branch and project name. */
export function threadSearchText(thread: PluginSidebarThread, projectName: string | null | undefined): string {
  return [threadDisplayTitle(thread), branchLabel(thread), projectName ?? ""].join("\n").toLowerCase();
}

export function matchesThreadQuery(
  thread: PluginSidebarThread,
  projectName: string | null | undefined,
  query: string,
): boolean {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) return true;
  return threadSearchText(thread, projectName).includes(normalized);
}

/**
 * Filter the sidebar threads by a query. Direct hits keep their whole subtree
 * (a parent match also brings its children along), and a child hit keeps its
 * ancestors so the row that carries the child stays reachable. An empty query
 * yields null, leaving the inbox on its untouched data path.
 */
export function searchThreads(
  threads: readonly PluginSidebarThread[],
  childrenByParentId: ReadonlyMap<string, readonly PluginSidebarThread[]>,
  projectNameById: ReadonlyMap<string, string>,
  query: string,
): ThreadSearchResult | null {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) return null;
  const byId = new Map(threads.map((thread) => [thread.id, thread] as const));
  const directMatches = new Set<string>();
  for (const thread of threads) {
    if (matchesThreadQuery(thread, projectNameById.get(thread.projectId) ?? thread.projectId, normalized)) {
      directMatches.add(thread.id);
    }
  }
  const ids = new Set<string>();
  const addAncestors = (threadId: string) => {
    const visited = new Set<string>();
    let current = byId.get(threadId);
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      ids.add(current.id);
      current = current.parentThreadId ? byId.get(current.parentThreadId) : undefined;
    }
  };
  const addSubtree = (threadId: string) => {
    const stack = [threadId];
    const visited = new Set<string>();
    while (stack.length > 0) {
      const currentId = stack.pop()!;
      if (visited.has(currentId)) continue;
      visited.add(currentId);
      ids.add(currentId);
      for (const child of childrenByParentId.get(currentId) ?? []) stack.push(child.id);
    }
  };
  for (const threadId of directMatches) {
    addAncestors(threadId);
    addSubtree(threadId);
  }
  const matchedThreads = threads.filter((thread) => ids.has(thread.id));
  const matchedChildren = new Map<string, readonly PluginSidebarThread[]>();
  const expandedParentIds = new Set<string>();
  for (const thread of matchedThreads) {
    const children = (childrenByParentId.get(thread.id) ?? []).filter((child) => ids.has(child.id));
    if (children.length === 0) continue;
    matchedChildren.set(thread.id, children);
    expandedParentIds.add(thread.id);
  }
  return {
    query: normalized,
    ids,
    threads: matchedThreads,
    childrenByParentId: matchedChildren,
    expandedParentIds,
  };
}
