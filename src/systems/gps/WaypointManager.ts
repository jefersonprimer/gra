import type { GpsRoadGraph } from './GpsRoadGraph';
import type { GpsWaypoint } from './GpsTypes';

/**
 * Manages the player's active GPS destination pin, clamping coordinates to the map bounds
 * and snapping/associating the clicked location to the nearest street in the road graph.
 */
export class WaypointManager {
  private waypoint: GpsWaypoint | null = null;
  private readonly mapWidth: number;
  private readonly mapHeight: number;
  private readonly graph: GpsRoadGraph;

  constructor(mapWidth: number, mapHeight: number, graph: GpsRoadGraph) {
    this.mapWidth = mapWidth;
    this.mapHeight = mapHeight;
    this.graph = graph;
  }

  setWaypoint(worldX: number, worldY: number, label?: string | null): GpsWaypoint {
    const x = Math.max(12, Math.min(this.mapWidth - 12, Math.round(worldX * 10) / 10));
    const y = Math.max(12, Math.min(this.mapHeight - 12, Math.round(worldY * 10) / 10));
    const proj = this.graph.projectPointToNearestEdge(x, y, true);

    this.waypoint = {
      x,
      y,
      snappedX: proj ? proj.projX : x,
      snappedY: proj ? proj.projY : y,
      streetName: proj?.streetName ?? null,
      label: label ?? null,
      createdAt: Date.now(),
    };
    return this.waypoint;
  }

  clearWaypoint(): void {
    this.waypoint = null;
  }

  getWaypoint(): GpsWaypoint | null {
    return this.waypoint;
  }

  hasWaypoint(): boolean {
    return this.waypoint !== null;
  }
}
