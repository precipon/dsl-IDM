import { beforeAll, describe, expect, test } from 'vitest';
import { EmptyFileSystem } from 'langium';
import { parseHelper } from 'langium/test';
import { readFile } from 'node:fs/promises';
import type { Program } from '../../src/language/generated/ast.js';
import { createRoboMooveServices } from '../../src/language/robo-moove-module.js';
import { interpret } from '../../src/semantics/interpreter.js';

let parse: ReturnType<typeof parseHelper<Program>>;

beforeAll(() => {
    const services = createRoboMooveServices(EmptyFileSystem);
    parse = parseHelper<Program>(services.RoboMoove);
});

async function parseProgram(source: string): Promise<Program> {
    const document = await parse(source, { validation: true });
    expect(document.parseResult.parserErrors).toHaveLength(0);
    expect(document.diagnostics?.filter(diagnostic => diagnostic.severity === 1)).toHaveLength(0);
    const program = document.parseResult.value;
    if (!program) {
        throw new Error('Expected the source to produce a program AST.');
    }
    return program;
}

describe('RoboMoove interpreter', () => {
    test('evaluates function returns and records movement timestamps in milliseconds', async () => {
        const program = await parseProgram(`
            let number twice(number value) {
                if value > 0 {
                    return value * 2
                }
                return 0
            }
            let void entry() {
                setSpeed(100 in mm)
                Forward twice(5) in cm
            }
        `);

        const result = interpret(program);

        expect(result.truncated).toBe(false);
        expect(result.scene.robot.pos.x).toBe(5100);
        expect(result.scene.robot.pos.y).toBe(5000);
        expect(result.scene.time).toBe(1000);
        expect(result.scene.timestamps.map(timestamp => timestamp.time)).toEqual([0, 1000]);
        expect(() => JSON.stringify(result)).not.toThrow();
    });

    test('reevaluates boolean loop conditions after each iteration', async () => {
        const program = await parseProgram(`
            let void entry() {
                setSpeed(100 in mm)
                var number count = 0
                loop count < 3 {
                    Forward 10 in mm
                    count = count + 1
                }
            }
        `);

        const result = interpret(program);

        expect(result.truncated).toBe(false);
        expect(result.scene.robot.pos.x).toBe(5030);
        expect(result.scene.time).toBe(300);
        expect(result.scene.timestamps).toHaveLength(4);
    });

    test('reads forward distance in the requested unit', async () => {
        const program = await parseProgram(`
            let void entry() {
                var number distance = getDistance() in cm
                if distance == 500 {
                    Forward 10 in cm
                }
            }
        `);

        const result = interpret(program);

        expect(result.scene.robot.pos.x).toBe(5100);
    });

    test('returns a partial scene instead of hanging on a true loop', async () => {
        const program = await parseProgram(`
            let void entry() {
                setSpeed(100 in mm)
                loop true {
                    Forward 1 in mm
                }
            }
        `);

        const result = interpret(program, { maxInstructions: 4 });

        expect(result.truncated).toBe(true);
        expect(result.scene.robot.pos.x).toBe(5001);
        expect(result.scene.timestamps).toHaveLength(2);
    });

    test('executes the square example and returns a bounded partial simulation', async () => {
        const source = await readFile(new URL('../../example/square.rob', import.meta.url), 'utf-8');
        const program = await parseProgram(source);

        const result = interpret(program, { maxInstructions: 100 });

        expect(result.truncated).toBe(true);
        expect(result.scene.timestamps.length).toBeGreaterThan(1);
        expect(() => JSON.stringify(result)).not.toThrow();
    });

    test('executes the circle example and returns to its starting position', async () => {
        const source = await readFile(new URL('../../example/circle.rob', import.meta.url), 'utf-8');
        const program = await parseProgram(source);

        const result = interpret(program);

        expect(result.truncated).toBe(false);
        expect(result.scene.timestamps).toHaveLength(73);
        expect(result.scene.robot.pos.x).toBeCloseTo(5000, 8);
        expect(result.scene.robot.pos.y).toBeCloseTo(5000, 8);
    });
});
