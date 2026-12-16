import { beforeAll, describe, expect, test } from 'vitest';
import { EmptyFileSystem } from 'langium';
import { parseHelper } from 'langium/test';
import type { Program } from '../../src/language/generated/ast.js';
import { createRoboMooveServices } from '../../src/language/robo-moove-module.js';

let parse: ReturnType<typeof parseHelper<Program>>;

beforeAll(() => {
    const services = createRoboMooveServices(EmptyFileSystem);
    parse = parseHelper<Program>(services.RoboMoove);
});

describe('Entry function validation', () => {
    test('accepts a program that defines entry', async () => {
        const document = await parse('let void entry () {}', { validation: true });

        expect(document.diagnostics).toHaveLength(0);
    });

    test('reports an error when entry is missing', async () => {
        const document = await parse('let void main () {}', { validation: true });

        expect(document.diagnostics?.map(diagnostic => diagnostic.message)).toContain(
            'Program must define a function named "entry".'
        );
    });
});
