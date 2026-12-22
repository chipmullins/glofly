// The few parts of clipper-lib (polygon overlaps, Boost license) that vision.ts uses.
declare module "clipper-lib" {
  export type IntPoint = { X: number; Y: number };
  export type Path = IntPoint[];
  export const ClipType: { ctIntersection: number; ctUnion: number; ctDifference: number };
  export const PolyType: { ptSubject: number; ptClip: number };
  export const PolyFillType: { pftEvenOdd: number; pftNonZero: number };
  export class Clipper {
    AddPaths(paths: Path[], type: number, closed: boolean): boolean;
    Execute(type: number, out: Path[], subjectFill: number, clipFill: number): boolean;
    static CleanPolygons(paths: Path[], distance: number): Path[];
  }
}
