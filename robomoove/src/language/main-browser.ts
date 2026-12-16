import { EmptyFileSystem } from 'langium';
import { URI } from 'langium';
import { startLanguageServer } from 'langium/lsp';
import { BrowserMessageReader, BrowserMessageWriter, createConnection } from 'vscode-languageserver/browser.js';
import type { Program } from './generated/ast.js';
import { isProgram } from './generated/ast.js';
import { createRoboMooveServices } from './robo-moove-module.js';
import { interpret } from '../semantics/interpreter.js';

declare const self: DedicatedWorkerGlobalScope;

const messageReader = new BrowserMessageReader(self);
const messageWriter = new BrowserMessageWriter(self);

const connection = createConnection(messageReader, messageWriter);

const { shared } = createRoboMooveServices({ connection, ...EmptyFileSystem });

async function validateDocument(uri: string): Promise<Program | undefined> {
    const document = shared.workspace.LangiumDocuments.getDocument(URI.parse(uri));
    if (!document) {
        connection.sendNotification('custom/validation', {
            valid: false,
            errors: [`No open document found for '${uri}'.`]
        });
        return undefined;
    }

    await shared.workspace.DocumentBuilder.build([document], { validation: true });

    const errors = [
        ...document.parseResult.parserErrors.map(error => error.message),
        ...(document.diagnostics ?? [])
            .filter(diagnostic => diagnostic.severity === 1)
            .map(diagnostic => diagnostic.message)
    ];
    const model = document.parseResult.value;
    if (!isProgram(model)) {
        errors.push('The document does not contain a valid RoboMoove program.');
    }

    connection.sendNotification('custom/validation', { valid: errors.length === 0, errors });
    return errors.length === 0 && isProgram(model) ? model : undefined;
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

connection.onNotification('custom/parseAndValidate', async (uri: string) => {
    try {
        await validateDocument(uri);
    } catch (error) {
        connection.sendNotification('custom/runtimeError', errorMessage(error));
    }
});

connection.onNotification('custom/execute', async (uri: string) => {
    try {
        const model = await validateDocument(uri);
        if (model) {
            const result = interpret(model);
            connection.sendNotification('custom/simulation', result);
        }
    } catch (error) {
        connection.sendNotification('custom/runtimeError', errorMessage(error));
    }
});

startLanguageServer(shared);
