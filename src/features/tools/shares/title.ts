import { MAX_SHARE_TITLE } from "./ids";

// A short link's title is written by its tool (the design format's `title`), never by a person: what the design is
// and whose work is in it, with the credits code and prompts carry. It is what X, WhatsApp and Slack show under the
// preview, so nobody can put words of their own on an Inspora link.

/** A tool's title, cut to the longest a short link keeps: an ellipsis says where. */
export function fitTitle(title: string): string {
  const characters = [...title];
  return characters.length <= MAX_SHARE_TITLE ? title : `${characters.slice(0, MAX_SHARE_TITLE - 1).join("").trimEnd()}…`;
}
