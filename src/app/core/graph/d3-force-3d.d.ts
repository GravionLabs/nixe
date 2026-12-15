/** The part of `d3-force-3d` that the graph layout uses; the package ships no types. */
declare module "d3-force-3d" {
  export interface SimulationNode {
    index?: number;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    /** A set value holds the node there. */
    fx?: number;
    fy?: number;
    fz?: number;
  }

  export interface SimulationLink {
    source: number | SimulationNode;
    target: number | SimulationNode;
  }

  export interface Force {
    initialize?(nodes: SimulationNode[], ...args: unknown[]): void;
  }

  export interface Simulation {
    tick(iterations?: number): Simulation;
    stop(): Simulation;
    numDimensions(dimensions: number): Simulation;
    alpha(): number;
    alpha(alpha: number): Simulation;
    alphaMin(): number;
    force(name: string, force: Force | null): Simulation;
  }

  export function forceSimulation(nodes: SimulationNode[], numDimensions?: number): Simulation;
  export interface LinkForce extends Force {
    distance(distance: number): LinkForce;
  }

  export interface ManyBodyForce extends Force {
    strength(strength: number): ManyBodyForce;
  }

  export function forceLink(links: SimulationLink[]): LinkForce;
  export function forceManyBody(): ManyBodyForce;
  export type NodeValue = (node: SimulationNode, index: number) => number;
  export interface PositionForce extends Force {
    strength(strength: number | NodeValue): PositionForce;
  }
  export function forceX(x?: number | NodeValue): PositionForce;
  export function forceY(y?: number | NodeValue): PositionForce;
  export function forceZ(z?: number | NodeValue): PositionForce;
}
