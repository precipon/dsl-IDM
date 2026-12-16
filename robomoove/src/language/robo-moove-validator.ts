// Importation des types nécessaires depuis Langium
import type { ValidationAcceptor, ValidationChecks } from 'langium';

// Importation des types du modèle AST généré automatiquement par Langium
import type { RoboMooveAstType, FunctionDef, CallFunction, Program } from './generated/ast.js';

// Importation du type représentant les services de notre langage RoboMoove
import type { RoboMooveServices } from './robo-moove-module.js';

/**
 * Fonction permettant d'enregistrer les différentes règles de validation
 * de notre langage RoboMoove auprès de Langium.
 *
 * Elle est appelée lors de l'initialisation des services du langage.
 * Nous y associons chaque type d'élément de l'AST à sa méthode de validation correspondante.
 * celles ci étant:
 * - checkFunctionName : vérifie que le nom d'une fonction commence par une lettre minuscule.
 * - checkArgumentCount : vérifie que le nombre d'arguments fournis lors d'un appel de fonction
 *   correspond au nombre de paramètres définis dans cette fonction.
 * - checkEntryFunction : vérifie que le programme définit une fonction nommée entry.
 *
 * @param services Les services du langage RoboMoove, permettant d'accéder aux fonctionnalités de Langium.
 */
export function registerValidationChecks(services: RoboMooveServices) {

    // Récupération du registre qui permet d'enregistrer les validations
    const registry = services.validation.ValidationRegistry;

    // Récupération de l'objet contenant les méthodes de validation personnalisées
    const validator = services.validation.RoboMooveValidator;

    // Association de chaque type d'élément de l'AST à sa méthode de validation.
    // La clé correspond au type d'élément et la valeur à la fonction qui le vérifie.
    const checks: ValidationChecks<RoboMooveAstType> = {

        // Lorsqu'un programme est rencontré, on vérifie qu'il définit une fonction entry.
        Program: validator.checkEntryFunction,

        // Lorsqu'une définition de fonction est rencontrée, on vérifie son nom.
        FunctionDef: validator.checkFunctionName,

        // Lorsqu'un appel de fonction est rencontré, on vérifie le nombre d'arguments.
        CallFunction: validator.checkArgumentCount
    };

    // Enregistrement des règles de validation dans Langium.
    // Langium pourra ainsi les exécuter automatiquement lors de la validation
    // d'un programme RoboMoove.
    registry.register(checks, validator);
}

/**
 * Classe contenant les différentes règles de validation personnalisées
 * du langage RoboMoove.
 */
export class RoboMooveValidator {

    /**
     * Vérifie que le programme définit une fonction nommée entry.
     *
     * @param program Le programme à vérifier.
     * @param accept Permet de signaler un problème dans le code.
     */
    checkEntryFunction(program: Program, accept: ValidationAcceptor): void {
        // Si le progamme ne contient pas de fonction nommée "entry", on signale une erreur.
        if (!program.function.some(fn => fn.name === 'entry')) {
            accept('error','Program must define a function named "entry".',{ node: program });
        }
    }

    /**
     * Vérifie que le nom d'une fonction commence par une lettre minuscule.
     *
     * @param fn La définition de la fonction à vérifier.
     * @param accept Permet de signaler un problème (warning ou error) dans le code.
     */
    checkFunctionName(fn: FunctionDef, accept: ValidationAcceptor): void {

        if (!fn.name) {
            return;
        }

        // Récupération du premier caractère du nom de la fonction.
        const first = fn.name.charAt(0);

        // Comparaison du premier caractère avec sa version en minuscule.
        // Si les deux sont différents, cela signifie que le nom commence
        // par une lettre majuscule.
        if (first !== first.toLowerCase()) {

            // Signalement d'un avertissement (warning) dans l'éditeur.
            // Le problème est associé au nom de la fonction.
            accept('warning','Function name should start with a lowercase letter.',{ node: fn, property: 'name' });
        }
    }

    /**
     * Vérifie que le nombre d'arguments fournis lors d'un appel de fonction
     * correspond au nombre de paramètres définis dans cette fonction.
     *
     * @param call L'appel de fonction à vérifier.
     * @param accept Permet de signaler une erreur dans le code.
     */
    checkArgumentCount(call: CallFunction, accept: ValidationAcceptor): void {

        // Récupération de la fonction appelée.
        // .ref permet d'accéder à l'objet FunctionDef associé à la référence.
        // Cette référence est résolue automatiquement par Langium.
        const fn = call.function.ref;

        // Vérification que la référence vers la fonction a bien été résolue.
        // On compare ensuite :
        // - Le nombre de paramètres déclarés dans la fonction.
        // - Le nombre d'arguments fournis lors de son appel.
        if (fn && fn.functionParameter.length !== call.args.length) {

            // Signalement d'une erreur (error) si les nombres sont différents.
            // Le message précise le nombre d'arguments attendu et celui reçu.
            // Le problème est associé aux arguments de l'appel de fonction.
            accept('error',`${fn.name} expects ${fn.functionParameter.length} argument(s), got ${call.args.length}.`,{ node: call, property: 'args' });
        }
    }
}