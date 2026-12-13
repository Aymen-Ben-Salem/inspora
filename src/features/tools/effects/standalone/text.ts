import { placeText, SHADERS, textPlate } from "../engine/text";
import { faceName } from "../engine/text-fonts";

// The text drawing the exported script carries when its design has text blocks (export/link.ts links it in): the
// engine's own, set on a 2D canvas and put over the layers on the GPU.

export const text = { plate: textPlate, place: placeText, shaders: SHADERS, faceName };
