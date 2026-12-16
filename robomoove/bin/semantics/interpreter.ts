import type {
    BinaryExpression,
    CallFunction,
    Expression,
    FunctionDef,
    Program,
    Statement,
    Units,
    Variable
} from '../language/generated/ast.js';
import type {
    Assignment as VisitorAssignment,
    BinaryExpression as VisitorBinaryExpression,
    BooleanLiteral as VisitorBooleanLiteral,
    CallFunction as VisitorCallFunction,
    Condition as VisitorCondition,
    Declaration as VisitorDeclaration,
    Distance as VisitorDistance,
    FunctionDef as VisitorFunctionDef,
    IntegerLiteral as VisitorIntegerLiteral,
    Loop as VisitorLoop,
    MonoExpression as VisitorMonoExpression,
    Movement as VisitorMovement,
    Parameter as VisitorParameter,
    Program as VisitorProgram,
    ReferenceVariable as VisitorReferenceVariable,
    Return as VisitorReturn,
    Rotation as VisitorRotation,
    SetSpeed as VisitorSetSpeed,
    Timestamp as VisitorTimestamp,
    Variable as VisitorVariable,
    RoboMooveVisitor
} from './robo-moove-visitor.js';
import { Timestamp } from '../web/simulator/entities.js';
import { BaseScene } from '../web/simulator/scene.js';
import type { Vector } from '../web/simulator/utils.js';
import type { SceneData, TimestampData, VectorData } from '../web/lib/utils.js';

// `undefined` représente la valeur d'une fonction `void`.
type RuntimeValue = number | boolean | undefined;

// Distingue l'absence de return d'un return explicite, y compris dans une fonction void.
type ExecutionResult = { returned: false } | { returned: true; value: RuntimeValue };

const NO_RETURN: ExecutionResult = { returned: false };

// Les distances du simulateur sont stockées en millimètres.
const DISTANCE_TO_MM: Record<'mm' | 'cm' | 'm', number> = {
    mm: 1,
    cm: 10,
    m: 1000
};

// Ces limites empêchent un modèle non terminant de bloquer le serveur ou le navigateur.
const DEFAULT_MAX_INSTRUCTIONS = 5000;
const DEFAULT_MAX_CALL_DEPTH = 256;

// Le simulateur ne définit pas de vitesse angulaire; on utilise 90 degrés par seconde.
const ROTATION_SPEED_DEGREES_PER_SECOND = 90;

export interface InterpreterOptions {
    /** Nombre maximal d'instructions et d'itérations de boucle exécutées. */
    maxInstructions?: number;
    /** Profondeur maximale des appels de fonctions récursifs. */
    maxCallDepth?: number;
}

export interface SimulationResult {
    /** État final et instantanés prêts à être transmis à l'interface web. */
    scene: SceneData;
    /** Indique que la limite d'instructions a arrêté une exécution incomplète. */
    truncated: boolean;
}

/** Erreur d'exécution explicite pour une opération invalide dans le modèle. */
export class InterpreterRuntimeError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'InterpreterRuntimeError';
    }
}

// Signal de contrôle interne : seule la boucle d'exécution le convertit en résultat tronqué.
class ExecutionLimitReached extends Error {}

type AcceptingNode = {
    accept(visitor: RoboMooveVisitor): unknown;
};

function isAcceptingNode(node: object): node is AcceptingNode {
    return typeof (node as Partial<AcceptingNode>).accept === 'function';
}

function acceptVisitor<T>(node: object, visitor: RoboMooveVisitor): T {
    if (!isAcceptingNode(node)) {
        throw new InterpreterRuntimeError(
            'The AST node has no visitor accept method; ensure the Langium accept weaver is initialized.'
        );
    }
    return node.accept(visitor) as T;
}

/** Interprète le point d'entrée `entry` et retourne une scène sérialisable. */
export function interpret(program: Program, options: InterpreterOptions = {}): SimulationResult {
    const interpreter = new RoboMooveInterpreter(program, options);
    return interpreter.run();
}

class RoboMooveInterpreter implements RoboMooveVisitor {
    private readonly scene = new BaseScene();

    // Chaque appel possède son propre cadre; les clés AST évitent les collisions de noms.
    private readonly frames: Map<Variable, RuntimeValue>[] = [];
    private readonly invocationArguments: RuntimeValue[][] = [];
    private readonly sensorUnits: (Units | undefined)[] = [];
    private readonly maxInstructions: number;
    private readonly maxCallDepth: number;
    private instructionCount = 0;
    private callDepth = 0;

    /** Crée un contexte de simulation neuf pour chaque interprétation. */
    constructor(private readonly program: Program, options: InterpreterOptions) {
        this.maxInstructions = options.maxInstructions ?? DEFAULT_MAX_INSTRUCTIONS;
        this.maxCallDepth = options.maxCallDepth ?? DEFAULT_MAX_CALL_DEPTH;

        if (!Number.isInteger(this.maxInstructions) || this.maxInstructions < 1) {
            throw new RangeError('maxInstructions must be a positive integer.');
        }
        if (!Number.isInteger(this.maxCallDepth) || this.maxCallDepth < 1) {
            throw new RangeError('maxCallDepth must be a positive integer.');
        }
    }

    /** Démarre la visite sur le nœud racine du programme. */
    run(): SimulationResult {
        return acceptVisitor(this.program, this);
    }

    /** Visite le programme, lance entry et transforme une limite en résultat partiel. */
    visitProgram(program: VisitorProgram): SimulationResult {
        const entry = program.function.find(fn => fn.name === 'entry');
        if (!entry) {
            throw new InterpreterRuntimeError('The program does not define an entry function.');
        }

        let truncated = false;
        try {
            this.invokeFunction(entry, []);
        } catch (error) {
            if (error instanceof ExecutionLimitReached) {
                truncated = true;
            } else {
                throw error;
            }
        }

        return { scene: serializeScene(this.scene), truncated };
    }

    /** Passe les arguments au visiteur FunctionDef sans ajouter de paramètre à accept(). */
    private invokeFunction(fn: FunctionDef, args: RuntimeValue[]): RuntimeValue {
        this.invocationArguments.push(args);
        try {
            return acceptVisitor(fn, this);
        } finally {
            this.invocationArguments.pop();
        }
    }

    /** Crée le cadre local, exécute la fonction et propage sa valeur de retour. */
    visitFunctionDef(fn: VisitorFunctionDef): RuntimeValue {
        const args = this.invocationArguments[this.invocationArguments.length - 1] ?? [];
        if (fn.functionParameter.length !== args.length) {
            throw new InterpreterRuntimeError(
                `${fn.name} expects ${fn.functionParameter.length} argument(s), got ${args.length}.`
            );
        }
        if (this.callDepth >= this.maxCallDepth) {
            throw new InterpreterRuntimeError(`Maximum function call depth (${this.maxCallDepth}) exceeded.`);
        }

        const frame = new Map<Variable, RuntimeValue>();
        fn.functionParameter.forEach((parameter, index) => {
            this.assertValueType(args[index], parameter.type, `parameter '${parameter.name}'`);
            frame.set(parameter, args[index]);
        });

        this.frames.push(frame);
        this.callDepth++;
        try {
            const result = this.executeStatements(fn.statements);
            if (result.returned) {
                this.assertValueType(result.value, fn.returnType, `return value of '${fn.name}'`);
                return result.value;
            }
            if (fn.returnType !== 'void') {
                throw new InterpreterRuntimeError(`Function '${fn.name}' did not return a value.`);
            }
            return undefined;
        } finally {
            this.callDepth--;
            this.frames.pop();
        }
    }

    /** Exécute les instructions dans l'ordre et propage immédiatement un return. */
    private executeStatements(statements: Statement[]): ExecutionResult {
        for (const statement of statements) {
            this.consumeInstruction();
            let result: ExecutionResult;
            if (statement.$type === 'CallFunction') {
                // Un appel peut être une instruction ou une expression; sa valeur est ignorée ici.
                acceptVisitor<RuntimeValue>(statement, this);
                result = NO_RETURN;
            } else {
                result = acceptVisitor<ExecutionResult>(statement, this);
            }
            if (result.returned) {
                return result;
            }
        }
        return NO_RETURN;
    }

    /** Résout la variable liée par Langium, vérifie son type puis met à jour son cadre. */
    visitAssignment(assignment: VisitorAssignment): ExecutionResult {
        const variable = this.resolveReference(assignment.variable.ref, 'assignment target');
        const value = this.evaluate(assignment.expression);
        this.assertValueType(value, variable.type, `variable '${variable.name}'`);
        for (let index = this.frames.length - 1; index >= 0; index--) {
            if (this.frames[index].has(variable)) {
                this.frames[index].set(variable, value);
                return NO_RETURN;
            }
        }
        throw new InterpreterRuntimeError(`Variable '${variable.name}' is not initialized.`);
    }

    /** Le même nœud CallFunction sert aux appels-instructions et aux appels-expressions. */
    visitCallFunction(call: VisitorCallFunction): RuntimeValue {
        return this.evaluateCall(call);
    }

    /** N'exécute le corps conditionnel que si l'expression évaluée est vraie. */
    visitCondition(condition: VisitorCondition): ExecutionResult {
        const value = this.evaluate(condition.conditionExpression);
        if (typeof value !== 'boolean') {
            throw new InterpreterRuntimeError('The condition of an if statement must be boolean.');
        }
        return value ? this.executeStatements(condition.statements) : NO_RETURN;
    }

    /** Évalue l'initialiseur avec l'unité déclarée puis stocke la valeur dans le cadre local. */
    visitDeclaration(declaration: VisitorDeclaration): ExecutionResult {
        const value = this.evaluate(declaration.expression, declaration.unit);
        this.assertValueType(value, declaration.type, `variable '${declaration.name}'`);
        const frame = this.frames[this.frames.length - 1];
        if (!frame) {
            throw new InterpreterRuntimeError('A variable declaration was evaluated outside a function.');
        }
        frame.set(declaration, value);
        return NO_RETURN;
    }

    /** Réévalue les conditions booléennes après chaque tour; les nombres fixent le nombre de tours. */
    visitLoop(loop: VisitorLoop): ExecutionResult {
        const initialValue = this.evaluate(loop.loopExpression);
        if (typeof initialValue === 'boolean') {
            let shouldContinue = initialValue;
            while (shouldContinue) {
                this.consumeInstruction();
                const result = this.executeStatements(loop.statements);
                if (result.returned) {
                    return result;
                }
                const nextValue = this.evaluate(loop.loopExpression);
                if (typeof nextValue !== 'boolean') {
                    throw new InterpreterRuntimeError('A boolean loop condition must remain boolean.');
                }
                shouldContinue = nextValue;
            }
            return NO_RETURN;
        }
        if (typeof initialValue !== 'number' || !Number.isFinite(initialValue) || initialValue < 0) {
            throw new InterpreterRuntimeError('A loop expression must be a boolean or a non-negative number.');
        }
        for (let iteration = 0; iteration < initialValue; iteration++) {
            this.consumeInstruction();
            const result = this.executeStatements(loop.statements);
            if (result.returned) {
                return result;
            }
        }
        return NO_RETURN;
    }

    /** Convertit les distances en millimètres et horodate le déplacement. */
    visitMovement(movement: VisitorMovement): ExecutionResult {
        const unit = movement.unit ?? 'mm';
        const distance = this.requireNumber(this.evaluate(movement.movementValue, unit), 'movement distance')
            * this.distanceScale(unit);
        const absoluteDistance = Math.abs(distance);
        const duration = this.scene.robot.speed > 0
            ? absoluteDistance / this.scene.robot.speed * 1000
            : Number.POSITIVE_INFINITY;
        if (!Number.isFinite(duration)) {
            throw new InterpreterRuntimeError('The robot speed must be greater than zero before moving.');
        }

        // Dans le repère écran du simulateur, le côté gauche correspond à une valeur latérale négative.
        switch (movement.direction) {
            case 'Forward':
                this.scene.robot.move(distance);
                break;
            case 'Backward':
                this.scene.robot.move(-distance);
                break;
            case 'Left':
                this.scene.robot.side(-distance);
                break;
            case 'Right':
                this.scene.robot.side(distance);
                break;
            default:
                assertNever(movement.direction);
        }
        this.advanceTime(duration);
        return NO_RETURN;
    }

    /** Un return explicite arrête immédiatement la fonction englobante. */
    visitReturn(statement: VisitorReturn): ExecutionResult {
        return { returned: true, value: this.evaluate(statement.returnValue) };
    }

    /** Applique le sens de rotation et ajoute sa durée à la chronologie de la scène. */
    visitRotation(rotation: VisitorRotation): ExecutionResult {
        const angle = this.requireNumber(this.evaluate(rotation.rotationAngle), 'rotation angle');
        const signedAngle = rotation.rotationDirection === 'Clock' ? angle : -angle;
        this.scene.robot.turn(signedAngle);
        this.advanceTime(Math.abs(angle) / ROTATION_SPEED_DEGREES_PER_SECOND * 1000);
        return NO_RETURN;
    }

    /** Convertit la vitesse spécifiée en unité de distance par seconde, stockée en mm/s. */
    visitSetSpeed(statement: VisitorSetSpeed): ExecutionResult {
        const unit = statement.unit ?? 'mm';
        const speed = this.requireNumber(this.evaluate(statement.speed, unit), 'robot speed')
            * this.distanceScale(unit);
        if (speed <= 0) {
            throw new InterpreterRuntimeError('Robot speed must be greater than zero.');
        }
        this.scene.robot.speed = speed;
        return NO_RETURN;
    }

    visitBooleanLiteral(literal: VisitorBooleanLiteral): RuntimeValue {
        return literal.bool;
    }

    visitIntegerLiteral(literal: VisitorIntegerLiteral): RuntimeValue {
        return literal.integer;
    }

    visitReferenceVariable(reference: VisitorReferenceVariable): RuntimeValue {
        return this.readVariable(this.resolveReference(reference.variable.ref, 'variable reference'));
    }

    visitDistance(_sensor: VisitorDistance): RuntimeValue {
        return this.readDistance(this.currentSensorUnit);
    }

    visitTimestamp(_sensor: VisitorTimestamp): RuntimeValue {
        return this.readTimestamp(this.currentSensorUnit);
    }

    visitMonoExpression(expression: VisitorMonoExpression): RuntimeValue {
        return this.evaluateUnary(
            expression.unop,
            this.evaluate(expression.monoArg, this.currentSensorUnit)
        );
    }

    visitBinaryExpression(expression: VisitorBinaryExpression): RuntimeValue {
        return this.evaluateBinary(expression, this.currentSensorUnit);
    }

    /** Résout la valeur associée au nœud de variable dans les cadres actifs. */
    visitVariable(variable: VisitorVariable): RuntimeValue {
        return this.readVariable(variable);
    }

    /** Les paramètres sont enregistrés dans le même environnement que les variables locales. */
    visitParameter(parameter: VisitorParameter): RuntimeValue {
        return this.readVariable(parameter);
    }

    /** Délègue la visite récursive de l'expression au visiteur correspondant à son type. */
    private evaluate(expression: Expression, sensorUnit?: Units): RuntimeValue {
        this.sensorUnits.push(sensorUnit);
        try {
            return acceptVisitor(expression, this);
        } finally {
            this.sensorUnits.pop();
        }
    }

    private get currentSensorUnit(): Units | undefined {
        return this.sensorUnits[this.sensorUnits.length - 1];
    }

    /** Applique l'opérateur unaire après vérification de son type d'opérande. */
    private evaluateUnary(operator: '-' | '!', value: RuntimeValue): RuntimeValue {
        if (operator === '-') {
            return -this.requireNumber(value, 'unary minus operand');
        }
        if (typeof value !== 'boolean') {
            throw new InterpreterRuntimeError('The operand of ! must be boolean.');
        }
        return !value;
    }

    /** Évalue les opérateurs binaires; && et || gardent leur court-circuit habituel. */
    private evaluateBinary(expression: BinaryExpression, sensorUnit?: Units): RuntimeValue {
        const left = this.evaluate(expression.binArg1, sensorUnit);
        if (expression.binop === '&&') {
            return this.requireBoolean(left, 'left operand of &&')
                && this.requireBoolean(this.evaluate(expression.binArg2, sensorUnit), 'right operand of &&');
        }
        if (expression.binop === '||') {
            return this.requireBoolean(left, 'left operand of ||')
                || this.requireBoolean(this.evaluate(expression.binArg2, sensorUnit), 'right operand of ||');
        }

        const right = this.evaluate(expression.binArg2, sensorUnit);
        switch (expression.binop) {
            case '==':
                return left === right;
            case '!=':
                return left !== right;
            case '<':
                return this.requireComparableNumbers(left, right, expression.binop);
            case '<=':
                return this.requireComparableNumbers(left, right, expression.binop);
            case '>':
                return this.requireComparableNumbers(left, right, expression.binop);
            case '>=':
                return this.requireComparableNumbers(left, right, expression.binop);
            case '+':
                return this.requireNumber(left, 'left operand of +') + this.requireNumber(right, 'right operand of +');
            case '-':
                return this.requireNumber(left, 'left operand of -') - this.requireNumber(right, 'right operand of -');
            case '*':
                return this.requireNumber(left, 'left operand of *') * this.requireNumber(right, 'right operand of *');
            case '/': {
                const divisor = this.requireNumber(right, 'right operand of /');
                if (divisor === 0) {
                    throw new InterpreterRuntimeError('Division by zero.');
                }
                return this.requireNumber(left, 'left operand of /') / divisor;
            }
            default:
                return assertNever(expression.binop);
        }
    }

    /** Résout la fonction liée par Langium et évalue ses arguments dans l'environnement appelant. */
    private evaluateCall(call: CallFunction): RuntimeValue {
        const fn = this.resolveReference(call.function.ref, 'function call');
        const args = call.args.map(argument => this.evaluate(argument));
        return this.invokeFunction(fn, args);
    }

    /** Recherche la liaison correspondant à l'identité AST de la variable. */
    private readVariable(variable: Variable): RuntimeValue {
        for (let index = this.frames.length - 1; index >= 0; index--) {
            if (this.frames[index].has(variable)) {
                return this.frames[index].get(variable);
            }
        }
        throw new InterpreterRuntimeError(`Variable '${variable.name}' is not initialized.`);
    }

    /** Mesure le premier obstacle sur le rayon du robot et convertit le résultat dans l'unité demandée. */
    private readDistance(unit?: Units): number {
        const intersection = this.scene.robot.getRay().intersect(this.scene.entities);
        const distance = intersection
            ? intersection.minus(this.scene.robot.pos).norm()
            : Number.POSITIVE_INFINITY;
        return distance / this.distanceScale(unit ?? 'mm');
    }

    /** `scene.time` est en millisecondes; les unités s et min sont converties à la lecture. */
    private readTimestamp(unit?: Units): number {
        if (!unit) {
            return this.scene.time;
        }
        if (unit === 's') {
            return this.scene.time / 1000;
        }
        if (unit === 'min') {
            return this.scene.time / 60000;
        }
        throw new InterpreterRuntimeError(`Unit '${unit}' cannot be used with getTimestamp().`);
    }

    /** Retourne le facteur vers mm ou signale l'utilisation d'une unité temporelle pour une distance. */
    private distanceScale(unit: Units): number {
        if (unit === 's' || unit === 'min') {
            throw new InterpreterRuntimeError(`Time unit '${unit}' cannot be used for a distance.`);
        }
        return DISTANCE_TO_MM[unit];
    }

    /** N'enregistre que les étapes ayant une durée, afin d'éviter les timestamps dupliqués en lecture. */
    private advanceTime(duration: number): void {
        if (duration <= 0) {
            return;
        }
        this.scene.time += duration;
        this.scene.timestamps.push(new Timestamp(this.scene.time, this.scene.robot));
    }

    /** Valide les nombres avant les opérations et les envoie au simulateur. */
    private requireNumber(value: RuntimeValue, description: string): number {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
            throw new InterpreterRuntimeError(`Expected a finite number for ${description}.`);
        }
        return value;
    }

    /** Valide les booléens avant leur emploi comme conditions ou opérandes logiques. */
    private requireBoolean(value: RuntimeValue, description: string): boolean {
        if (typeof value !== 'boolean') {
            throw new InterpreterRuntimeError(`Expected a boolean for ${description}.`);
        }
        return value;
    }

    /** Les comparaisons d'ordre ne sont définies ici que pour des valeurs numériques. */
    private requireComparableNumbers(
        left: RuntimeValue,
        right: RuntimeValue,
        operator: '<' | '<=' | '>' | '>='
    ): boolean {
        const first = this.requireNumber(left, `left operand of ${operator}`);
        const second = this.requireNumber(right, `right operand of ${operator}`);
        switch (operator) {
            case '<':
                return first < second;
            case '<=':
                return first <= second;
            case '>':
                return first > second;
            case '>=':
                return first >= second;
        }
    }

    /** Vérifie les types des paramètres, variables et valeurs de retour à l'exécution. */
    private assertValueType(value: RuntimeValue, expected: string, context: string): void {
        if (expected === 'void') {
            if (value !== undefined) {
                throw new InterpreterRuntimeError(`Expected no value for ${context}.`);
            }
        } else if (expected === 'number') {
            this.requireNumber(value, context);
        } else if (expected === 'boolean') {
            this.requireBoolean(value, context);
        }
    }

    /** Signale les références croisées non résolues avant qu'elles ne soient utilisées. */
    private resolveReference<T>(reference: T | undefined, description: string): T {
        if (!reference) {
            throw new InterpreterRuntimeError(`Unable to resolve ${description}.`);
        }
        return reference;
    }

    /** Compte aussi chaque tour de boucle pour borner les boucles dont le corps est vide. */
    private consumeInstruction(): void {
        if (this.instructionCount >= this.maxInstructions) {
            throw new ExecutionLimitReached();
        }
        this.instructionCount++;
    }
}

/**
 * Produit une représentation sans méthodes ni références circulaires (Robot conserve sa Scene)
 * pour le transfert LSP vers le client web.
 */
function serializeScene(scene: BaseScene): SceneData {
    const vectorData = (vector: Vector): VectorData => ({ x: vector.x, y: vector.y });
    const timestamps: TimestampData[] = scene.timestamps.map(timestamp => ({
        time: timestamp.time,
        pos: vectorData(timestamp.pos),
        size: vectorData(timestamp.size),
        rad: timestamp.rad,
        speed: timestamp.speed
    }));

    return {
        size: vectorData(scene.size),
        entities: scene.entities.map(entity => ({
            type: entity.type,
            pos: vectorData(entity.pos),
            size: vectorData(entity.size)
        })),
        robot: {
            pos: vectorData(scene.robot.pos),
            size: vectorData(scene.robot.size),
            rad: scene.robot.rad,
            speed: scene.robot.speed
        },
        time: scene.time,
        timestamps
    };
}

/** Garde de compilation pour signaler toute nouvelle variante AST non interprétée. */
function assertNever(value: never): never {
    throw new InterpreterRuntimeError(`Unsupported syntax node: ${JSON.stringify(value)}.`);
}
