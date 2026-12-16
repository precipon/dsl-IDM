import type { Vector } from "../simulator/utils.js";
import type { Ray as SimulatorRay } from "../simulator/utils.js";
import type { Robot as DisplayRobot } from "./robot.js";

export interface DisplayEntity {
    show(): void;
    intersect?(ray: SimulatorRay): Vector[];
}

export interface VectorData {
    x: number;
    y: number;
}

export interface TimestampData {
    time: number;
    pos: VectorData;
    size: VectorData;
    rad: number;
    speed: number;
}

export interface SceneData {
    size: VectorData;
    entities: Array<{
        type: string;
        pos: VectorData;
        size: VectorData;
    }>;
    robot: {
        pos: VectorData;
        size: VectorData;
        rad: number;
        speed: number;
    };
    time: number;
    timestamps: TimestampData[];
}

export interface SimulationData {
    scene: SceneData;
    truncated: boolean;
}

export type CustomWindow = typeof window & {
    entities: DisplayEntity[];
    time: number;
    lastTimestamp: number;
    scene: SceneData | undefined;
    p5robot: DisplayRobot;
    setup: () => void;
    resetSimulation: () => void;
    hello: () => void;
    execute: () => void;
};