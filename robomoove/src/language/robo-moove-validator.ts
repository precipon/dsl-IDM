import type { ValidationAcceptor, ValidationChecks } from 'langium';
import type { RoboMooveAstType, Person } from './generated/ast.js';
import type { RoboMooveServices } from './robo-moove-module.js';

/**
 * Register custom validation checks.
 */
export function registerValidationChecks(services: RoboMooveServices) {
    const registry = services.validation.ValidationRegistry;
    const validator = services.validation.RoboMooveValidator;
    const checks: ValidationChecks<RoboMooveAstType> = {
        Person: validator.checkPersonStartsWithCapital
    };
    registry.register(checks, validator);
}

/**
 * Implementation of custom validations.
 */
export class RoboMooveValidator {

    checkPersonStartsWithCapital(person: Person, accept: ValidationAcceptor): void {
        if (person.name) {
            const firstChar = person.name.substring(0, 1);
            if (firstChar.toUpperCase() !== firstChar) {
                accept('warning', 'Person name should start with a capital.', { node: person, property: 'name' });
            }
        }
    }

}
