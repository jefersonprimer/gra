import type { Vec2 } from '../../engine/core/Types';

export type GpsRoadCategory = 'highway' | 'arterial' | 'local' | 'service' | 'grid';

export interface GpsNode {
  id: string;
  x: number;
  y: number;
  componentId: number;
  edges: GpsDirectedEdge[];
}

export interface GpsDirectedEdge {
  id: string;
  fromId: string;
  toId: string;
  length: number;
  /** Routing cost multiplier (< 1 favors highways/arterials, > 1 discourages service alleys). */
  costFactor: number;
  oneway: boolean;
  /** True when traversing against a oneway street (only used as last-resort on-foot fallback). */
  isReverseOneway: boolean;
  streetName: string | null;
  category: GpsRoadCategory;
  widthPixels: number;
}

export interface GpsUndirectedSegment {
  id: string;
  uId: string;
  vId: string;
  ux: number;
  uy: number;
  vx: number;
  vy: number;
  length: number;
  forwardEdge: GpsDirectedEdge | null;
  backwardEdge: GpsDirectedEdge | null;
  streetName: string | null;
  category: GpsRoadCategory;
  componentId: number;
}

export interface GpsRoadProjection {
  segment: GpsUndirectedSegment;
  projX: number;
  projY: number;
  t: number;
  distSq: number;
  dist: number;
  streetName: string | null;
}

export interface GpsRoutingOptions {
  respectOneway: boolean;
  allowReverseOnewayFallback?: boolean;
  /** Penalty multiplier when walking/forcing against one-way only in unreachable fallback. */
  reverseOnewayPenalty?: number;
}

export interface GpsWaypoint {
  x: number;
  y: number;
  snappedX: number;
  snappedY: number;
  streetName: string | null;
  label: string | null;
  createdAt: number;
}

export interface GpsPathResult {
  reachable: boolean;
  points: Vec2[];
  totalDistancePx: number;
  streetNames: Array<string | null>;
  usedReverseFallback: boolean;
}

export interface GpsHudSnapshot {
  active: boolean;
  reachable: boolean;
  arrived: boolean;
  offRoute: boolean;
  waypoint: GpsWaypoint | null;
  routePoints: Vec2[];
  remainingDistanceM: number;
  currentStreetName: string | null;
  destinationStreetName: string | null;
  nextInstruction: string | null;
  directionAngle: number | null;
}
