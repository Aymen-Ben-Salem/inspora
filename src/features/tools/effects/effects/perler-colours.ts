/*!
 * Fuse bead colours: community-measured colours of solid fuse beads, the colour values only.
 *
 * From maxcleme/beadcolors (https://github.com/maxcleme/beadcolors), used under its MIT licence:
 *
 * MIT License
 *
 * Copyright (c) 2020 maxcleme
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
 * documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
 * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
 * permit persons to whom the Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or substantial portions of
 * the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
 * WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 * OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 *
 * The table's colour names are brand names and are left out: the tool never shows them (image-effects ticket 12).
 */

import type { Rgb } from "../engine/colour";

/** The bead colours, sRGB bytes, in the table's order. */
export const BEAD_COLOURS: readonly Rgb[] = [
  [234, 239, 238], [225, 226, 187], [231, 206, 62], [235, 123, 49], [176, 53, 60], [216, 114, 154],
  [104, 75, 134], [14, 80, 146], [39, 140, 201], [0, 123, 78], [24, 199, 177], [103, 76, 68],
  [144, 148, 151], [50, 50, 52], [153, 80, 67], [147, 104, 72], [233, 191, 185], [197, 172, 144],
  [224, 66, 132], [74, 156, 207], [109, 204, 148], [147, 127, 191], [233, 226, 144], [251, 177, 70],
  [150, 209, 212], [221, 89, 91], [167, 93, 157], [105, 184, 69], [0, 152, 197], [249, 146, 151],
  [102, 131, 183], [225, 188, 206], [77, 171, 100], [212, 84, 150], [152, 56, 100], [218, 153, 100],
  [0, 145, 136], [88, 92, 97], [133, 168, 227], [132, 57, 71], [187, 201, 56], [229, 190, 158],
  [48, 85, 69], [179, 186, 184], [175, 159, 206], [0, 143, 83], [0, 101, 177], [47, 60, 85],
  [169, 205, 213], [242, 175, 183], [225, 116, 122], [201, 163, 133], [148, 161, 157], [79, 89, 90],
  [222, 218, 206], [177, 98, 142], [209, 67, 55], [217, 89, 58], [245, 161, 104], [216, 228, 124],
  [147, 176, 189], [74, 192, 216], [0, 164, 172], [4, 127, 138], [127, 151, 26], [105, 110, 49],
  [157, 43, 58], [179, 238, 213], [163, 222, 111], [244, 121, 176], [80, 59, 156], [210, 93, 114],
  [78, 86, 163], [253, 89, 24], [0, 93, 87], [111, 50, 85], [218, 140, 44], [126, 84, 70],
  [140, 140, 167], [94, 109, 123], [76, 99, 136], [154, 169, 142], [239, 183, 155], [202, 59, 101],
  [203, 89, 185], [113, 72, 117], [200, 200, 92], [152, 140, 140], [20, 49, 59], [57, 41, 40],
  [198, 133, 177], [108, 200, 173], [205, 183, 195], [246, 202, 105], [0, 144, 172], [248, 199, 201],
  [222, 186, 11], [246, 217, 1], [190, 212, 166], [200, 182, 147], [255, 154, 139],
];

/** The starter kit: the first 27, the classic jar colours. */
export const KIT = 27;
