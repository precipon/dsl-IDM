grammar RoboMoove

// ================= TYPES =================

// Type de données que peuvent retourner les fonctions
// void    : la fonction ne retourne aucune valeur
// boolean : la fonction retourne une valeur booléenne (true ou false)
// number  : la fonction retourne un nombre
type DataType = 'void' | 'boolean' | 'number';

// Unités de mesure utilisables dans le langage
// mm  : millimètre
// cm  : centimètre
// m   : mètre
// s   : seconde
// min : minute
type Units = 'mm' | 'cm' | 'm' | 's' | 'min';

// Directions possibles pour déplacer le robot
type Direction = 'Forward' | 'Backward' | 'Left' | 'Right';

// Sens de rotation du robot
// Clock     : sens horaire
// Anticlock : sens antihoraire
type RotationDirection = 'Clock' | 'Anticlock';

// Opérateurs binaires : ils utilisent deux opérandes
// Comparaison : ==, !=, <=, >=, <, >
// Arithmétique : +, -, *, /
// Logique : &&, ||
type BinaryOperator =
    '==' | '!=' | '<=' | '>=' | '<' | '>' |
    '+' | '-' | '*' | '/' | '&&' | '||';

// Opérateurs unaires : ils utilisent un seul opérande
// - : changement de signe
// ! : négation logique
type MonoOperator = '-' | '!';

interface Program {
    function: FunctionDef[]
}

interface FunctionDef {
    name: string
    returnType: DataType
    functionParameter: Parameter[]
    statements: Statement[]
}

interface Variable {
    name: string
    type: DataType
}
interface Parameter extends Variable {}
interface Declaration extends Variable {
    expression: Expression
    unit?: Units
}

////////////////
// Statements //
////////////////

// Union de toutes les instructions valides dans un bloc '{ ... }'
type Statement = Return | Condition | Declaration | Loop | Movement | Rotation
               | SetSpeed | Assignment | CallFunction;

interface Return {
    returnValue: Expression
}
interface Condition {
    conditionExpression: Expression
    statements: Statement[]
}
interface Loop {
    loopExpression: Expression
    statements: Statement[]
}
interface Movement {
    direction: Direction
    movementValue: Expression
    unit?: Units
}
interface Rotation {
    rotationDirection: RotationDirection
    rotationAngle: Expression
}
interface SetSpeed {
    speed: Expression
    unit?: Units
}
interface Assignment {
    // @ veux dire qu'on fait une référence croisée vers une variable existante
    // Référence croisée c'est quand on veut utiliser une variable déjà déclarée dans le programme
    variable: @Variable
    expression: Expression
}
interface CallFunction {
    function: @FunctionDef
    args: Expression[]
}

// Sensors
type Sensor = Timestamp | Distance;

/////////////////
// Expressions //
/////////////////

type Literal = BooleanLiteral | IntegerLiteral;
type Expression = Sensor | Literal | MonoExpression | BinaryExpression
                | ReferenceVariable | CallFunction;

interface Timestamp {}
interface Distance {}
interface BooleanLiteral {
    bool: boolean
}
interface IntegerLiteral {
    integer: number
}
interface MonoExpression {
    unop: MonoOperator
    monoArg: Expression
}
interface BinaryExpression {
    binop: BinaryOperator
    binArg1: Expression
    binArg2: Expression
}
interface ReferenceVariable {
    variable: @Variable
}

/////////////////////////////////////////
// STRUCTURE DU PROGRAMME ET FONCTIONS //
/////////////////////////////////////////

// Point d'entrée de l'AST : un programme est une liste de définitions de fonctions
entry Program returns Program:
    (function+=FunctionDef)*;

// Définition d'une fonction : mot-clé 'let', type de retour, nom, paramètres optionnels et corps
FunctionDef returns FunctionDef:
    'let' returnType=('void' | 'boolean' | 'number') name=ID
    '(' (functionParameter+=Parameter (',' functionParameter+=Parameter)*)? ')'
    '{' statements+=Statement* '}';

// Paramètre de fonction : uniquement de type 'boolean' ou 'number'
Parameter returns Parameter:
    type=('boolean' | 'number') name=ID;

///////////////////////////////
// INSTRUCTIONS (STATEMENTS) //
///////////////////////////////

// Union de toutes les instructions valides dans un bloc '{ ... }'
Statement returns Statement:
    Return | Condition | Declaration | Loop | Movement | Rotation
    | SetSpeed | Assignment | CallFunction;

// Retour de fonction avec une expression obligatoire
Return returns Return:
    'return' returnValue=Expression;

// Structure conditionnelle simple (sans 'else')
Condition returns Condition:
    'if' conditionExpression=Expression '{' statements+=Statement* '}';

// Boucle générique pilotée par une expression (condition ou compteur)
Loop returns Loop:
    'loop' loopExpression=Expression '{' statements+=Statement* '}';

// Déclaration et initialisation d'une variable, avec unité physique optionnelle
Declaration returns Declaration:
    'var' type=('boolean' | 'number') name=ID '=' expression=Expression
    ('in'? unit=('mm' | 'cm' | 'm' | 's' | 'min'))?;

// Réaffectation d'une variable existante (référence croisée vers Variable)
Assignment returns Assignment:
    variable=[Variable:ID] '=' expression=Expression;

// Instruction de déplacement linéaire avec unité de distance optionnelle
Movement returns Movement:
    direction=('Forward' | 'Backward' | 'Left' | 'Right') movementValue=Expression
    ('in'? unit=('mm' | 'cm' | 'm'))?;

// Instruction de rotation horaire ou antihoraire selon un angle
Rotation returns Rotation:
    rotationDirection=('Clock' | 'Anticlock') rotationAngle=Expression;

// Réglage de la vitesse avec unité de distance optionnelle
SetSpeed returns SetSpeed:
    'setSpeed' '(' speed=Expression ('in'? unit=('mm' | 'cm' | 'm'))? ')';

// Appel d'une fonction existante (référence croisée vers FunctionDef) avec arguments
CallFunction returns CallFunction:
    function=[FunctionDef:ID] '(' (args+=Expression (',' args+=Expression)*)? ')';

////////////////////////////////////////////////////////////
// EXPRESSIONS (DU MOINS PRIORITAIRE AU PLUS PRIORITAIRE) //
////////////////////////////////////////////////////////////

// "||" < "&&" < "==, !=, ..."< "+, -" < "*, /" < "Primary"

// Point d'entrée des expressions
Expression returns Expression:
    OrExpr;

// OU logique (||) - associatif à gauche via réécriture d'arbre ({BinaryExpression...})
OrExpr returns Expression:
    AndExpr ({BinaryExpression.binArg1=current} binop='||' binArg2=AndExpr)*;

// ET logique (&&)
AndExpr returns Expression:
    CompExpr ({BinaryExpression.binArg1=current} binop='&&' binArg2=CompExpr)*;

// Opérateurs de comparaison
CompExpr returns Expression:
    AddExpr ({BinaryExpression.binArg1=current}
        binop=('==' | '!=' | '<=' | '>=' | '<' | '>') binArg2=AddExpr)*;

// Addition et soustraction
AddExpr returns Expression:
    MulExpr ({BinaryExpression.binArg1=current} binop=('+' | '-') binArg2=MulExpr)*;

// Multiplication et division
MulExpr returns Expression:
    UnaryExpr ({BinaryExpression.binArg1=current} binop=('*' | '/') binArg2=UnaryExpr)*;

// Opérateurs unaires préfixés : négation arithmétique (-) ou logique (!)
UnaryExpr returns Expression:
    {MonoExpression} unop=('-' | '!') monoArg=UnaryExpr
    | Primary;

// Expressions atomiques (priorité maximale)
Primary returns Expression:
    '(' Expression ')'   // Regroupement par parenthèses
    | IntegerLiteral     // Nombre entier
    | BooleanLiteral     // Booléen (true / false)
    | Distance           // Capteur de distance
    | Timestamp          // Horodatage courant
    | CallFunction       // Appel de fonction retournant une valeur
    | ReferenceVariable; // Lecture d'une variable existante

// Littéral entier
IntegerLiteral returns IntegerLiteral:
    // Ici on dit qu'un integer sera un chiffre concrètement
    integer=INT;

// Littéral booléen (bool est vrai si 'true', faux si 'false')
BooleanLiteral returns BooleanLiteral:
    {BooleanLiteral} (bool?='true' | 'false');

// Appel natif pour lire la distance mesurée
Distance returns Distance:
    {Distance} 'getDistance' '(' ')';

// Appel natif pour lire le temps écoulé
Timestamp returns Timestamp:
    {Timestamp} 'getTimestamp' '(' ')';

// Référence croisée vers une variable (Declaration ou Parameter)
ReferenceVariable returns ReferenceVariable:
    // Si on faisait variable=Variable ça marcherais pas car on en fait la référence
    variable=[Variable:ID];

//////////////////////////////////
// RÈGLES LEXICALES (TERMINALS) //
//////////////////////////////////

// Espaces et sauts de ligne ignorés par le parseur
hidden terminal WS: /\s+/;

// Identifiants (variables, fonctions)
terminal ID: /[_a-zA-Z][\w_]*/;

// Nombres entiers convertis en type 'number'
terminal INT returns number: /[0-9]+/;

// Commentaires multi-lignes (/* ... */) ignorés
hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;

// Commentaires mono-lignes (// ...) ignorés
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;