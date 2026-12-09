// Drafts of effects drawn pixel by pixel with marks finer than a draft's pixels (engraved lines, gouges, fine dots).
// Such an effect writes what one pixel of the full render shows as a GLSL function of the pixel's place there; this
// main() averages the full render's pixels a drawn pixel stands for: one at full size, four in a half-size draft. A
// draft is then the full render made smaller (effects.test.ts), at the full render's cost on the GPU.

/**
 * GLSL for main(): `shade`, a function `vec3 shade(vec2 at)` declared above it, read at every pixel of the full
 * render the drawn pixel covers and averaged. `at` is the pixel's index in the full render (its centre at
 * index + 0.5), so the effect lays everything out in the full render's pixels and keeps its edges a pixel soft there.
 * The shader declares `uniform vec2 u_full`, the full render's size.
 */
export const averagedMain = (shade: string) => `
void main() {
  vec2 k = u_full / u_size;
  ivec2 n = ivec2(ceil(k - 0.001));
  vec3 sum = vec3(0.0);
  for (int j = 0; j < n.y; j++) for (int i = 0; i < n.x; i++) sum += ${shade}((floor(gl_FragCoord.xy) + (vec2(i, j) + 0.5) / vec2(n)) * k - 0.5);
  o_col = vec4(sum / float(n.x * n.y), 1.0);
}`;
