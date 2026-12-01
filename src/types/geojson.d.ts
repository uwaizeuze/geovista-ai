declare namespace GeoJSON {
  export type Position = number[];
  export interface Point {
    type: "Point";
    coordinates: [number, number] | number[];
  }
  export interface LineString {
    type: "LineString";
    coordinates: Array<[number, number] | number[]>;
  }
  export interface Polygon {
    type: "Polygon";
    coordinates: Array<Array<[number, number] | number[]>>;
  }
  export type Geometry = Point | LineString | Polygon;
  export interface Feature<G extends Geometry = Geometry, P = Record<string, unknown>> {
    type: "Feature";
    geometry: G;
    properties: P | null;
  }
  export interface FeatureCollection<G extends Geometry = Geometry, P = Record<string, unknown>> {
    type: "FeatureCollection";
    features: Array<Feature<G, P>>;
  }
}
