import { useEffect, useMemo, useState } from "react";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import type { ThreadReorderControls } from "./ThreadCard";
import { partitionPinned, sortByCreatedAtDescending, visibleInboxThreads } from "./inbox";
import { searchThreads } from "./thread-search";

const SWITCHER_SELECTOR = '[data-testid="spaces-switcher"]';
const SWITCHER_ATTRIBUTES = ["aria-current", "aria-label"];

export const SEARCH_DISABLED_REORDER: ThreadReorderControls = {
  disabled: true,
  isDragging: false,
  onPointerDown: () => {},
  onKeyDown: () => {},
};

interface ThreadSearchOptions {
  threads: readonly PluginSidebarThread[];
  childrenByParentId: ReadonlyMap<string, readonly PluginSidebarThread[]>;
  projectNameById: ReadonlyMap<string, string>;
  expandedChildParentIds: ReadonlySet<string>;
}

function readSwitcherSignature(switcher: Element): string {
  const active = switcher.querySelector('[aria-current="page"]');
  return `${switcher.getAttribute("aria-label") ?? ""}|${active?.getAttribute("aria-label") ?? ""}|${switcher.childElementCount}`;
}

function containsSwitcher(node: Node): boolean {
  return node instanceof Element && (node.matches(SWITCHER_SELECTOR) || node.querySelector(SWITCHER_SELECTOR) !== null);
}

/**
 * Search state for the sidebar. Empty query leaves every data structure on its
 * original reference; a query filters threads, children and shelves together.
 * Reorder bases always come from the full thread list so searching never
 * shrinks the order a later manual move writes back.
 */
export function useThreadSearch({
  threads,
  childrenByParentId,
  projectNameById,
  expandedChildParentIds,
}: ThreadSearchOptions) {
  const [query, setQuery] = useState("");
  const hasQuery = query.trim().length > 0;
  // While a query is active, watch for the Spaces switcher appearing late or
  // being replaced. Only childList is observed on the document; attributes are
  // observed on the switcher itself. The first signature is a baseline (a late
  // mount must not clear the query); a later change does clear it.
  useEffect(() => {
    if (!hasQuery || typeof MutationObserver === "undefined" || !document.body) return;
    let signature: string | null = null;
    let bound: Element | null = null;
    let switcherObserver: MutationObserver | null = null;
    const check = () => {
      const switcher = document.querySelector(SWITCHER_SELECTOR);
      if (!switcher) {
        bound = null;
        switcherObserver?.disconnect();
        switcherObserver = null;
        return;
      }
      if (switcher !== bound) {
        bound = switcher;
        switcherObserver?.disconnect();
        switcherObserver = new MutationObserver(check);
        switcherObserver.observe(switcher, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: SWITCHER_ATTRIBUTES,
        });
      }
      const next = readSwitcherSignature(switcher);
      if (signature === null) {
        signature = next;
        return;
      }
      if (next !== signature) {
        signature = next;
        setQuery("");
      }
    };
    check();
    const mountObserver = new MutationObserver((records) => {
      if (!bound || !bound.isConnected) {
        check();
        return;
      }
      for (const record of records) {
        for (const removed of record.removedNodes) {
          if (removed === bound || (removed instanceof Element && removed.contains(bound))) {
            check();
            return;
          }
        }
        for (const added of record.addedNodes) {
          if (containsSwitcher(added)) {
            check();
            return;
          }
        }
      }
    });
    mountObserver.observe(document.body, { childList: true, subtree: true });
    return () => {
      mountObserver.disconnect();
      switcherObserver?.disconnect();
    };
  }, [hasQuery]);
  const search = useMemo(
    () => searchThreads(threads, childrenByParentId, projectNameById, query),
    [childrenByParentId, projectNameById, query, threads],
  );
  const fullBases = useMemo(() => {
    const allSplit = partitionPinned(visibleInboxThreads(threads));
    return { allPinnedBase: allSplit.pinned, allInboxBase: sortByCreatedAtDescending(allSplit.inbox) };
  }, [threads]);
  const effectiveExpandedChildParentIds = useMemo(
    () => (search ? new Set<string>([...expandedChildParentIds, ...search.expandedParentIds]) : expandedChildParentIds),
    [expandedChildParentIds, search],
  );
  return {
    query,
    setQuery,
    searching: search !== null,
    matchedIds: search ? search.ids : null,
    displayThreads: search ? search.threads : threads,
    displayChildrenByParentId: search ? search.childrenByParentId : childrenByParentId,
    effectiveExpandedChildParentIds,
    allPinnedBase: fullBases.allPinnedBase,
    allInboxBase: fullBases.allInboxBase,
  };
}
