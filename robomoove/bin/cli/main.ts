import type { Program } from '../language/generated/ast.js';
import chalk from 'chalk';
import { Command } from 'commander';
import { RoboMooveLanguageMetaData } from '../language/generated/module.js';
import { createRoboMooveServices } from '../language/robo-moove-module.js';
import { extractAstNode } from './cli-util.js';
import { generateJavaScript } from './generator.js';
import { NodeFileSystem } from 'langium/node';
import * as url from 'node:url';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

const __dirname = url.fileURLToPath(new URL('.', import.meta.url));

const packagePath = path.resolve(__dirname, '..', '..', 'package.json');
const packageContent = await fs.readFile(packagePath, 'utf-8');

export const generateAction = async (
    fileName: string,
    opts: GenerateOptions
): Promise<void> => {
    const services = createRoboMooveServices(NodeFileSystem).RoboMoove;

    const model = await extractAstNode<Program>(fileName, services);
    console.log('\n========== ROBO MOOVE AST ==========\n');
    console.dir(model, { depth: 10, colors: true });
    console.log('\n====================================\n');
    
    const generatedFilePath = generateJavaScript(
        model,
        fileName,
        opts.destination
    );

    console.log(
        chalk.green(`JavaScript code generated successfully: ${generatedFilePath}`)
    );
};

export type GenerateOptions = {
    destination?: string;
};

export default function (): void {
    const program = new Command();

    program.version(JSON.parse(packageContent).version);

    const fileExtensions = RoboMooveLanguageMetaData.fileExtensions.join(', ');

    program
        .command('generate')
        .argument('<file>', `source file (possible file extensions: ${fileExtensions})`)
        .option('-d, --destination <dir>', 'destination directory of generating')
        .description('generates JavaScript code from a RoboMoove source file')
        .action(generateAction);

    program.parse(process.argv);
}