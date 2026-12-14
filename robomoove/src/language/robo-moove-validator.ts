import type { ValidationAcceptor, ValidationChecks } from 'langium';
import type { RoboMooveAstType, FunctionDef, CallFunction } from './generated/ast.js';
import type { RoboMooveServices } from './robo-moove-module.js';

export function registerValidationChecks(services: RoboMooveServices) {
    const registry = services.validation.ValidationRegistry;
    const validator = services.validation.RoboMooveValidator;
    const checks: ValidationChecks<RoboMooveAstType> = {
        FunctionDef: validator.checkFunctionName,
        CallFunction: validator.checkArgumentCount
    };
    registry.register(checks, validator);
}

export class RoboMooveValidator {
    checkFunctionName(fn: FunctionDef, accept: ValidationAcceptor): void {
        const first = fn.name.charAt(0);
        if (first !== first.toLowerCase()) {
            accept('warning', 'Function name should start with a lowercase letter.', { node: fn, property: 'name' });
        }
    }

    checkArgumentCount(call: CallFunction, accept: ValidationAcceptor): void {
        const fn = call.function.ref;
        if (fn && fn.functionParameter.length !== call.args.length) {
            accept('error',
                `${fn.name} expects ${fn.functionParameter.length} argument(s), got ${call.args.length}.`,
                { node: call, property: 'args' });
        }
    }
}