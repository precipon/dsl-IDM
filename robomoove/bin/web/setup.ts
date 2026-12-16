import { MonacoLanguageClient } from 'monaco-languageclient';
import type { CustomWindow, SimulationData, SceneData } from './lib/utils.js';
import { Wall } from './lib/wall.js';
import { Block } from './lib/block.js';
import { Robot } from './lib/robot.js';
import p5 from "./lib/sketch.js";

/**
 * Connects the editor actions to the language server and displays returned simulations.
 */
export function setup(client: MonacoLanguageClient, uri: string) {
    const win = window as CustomWindow;
    const errorModal = requireElement<HTMLElement>('errorModal');
    const validModal = requireElement<HTMLElement>('validModal');
    const errorBody = errorModal.querySelector('.modal-body');
    const closeButtons = document.querySelectorAll<HTMLElement>('.modal .close');

    closeButtons.forEach(button => {
        button.onclick = () => {
            errorModal.style.display = 'none';
            validModal.style.display = 'none';
        };
    });

    window.addEventListener('click', event => {
        if (event.target === errorModal || event.target === validModal) {
            errorModal.style.display = 'none';
            validModal.style.display = 'none';
        }
    });

    client.onNotification('custom/validation', (result: { valid: boolean; errors: string[] }) => {
        if (result.valid) {
            validModal.style.display = 'block';
            errorModal.style.display = 'none';
        } else {
            errorModal.style.display = 'block';
            validModal.style.display = 'none';
            if (!errorBody) {
                throw new Error('The validation error modal is missing its body.');
            }
            errorBody.replaceChildren(...result.errors.map(message => {
                const paragraph = document.createElement('p');
                paragraph.textContent = message;
                return paragraph;
            }));
        }
    });

    client.onNotification('custom/simulation', (result: SimulationData) => {
        setupSimulator(result.scene);
        if (result.truncated) {
            errorModal.style.display = 'block';
            validModal.style.display = 'none';
            if (!errorBody) {
                throw new Error('The simulation message modal is missing its body.');
            }
            errorBody.textContent = 'Simulation stopped at the instruction limit; the partial result is displayed.';
        }
    });

    client.onNotification('custom/runtimeError', (message: string) => {
        errorModal.style.display = 'block';
        validModal.style.display = 'none';
        if (!errorBody) {
            throw new Error('The runtime error modal is missing its body.');
        }
        errorBody.textContent = message;
    });

    win.hello = () => client.sendNotification('custom/parseAndValidate', uri);
    win.execute = () => client.sendNotification('custom/execute', uri);

    function setupSimulator(scene: SceneData) {
        const wideSide = Math.max(scene.size.x, scene.size.y);
        const factor = 1000 / wideSide;

        win.scene = scene;
        win.entities = [];
        win.time = 0;
        win.lastTimestamp = 0;

        scene.entities.forEach((entity) => {
            if (entity.type === "Wall") {
                win.entities.push(new Wall(
                    (entity.pos.x) * factor,
                    (entity.pos.y) * factor,
                    (entity.size.x) * factor,
                    (entity.size.y) * factor,
                    p5
                ));
            }
            if (entity.type === "Block") {
                win.entities.push(new Block(
                    (entity.pos.x) * factor,
                    (entity.pos.y) * factor,
                    (entity.size.x) * factor,
                    (entity.size.y) * factor,
                    p5
                ));
            }
        });

        win.p5robot = new Robot(
            factor,
            scene.robot.pos.x,
            scene.robot.pos.y,
            scene.robot.size.x * factor,
            scene.robot.size.y * factor,
            scene.robot.rad,
            p5
        );
    }

    function requireElement<T extends HTMLElement>(id: string): T {
        const element = document.getElementById(id);
        if (!element) {
            throw new Error(`Missing required page element: #${id}`);
        }
        return element as T;
    }
}