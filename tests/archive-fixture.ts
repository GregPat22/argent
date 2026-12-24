import {
  ARCHIVE_CLASSES,
  archiveLocalWorkspace,
  reviewLocalArchive,
} from "../src/local-archive.js";
import type { Workspace } from "../src/domain.js";
import type { Store } from "../src/store.js";

/** What a person does who reads the list and ticks every kind of file. */
export async function archiveDiscardingAll(
  store: Store,
  root: string,
  id: string,
): Promise<Workspace> {
  const review = await reviewLocalArchive(store, root, id);
  return archiveLocalWorkspace(store, root, id, {
    discard: [...ARCHIVE_CLASSES],
    reviewIdentity: review.identity,
  });
}

/** Every kind ticked, for a list this workspace never showed. */
export const UNREVIEWED_DISCARD = {
  discard: [...ARCHIVE_CLASSES],
  reviewIdentity: "0".repeat(64),
};
