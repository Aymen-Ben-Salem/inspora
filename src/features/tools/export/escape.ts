// Text put into exported code, escaped for wherever it lands: an HTML comment, a JS comment, a string, a template
// literal, a <script> element or an attribute. Text from the catalog (titles, names) and from people (text blocks)
// goes through these, so nothing in it can end the comment, the string or the element it sits in.

/** Text for inside an HTML comment: no "--", so nothing in it can end the comment or open another. */
export const htmlCommentText = (text: string) => text.replace(/-(?=-)/g, "- ");

/** Text for inside a JS block comment. */
export const jsCommentText = (text: string) => text.replace(/\*\//g, "* /");

/** U+2028 and U+2029: line breaks to old JS engines inside a string. */
const LINE_BREAKS = new RegExp(`[${String.fromCharCode(0x2028, 0x2029)}]`, "g");

/** A value as JS (JSON), safe inside a <script> element too. */
export const jsValue = (value: unknown, indent: number = 2) => JSON.stringify(value, null, indent).replace(/</g, "\\u003c").replace(LINE_BREAKS, (ch) => `\\u${ch.charCodeAt(0).toString(16)}`);

/** Text as a JS template literal, safe inside a <script> element too. */
export function templateLiteral(text: string): string {
  const body = text
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\$\{/g, "\\${")
    .replace(/<\/(script)/gi, "<\\/$1")
    .replace(/<!--/g, "<\\!--");
  return `\`${body}\``;
}

/** Script text safe inside a <script> element. */
export const scriptText = (text: string) => text.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");

/** An attribute value. */
export const attribute = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Markdown's specials in text from the catalog, so a title can't become a link, an image or HTML. */
export const markdownText = (text: string) => text.replace(/[\\`*_[\]<>!]/g, (ch) => `\\${ch}`);

/** A fenced block that no run of backticks inside it can close. */
export function fenced(language: string, body: string): string {
  const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${language}\n${body.trimEnd()}\n${fence}`;
}
