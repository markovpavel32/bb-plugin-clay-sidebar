import { useCallback } from "react";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { bbSidebarRpcContract } from "./contract";
import { useSidebarThreads, useThreadActions } from "./bb-sdk";
import { canParkThread } from "./lifecycle";

/** The sidebar's Archive flow, shared by row menus and the quick archive button. */
export function useThreadArchive(thread: PluginSidebarThread) {
  const [archive] = useThreadActions(thread, { keys: ["bb--core/archive"] });
  const { threads } = useSidebarThreads();
  const rpc = useRpc<typeof bbSidebarRpcContract>();
  const run = useCallback(() => {
    if (!archive || archive.action.disabled) return;
    void archive.action.run();
    // Archive takes the children with it, and bb leaves every idle one's agent
    // session loaded. Release them alongside the archive. Working children are
    // skipped, so this never interrupts a turn archive itself would not.
    const threadIds = [
      thread.id,
      ...threads.filter((child) => child.parentThreadId === thread.id && canParkThread(child)).map((child) => child.id),
    ];
    void rpc.call("releaseRuntimes", { threadIds }).catch(() => {
      void 0; // A missed release costs memory, not correctness.
    });
  }, [archive, rpc, thread, threads]);
  return { archive, run, canArchive: !!archive && !archive.action.disabled };
}
