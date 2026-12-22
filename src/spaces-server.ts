// Optional Spaces integration. If Spaces is absent, keep all rows visible.
import { type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const SPACES_PLUGIN_ID = "spaces";
/** Virtual project Spaces keeps for threads that are in no folder. */
const PERSONAL_PROJECT_ID = "proj_personal";
/** Seeded space that owns personal threads. */
const PERSONAL_SPACE_ID = "personal";
/** Heading bb-sidebar draws when a project does not report a name. */
const PERSONAL_PROJECT_NAME = "Personal";
/** Only the fields this bridge uses; both plugins' payloads carry more. */
const spacesStateSchema = z.object({
  activeSpaceId: z.string().nullable(),
  spaces: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      projectIds: z.array(z.string()),
    }),
  ),
  projects: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      isPersonal: z.boolean(),
    }),
  ),
});

/** `projectId` is null for threads that were never put in a folder. */
const threadRowSchema = z.object({
  id: z.string(),
  projectId: z.string().nullish(),
});

const projectRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
});

import { hiddenSchema } from "./spaces-schema";
export type HiddenThreads = z.infer<typeof hiddenSchema>;

export function createSpaces(bb: BbPluginApi) {
  const CACHE_TTL_MS = 60_000;
  type CachedThread = { id: string; projectId: string | null };
  type CachedProject = { id: string; name: string; kind: string };

  let threadsVersion = 0;
  let threadsCache: { rows: Map<string, string | null>; fetchedAt: number } | null =
    null;
  let threadsInFlight: Promise<CachedThread[]> | null = null;
  let projectsVersion = 0;
  let projectsCache: { rows: CachedProject[]; fetchedAt: number } | null = null;
  let projectsInFlight: Promise<CachedProject[]> | null = null;
  let pendingPublish: ReturnType<typeof setTimeout> | null = null;

  function invalidateThreadsCache(): void {
    threadsVersion += 1;
    threadsCache = null;
  }

  function invalidateProjectsCache(): void {
    projectsVersion += 1;
    projectsCache = null;
  }

  function publishScopeChanged(reason: string): void {
    if (pendingPublish !== null) return;
    pendingPublish = setTimeout(() => {
      pendingPublish = null;
      bb.realtime.publish("scope-changed", { reason, ts: Date.now() });
    }, 50);
  }

  async function readSpaces() {
    return bb.sdk.plugins.callRpc({
      pluginId: SPACES_PLUGIN_ID,
      method: "state_get",
      input: null,
      outputSchema: spacesStateSchema,
    });
  }

  const settings = bb.settings.define({
    hidePersonal: {
      type: "boolean", label: "Keep personal threads in Personal", default: true,
      description: "Only applies when Spaces has a Personal space.",
    },
  });
  settings.onChange(() => publishScopeChanged("personal-threads"));
  const readHidePersonal = async () => (await settings.get()).hidePersonal;
  
  /** Every thread the sidebar could draw, paged like any other `list` caller. */
  async function listThreads(force = false): Promise<CachedThread[]> {
    while (true) {
      const now = Date.now();
      if (!force && threadsCache && now - threadsCache.fetchedAt < CACHE_TTL_MS) {
        return Array.from(threadsCache.rows, ([id, projectId]) => ({
          id,
          projectId,
        }));
      }
      if (threadsInFlight) {
        const result = await threadsInFlight;
        if (threadsCache !== null) return result;
        force = true;
        continue;
      }

      const startVersion = threadsVersion;
      const promise = (async () => {
        const pageSize = 200;
        const rows = new Map<string, string | null>();
        for (let offset = 0; offset < 10_000; offset += pageSize) {
          const page = await bb.sdk.threads.list({
            limit: pageSize,
            offset,
            includeHidden: true,
          });
          for (const row of page) {
            const parsed = threadRowSchema.safeParse(row);
            if (!parsed.success) continue;
            const projectId = parsed.data.projectId;
            rows.set(
              parsed.data.id,
              projectId === undefined || projectId === "" ? null : projectId,
            );
          }
          if (page.length < pageSize) break;
        }
        if (threadsVersion === startVersion) {
          threadsCache = { rows, fetchedAt: Date.now() };
        }
        return Array.from(rows, ([id, projectId]) => ({ id, projectId }));
      })();

      threadsInFlight = promise;
      let result: CachedThread[];
      try {
        result = await promise;
      } finally {
        if (threadsInFlight === promise) threadsInFlight = null;
      }
      if (threadsVersion === startVersion) return result;
      force = true;
    }
  }

  async function listProjects(force = false): Promise<CachedProject[]> {
    while (true) {
      const now = Date.now();
      if (!force && projectsCache && now - projectsCache.fetchedAt < CACHE_TTL_MS) {
        return projectsCache.rows;
      }
      if (projectsInFlight) {
        const result = await projectsInFlight;
        if (projectsCache !== null) return result;
        force = true;
        continue;
      }

      const startVersion = projectsVersion;
      const promise = (async () => {
        const parsed = z
          .array(projectRowSchema)
          .safeParse(await bb.sdk.projects.list({ includePersonal: true }));
        const rows = parsed.success ? parsed.data : [];
        if (projectsVersion === startVersion) {
          projectsCache = { rows, fetchedAt: Date.now() };
        }
        return rows;
      })();

      projectsInFlight = promise;
      let result: CachedProject[];
      try {
        result = await promise;
      } finally {
        if (projectsInFlight === promise) projectsInFlight = null;
      }
      if (projectsVersion === startVersion) return result;
      force = true;
    }
  }

  function normalizeProjectId(value: string | null | undefined): string | null {
    return value === undefined || value === null || value === "" ? null : value;
  }

  bb.events.on("thread.created", ({ thread }) => {
    const projectId = normalizeProjectId(
      (thread as { projectId?: string | null }).projectId,
    );
    threadsVersion += 1;
    if (threadsCache) threadsCache.rows.set(thread.id, projectId);
    publishScopeChanged("thread.created");
  });
  bb.events.on("thread.deleted", ({ thread }) => {
    threadsVersion += 1;
    threadsCache?.rows.delete(thread.id);
    publishScopeChanged("thread.deleted");
  });
  bb.events.on("thread.archived", () => {
    invalidateThreadsCache();
    publishScopeChanged("thread.archived");
  });
  bb.events.on("thread.unarchived", () => {
    invalidateThreadsCache();
    publishScopeChanged("thread.unarchived");
  });

  const unsubscribes: Array<() => void> = [];
  if (typeof bb.sdk?.subscribe === "function") {
    try {
      unsubscribes.push(
        bb.sdk.subscribe({
          event: "project:changed",
          callback(ev) {
            if (
              ev.changes.some(
                (c) =>
                  c === "project-created" ||
                  c === "project-deleted" ||
                  c === "project-updated",
              )
            ) {
              invalidateProjectsCache();
              publishScopeChanged("project:changed");
            } else if (ev.changes.includes("threads-changed")) {
              invalidateThreadsCache();
              publishScopeChanged("project:threads-changed");
            }
          },
        }),
      );
      unsubscribes.push(
        bb.sdk.subscribe({
          event: "thread:changed",
          callback(ev) {
            const id = ev.id;
            const relevant = ev.changes.some(
              (c) =>
                c === "thread-created" ||
                c === "thread-deleted" ||
                c === "archived-changed",
            );
            const metaProjectId = ev.metadata?.projectId;
            let projectChanged = false;
            if (id && metaProjectId !== undefined && threadsCache) {
              const nextPid = normalizeProjectId(metaProjectId);
              if (threadsCache.rows.get(id) !== nextPid) {
                threadsCache.rows.set(id, nextPid);
                projectChanged = true;
              }
            }
            if (relevant || projectChanged) {
              if (relevant) invalidateThreadsCache();
              else threadsVersion += 1;
              publishScopeChanged("thread:changed");
            }
          },
        }),
      );
    } catch (cause) {
      bb.log.warn(`sdk.subscribe failed: ${String(cause)}`);
    }
  }

  bb.onDispose(() => {
    if (pendingPublish !== null) {
      clearTimeout(pendingPublish);
      pendingPublish = null;
    }
    for (const unsub of unsubscribes) {
      try {
        unsub();
      } catch {
        // ignore dispose error
      }
    }
  });

  async function computeHidden(): Promise<HiddenThreads> {
    const hidePersonal = await readHidePersonal();
    const empty: HiddenThreads = {
      active: false,
      activeSpaceId: null,
      activeSpaceName: null,
      allowedProjectIds: [],
      hiddenProjectIds: [],
      hiddenProjectNames: [],
      hiddenThreadIds: [],
      personalThreadIds: [],
      personalProjectNames: [],
      personalThreadsHidden: false,
      hidePersonalThreads: hidePersonal,
      personalSpaceFound: false,
      scannedThreads: 0,
      generatedAt: Date.now(),
    };

    let spaces: z.infer<typeof spacesStateSchema>;
    try {
      spaces = await readSpaces();
    } catch (cause) {
      // Spaces disabled, removed or refused the call: hide nothing rather than
      // hide the wrong thing.
      // Spaces is optional.
      return empty;
    }
    const activeSpace =
      spaces.spaces.find((space) => space.id === spaces.activeSpaceId) ?? null;
    if (!activeSpace || spaces.activeSpaceId === null) return empty;

    // Personal threads are owned by the seeded `personal` space. Without it
    // there is nowhere to show them, so they stay visible everywhere.
    const personalSpace =
      spaces.spaces.find((space) => space.id === PERSONAL_SPACE_ID) ?? null;
    const inPersonalSpace =
      personalSpace !== null && spaces.activeSpaceId === PERSONAL_SPACE_ID;
    const hidePersonalNow =
      hidePersonal && personalSpace !== null && !inPersonalSpace;

    const allowed = new Set(activeSpace.projectIds);
    const projectRows = await listProjects();
    const nameById = new Map(projectRows.map((p) => [p.id, p.name]));
    // `proj_personal` is virtual and may be absent from the project list; the
    // `kind: "personal"` rows (if any) are its siblings.
    const personalProjectIds = new Set<string>([PERSONAL_PROJECT_ID]);
    for (const project of projectRows) {
      if (project.kind === "personal") personalProjectIds.add(project.id);
    }
    const nameOf = (id: string): string =>
      nameById.get(id) ??
      (personalProjectIds.has(id) ? PERSONAL_PROJECT_NAME : id);

    const rows = await listThreads();
    const hiddenThreadIds: string[] = [];
    const personalThreadIds: string[] = [];
    const hiddenProjectIds = new Set<string>();
    for (const row of rows) {
      const projectId = row.projectId;
      if (projectId === null || personalProjectIds.has(projectId)) {
        if (!hidePersonalNow) continue;
        hiddenThreadIds.push(row.id);
        personalThreadIds.push(row.id);
        continue;
      }
      if (allowed.has(projectId)) continue;
      hiddenThreadIds.push(row.id);
      hiddenProjectIds.add(projectId);
    }

    const personalProjectNames = hidePersonalNow
      ? [...new Set([...personalProjectIds].map(nameOf))]
      : [];
    if (hidePersonalNow) {
      for (const id of personalProjectIds) hiddenProjectIds.add(id);
    }

    return {
      active: true,
      activeSpaceId: activeSpace.id,
      activeSpaceName: activeSpace.name,
      allowedProjectIds: [...allowed],
      hiddenProjectIds: [...hiddenProjectIds],
      hiddenProjectNames: [...hiddenProjectIds].map(nameOf),
      hiddenThreadIds,
      personalThreadIds,
      personalProjectNames,
      personalThreadsHidden: hidePersonalNow,
      hidePersonalThreads: hidePersonal,
      personalSpaceFound: personalSpace !== null,
      scannedThreads: rows.length,
      generatedAt: Date.now(),
    };
  }

  return { hidden_threads_get: () => computeHidden() };
}
