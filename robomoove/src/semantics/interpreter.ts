import type {
    Assignment,
    BinaryExpression,
    CallFunction,
    Condition,
    Declaration,
    Expression,
    FunctionDef,
    Loop,
    Movement,
    Program,
    Rotation,
    SetSpeed,
    Statement,
    Units,
    Variable
} from '../language/generated/ast.js';
import { Timestamp } from '../web/simulator/entities.js';
import { BaseScene } from '../web/simulator/scene.js';
import type { Vector } from '../web/simulator/utils.js';
import type { SceneData, TimestampData, VectorData } from '../web/lib/utils.js';

type RuntimeValue = number | boolean | undefined;
type ExecutionResult = { returned: false } | { returned: true; value: RuntimeValue };

const NO_RETURN: ExecutionResult = { returned: false };
const DISTANCE_TO_MM: Record<'mm' | 'cm' | 'm', number> = {
    mm: 1,
    cm: 10,
    m: 1000
};
const DEFAULT_MAX_INSTRUCTIONS = 5000;
const DEFAULT_MAX_CALL_DEPTH = 256;
const ROTATION_SPEED_DEGREES_PER_SECOND = 90;

export interface InterpreterOptions {
    maxInstructions?: number;
    maxCallDepth?: number;
}

export interface SimulationResult {
    scene: SceneData;
    truncated: boolean;
}

export class InterpreterRuntimeError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'InterpreterRuntimeError';
    }
}

class ExecutionLimitReached extends Error {}

export function interpret(program: Program, options: InterpreterOptions = {}): SimulationResult {
    const interpreter = new RoboMooveInterpreter(program, options);
    return interpreter.run();
}

class RoboMooveInterpreter {
    private readonly scene = new BaseScene();
    private readonly frames: Map<Variable, RuntimeValue>[] = [];
    private readonly maxInstructions: number;
    private readonly maxCallDepth: number;
    private instructionCount = 0;
    private callDepth = 0;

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

    run(): SimulationResult {
        const entry = this.program.function.find(fn => fn.name === 'entry');
        if (!entry) {
            throw new InterpreterRuntimeError('The program does not define an entry function.');
        }

        let truncated = false;
        try {
            this.executeFunction(entry, []);
        } catch (error) {
            if (error instanceof ExecutionLimitReached) {
                truncated = true;
            } else {
                throw error;
            }
        }

        return { scene: serializeScene(this.scene), truncated };
    }

    private executeFunction(fn: FunctionDef, args: RuntimeValue[]): RuntimeValue {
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

    private executeStatements(statements: Statement[]): ExecutionResult {
        for (const statement of statements) {
            this.consumeInstruction();
            const result = this.executeStatement(statement);
            if (result.returned) {
                return result;
            }
        }
        return NO_RETURN;
    }

    private executeStatement(statement: Statement): ExecutionResult {
        switch (statement.$type) {
            case 'Assignment':
                this.executeAssignment(statement);
                return NO_RETURN;
            case 'CallFunction':
                this.evaluateCall(statement);
                return NO_RETURN;
            case 'Condition':
                return this.executeCondition(statement);
            case 'Declaration':
                this.executeDeclaration(statement);
                return NO_RETURN;
            case 'Loop':
                return this.executeLoop(statement);
            case 'Movement':
                this.executeMovement(statement);
                return NO_RETURN;
            case 'Return':
                return { returned: true, value: this.evaluate(statement.returnValue) };
            case 'Rotation':
                this.executeRotation(statement);
                return NO_RETURN;
            case 'SetSpeed':
                this.executeSetSpeed(statement);
                return NO_RETURN;
            default:
                return assertNever(statement);
        }
    }

    private executeAssignment(assignment: Assignment): void {
        const variable = this.resolveReference(assignment.variable.ref, 'assignment target');
        const value = this.evaluate(assignment.expression);
        this.assertValueType(value, variable.type, `variable '${variable.name}'`);
        for (let index = this.frames.length - 1; index >= 0; index--) {
            if (this.frames[index].has(variable)) {
                this.frames[index].set(variable, value);
                return;
            }
        }
        throw new InterpreterRuntimeError(`Variable '${variable.name}' is not initialized.`);
    }

    private executeDeclaration(declaration: Declaration): void {
        const value = this.evaluate(declaration.expression, declaration.unit);
        this.assertValueType(value, declaration.type, `variable '${declaration.name}'`);
        const frame = this.frames[this.frames.length - 1];
        if (!frame) {
            throw new InterpreterRuntimeError('A variable declaration was evaluated outside a function.');
        }
        frame.set(declaration, value);
    }

    private executeCondition(condition: Condition): ExecutionResult {
        const value = this.evaluate(condition.conditionExpression);
        if (typeof value !== 'boolean') {
            throw new InterpreterRuntimeError('The condition of an if statement must be boolean.');
        }
        if (value) {
            return this.executeStatements(condition.statements);
        }
        return NO_RETURN;
    }

    private executeLoop(loop: Loop): ExecutionResult {
        const initialValue = this.evaluate(loop.loopExpression);
        if (typeof initialValue === 'boolean') {
            let shouldContinue = initialValue;
            while (shouldContinue) {
                this.consumeInstruction();
                const result = this.executeStatements(loop.statements);
                if (result.returned) {
                    return result;
                }
                shouldContinue = this.evaluateLoopCondition(loop);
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

    private evaluateLoopCondition(loop: Loop): boolean {
        const value = this.evaluate(loop.loopExpression);
        if (typeof value !== 'boolean') {
            throw new InterpreterRuntimeError('A boolean loop condition must remain boolean.');
        }
        return value;
    }

    private executeMovement(movement: Movement): void {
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
    }

    private executeRotation(rotation: Rotation): void {
        const angle = this.requireNumber(this.evaluate(rotation.rotationAngle), 'rotation angle');
        const signedAngle = rotation.rotationDirection === 'Clock' ? angle : -angle;
        this.scene.robot.turn(signedAngle);
        this.advanceTime(Math.abs(angle) / ROTATION_SPEED_DEGREES_PER_SECOND * 1000);
    }

    private executeSetSpeed(statement: SetSpeed): void {
        const unit = statement.unit ?? 'mm';
        const speed = this.requireNumber(this.evaluate(statement.speed, unit), 'robot speed')
            * this.distanceScale(unit);
        if (speed <= 0) {
            throw new InterpreterRuntimeError('Robot speed must be greater than zero.');
        }
        this.scene.robot.speed = speed;
    }

    private evaluate(expression: Expression, sensorUnit?: Units): RuntimeValue {
        switch (expression.$type) {
            case 'BooleanLiteral':
                return expression.bool;
            case 'IntegerLiteral':
                return expression.integer;
            case 'ReferenceVariable':
                return this.readVariable(this.resolveReference(expression.variable.ref, 'variable reference'));
            case 'Distance':
                return this.readDistance(sensorUnit);
            case 'Timestamp':
                return this.readTimestamp(sensorUnit);
            case 'MonoExpression':
                return this.evaluateUnary(expression.unop, this.evaluate(expression.monoArg, sensorUnit));
            case 'BinaryExpression':
                return this.evaluateBinary(expression, sensorUnit);
            case 'CallFunction':
                return this.evaluateCall(expression);
            default:
                return assertNever(expression);
        }
    }

    private evaluateUnary(operator: '-' | '!', value: RuntimeValue): RuntimeValue {
        if (operator === '-') {
            return -this.requireNumber(value, 'unary minus operand');
        }
        if (typeof value !== 'boolean') {
            throw new InterpreterRuntimeError('The operand of ! must be boolean.');
        }
        return !value;
    }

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

    private evaluateCall(call: CallFunction): RuntimeValue {
        const fn = this.resolveReference(call.function.ref, 'function call');
        const args = call.args.map(argument => this.evaluate(argument));
        return this.executeFunction(fn, args);
    }

    private readVariable(variable: Variable): RuntimeValue {
        for (let index = this.frames.length - 1; index >= 0; index--) {
            if (this.frames[index].has(variable)) {
                return this.frames[index].get(variable);
            }
        }
        throw new InterpreterRuntimeError(`Variable '${variable.name}' is not initialized.`);
    }

    private readDistance(unit?: Units): number {
        const intersection = this.scene.robot.getRay().intersect(this.scene.entities);
        const distance = intersection
            ? intersection.minus(this.scene.robot.pos).norm()
            : Number.POSITIVE_INFINITY;
        return distance / this.distanceScale(unit ?? 'mm');
    }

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

    private distanceScale(unit: Units): number {
        if (unit === 's' || unit === 'min') {
            throw new InterpreterRuntimeError(`Time unit '${unit}' cannot be used for a distance.`);
        }
        return DISTANCE_TO_MM[unit];
    }

    private advanceTime(duration: number): void {
        if (duration <= 0) {
            return;
        }
        this.scene.time += duration;
        this.scene.timestamps.push(new Timestamp(this.scene.time, this.scene.robot));
    }

    private requireNumber(value: RuntimeValue, description: string): number {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
            throw new InterpreterRuntimeError(`Expected a finite number for ${description}.`);
        }
        return value;
    }

    private requireBoolean(value: RuntimeValue, description: string): boolean {
        if (typeof value !== 'boolean') {
            throw new InterpreterRuntimeError(`Expected a boolean for ${description}.`);
        }
        return value;
    }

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

    private resolveReference<T>(reference: T | undefined, description: string): T {
        if (!reference) {
            throw new InterpreterRuntimeError(`Unable to resolve ${description}.`);
        }
        return reference;
    }

    private consumeInstruction(): void {
        if (this.instructionCount >= this.maxInstructions) {
            throw new ExecutionLimitReached();
        }
        this.instructionCount++;
    }
}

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

function assertNever(value: never): never {
    throw new InterpreterRuntimeError(`Unsupported syntax node: ${JSON.stringify(value)}.`);
}
