import { ApiError } from "./api";

/** A page opened with an address that does not match a real workspace or assistant gets a plain explanation. */
export function friendlyError(e: unknown): string {
  if (e instanceof ApiError && (e.status === 400 || e.status === 404)) return "This address does not match any workspace or assistant you can open. Open it from the Workspaces page instead of typing the address.";
  return e instanceof Error ? e.message : "Something went wrong.";
}
