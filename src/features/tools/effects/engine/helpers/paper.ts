// The plain ground the Drawn effects lay their marks on.

/** Fills a target with one colour, u_paper (0..1 a channel). An effect that draws it lists it among its shaders. */
export const PAPER = `
uniform vec3 u_paper;
void main() { o_col = vec4(u_paper, 1.0); }`;
