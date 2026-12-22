import { z } from "zod";
export const hiddenSchema = z.object({
  /** False when no space is active: nothing is hidden. */
  active: z.boolean(),
  activeSpaceId: z.string().nullable(),
  activeSpaceName: z.string().nullable(),
  /** Project ids the active space allows through. */
  allowedProjectIds: z.array(z.string()),
  hiddenProjectIds: z.array(z.string()),
  /** Names the sidebar uses in its project group headings. */
  hiddenProjectNames: z.array(z.string()),
  hiddenThreadIds: z.array(z.string()),
  /** Subset of hiddenThreadIds that are personal (folderless) threads. */
  personalThreadIds: z.array(z.string()),
  /** Heading names the personal project may be drawn under. */
  personalProjectNames: z.array(z.string()),
  /** True when personal threads are hidden right now. */
  personalThreadsHidden: z.boolean(),
  /** Effective preference: hide personal threads outside the personal space. */
  hidePersonalThreads: z.boolean(),
  /** False when Spaces has no `personal` space, so nothing personal is hidden. */
  personalSpaceFound: z.boolean(),
  /** Threads considered, so an empty result is readable. */
  scannedThreads: z.number(),
  generatedAt: z.number(),
});
