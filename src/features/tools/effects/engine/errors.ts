// How a render that fails is told to the person. A RenderError's words are for them and the page shows them as they
// are: throw one where the reason is theirs to know (this device can't draw that effect, say). Anything else a render
// throws is ours to fix, so they get a general message and the console gets the details.

export class RenderError extends Error {}

export const SOMETHING_WRONG = "Something went wrong drawing this design. Try again, or try another effect.";

/** The words for the person when a render fails; an error that isn't theirs goes to the console in full. */
export function failureMessage(error: unknown): string {
  if (error instanceof RenderError) return error.message;
  console.error("Image Effects couldn’t draw a design:", error);
  return SOMETHING_WRONG;
}
