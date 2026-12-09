import Camera from "./camera.mjs";

export interface DebugDrawOptions {
    pixelToMeters?: number;
    autoHD?: boolean;
    maxDebugDrawCommands?: number;
    debugMemory?: boolean;
}

export interface Point {
    x: number;
    y: number;
}

export interface Transform {
    p: Point;
    q: { c: number; s: number };
}

export interface Color {
    r: number;
    g: number;
    b: number;
}

/** b2DebugDraw boolean options that can be toggled with SetFlags */
export type DebugDrawFlag =
    | 'drawShapes'
    | 'drawJoints'
    | 'drawJointExtras'
    | 'drawBounds'
    | 'drawMass'
    | 'drawBodyNames'
    | 'drawContacts'
    | 'drawAnchorA'
    | 'drawChainNormals'
    | 'drawGraphColors'
    | 'drawContactFeatures'
    | 'drawContactNormals'
    | 'drawContactForces'
    | 'drawFrictionForces'
    | 'drawIslands'
    | 'drawParticles';

export default class DebugDrawRenderer {
    Module: any;
    ctx: CanvasRenderingContext2D;
    baseScale: number;
    /** canvas offset for absolute world coordinates */
    offset: Point;
    /** Box2D's draw commands are relative to this origin (the camera center), for large world precision */
    origin: Point;
    /** canvas offset for the origin relative draw commands */
    commandOffset: Point;
    activeOffset: Point;
    autoHD: boolean;
    dpr: number;
    finalScale: number;
    debugDrawCommandBuffer: any;
    colorCache: Record<number, Record<number, string>>;
    debugMemory: boolean;
    /** number of particles drawn in the last frame */
    drawnParticleCount: number;

    constructor(Module: any, context: CanvasRenderingContext2D, options?: DebugDrawOptions);
    initializeColorCache(alpha?: number): Record<number, string>;
    prepareCanvas(relative?: boolean): void;
    restoreCanvas(): void;
    processCommands(ptr: number, size: number, stride: number): void;
    /** Draws the particles of the last b2World_Draw (one fill per color bucket). */
    processParticles(): void;
    /** Draws particles [start, start + count) of the frame's particle position and color views. */
    drawParticles(positions: Float32Array, colors: Uint8Array, start: number, count: number, radius: number): void;
    drawPolygon(cmd: any): void;
    drawSolidPolygon(cmd: any): void;
    drawCircle(cmd: any): void;
    drawSolidCircle(cmd: any): void;
    drawSolidCapsule(cmd: any): void;
    drawLine(cmd: any): void;
    drawTransform(cmd: any): void;
    drawPoint(cmd: any): void;
    drawString(cmd: any): void;
    drawMemoryUsage(): void;
    colorToHTML(color: number, alpha?: number): string;
    transformPoint(xf: Transform, v: Point): Point;
    SetFlags(flags: Partial<Record<DebugDrawFlag, boolean>>): void;
    Draw(worldId: any, camera?: Camera): void;
}
