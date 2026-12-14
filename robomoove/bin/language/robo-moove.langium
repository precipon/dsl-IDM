grammar RoboMoove

// ================= Types (enums de l'Ecore) =================
type DataType = 'void' | 'boolean' | 'number';
type Units = 'mm' | 'cm' | 'm' | 's' | 'min';
type Direction = 'Forward' | 'Backward' | 'Left' | 'Right';
type RotationDirection = 'Clock' | 'Anticlock';
type BinaryOperator = '==' | '!=' | '<=' | '>=' | '<' | '>' | '+' | '-' | '*' | '/' | '&&' | '||';
type MonoOperator = '-' | '!';

// ================= Structure =================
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

// ================= Statements =================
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
    variable: @Variable
    expression: Expression
}
interface CallFunction {
    function: @FunctionDef
    args: Expression[]
}

// Exp
type Sensor = Timestamp | Distance;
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

// Prog et autre
entry Program returns Program:
    (function+=FunctionDef)*;

FunctionDef returns FunctionDef:
    'let' returnType=('void' | 'boolean' | 'number') name=ID
    '(' (functionParameter+=Parameter (',' functionParameter+=Parameter)*)? ')'
    '{' statements+=Statement* '}';

Parameter returns Parameter:
    type=('boolean' | 'number') name=ID;

// If et autre
Statement returns Statement:
    Return | Condition | Declaration | Loop | Movement | Rotation
    | SetSpeed | Assignment | CallFunction;

Return returns Return:
    'return' returnValue=Expression;

Condition returns Condition:
    'if' conditionExpression=Expression '{' statements+=Statement* '}';

Loop returns Loop:
    'loop' loopExpression=Expression '{' statements+=Statement* '}';

Declaration returns Declaration:
    'var' type=('boolean' | 'number') name=ID '=' expression=Expression
    ('in'? unit=('mm' | 'cm' | 'm' | 's' | 'min'))?;

Assignment returns Assignment:
    variable=[Variable:ID] '=' expression=Expression;

Movement returns Movement:
    direction=('Forward' | 'Backward' | 'Left' | 'Right') movementValue=Expression
    ('in'? unit=('mm' | 'cm' | 'm'))?;

Rotation returns Rotation:
    rotationDirection=('Clock' | 'Anticlock') rotationAngle=Expression;

SetSpeed returns SetSpeed:
    'setSpeed' '(' speed=Expression ('in'? unit=('mm' | 'cm' | 'm'))? ')';

CallFunction returns CallFunction:
    function=[FunctionDef:ID] '(' (args+=Expression (',' args+=Expression)*)? ')';

// Expr
Expression returns Expression:
    OrExpr;

OrExpr returns Expression:
    AndExpr ({BinaryExpression.binArg1=current} binop='||' binArg2=AndExpr)*;

AndExpr returns Expression:
    CompExpr ({BinaryExpression.binArg1=current} binop='&&' binArg2=CompExpr)*;

CompExpr returns Expression:
    AddExpr ({BinaryExpression.binArg1=current}
        binop=('==' | '!=' | '<=' | '>=' | '<' | '>') binArg2=AddExpr)*;

AddExpr returns Expression:
    MulExpr ({BinaryExpression.binArg1=current} binop=('+' | '-') binArg2=MulExpr)*;

MulExpr returns Expression:
    UnaryExpr ({BinaryExpression.binArg1=current} binop=('*' | '/') binArg2=UnaryExpr)*;

UnaryExpr returns Expression:
    {MonoExpression} unop=('-' | '!') monoArg=UnaryExpr
    | Primary;

Primary returns Expression:
    '(' Expression ')'
    | IntegerLiteral
    | BooleanLiteral
    | Distance
    | Timestamp
    | CallFunction
    | ReferenceVariable;

IntegerLiteral returns IntegerLiteral:
    integer=INT;

BooleanLiteral returns BooleanLiteral:
    {BooleanLiteral} (bool?='true' | 'false');

Distance returns Distance:
    {Distance} 'getDistance' '(' ')';

Timestamp returns Timestamp:
    {Timestamp} 'getTimestamp' '(' ')';

ReferenceVariable returns ReferenceVariable:
    variable=[Variable:ID];

hidden terminal WS: /\s+/;
terminal ID: /[_a-zA-Z][\w_]*/;
terminal INT returns number: /[0-9]+/;

hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;