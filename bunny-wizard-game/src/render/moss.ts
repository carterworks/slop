/**
 * Moss, wherever it grows. `mossLump` is the height of its cushions over a flat place, 0 to 1. `mossOf` colours it:
 * nearly black where cushions meet, and lit at the tips, where every sprig holds a drop.
 */
export const MOSS_GLSL = /* glsl */ `
float mossLump(vec2 q){
  float a=1.-texture(uNoise,q*.085).a, b=1.-texture(uNoise,q*.23+.37).a;
  return clamp(a*.62+b*.38+(texture(uNoise,q*.011).g-.5)*.4,0.,1.);
}
vec3 mossOf(float lump,float sprig,float patchy){
  vec3 deep=vec3(.02,.04,.016), tip=mix(vec3(.088,.155,.038),vec3(.185,.225,.045),smoothstep(.35,.75,patchy));
  return mix(deep,tip,clamp(lump*.75+sprig*.55-.22,0.,1.));
}
`;
