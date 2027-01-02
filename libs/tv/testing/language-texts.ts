import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';

/** Attributes and component props whose text reaches the screen or a screen reader. */
const textProps = new Set([
    'aria-label',
    'aria-valuetext',
    'data-tip',
    'placeholder',
    'title',
    'alt',
    'label',
]);
const folders = ['libs/tv/feature/src', 'libs/tv/ui/src', 'apps/tv/src'];
const clean = (text: string) => text.replace(/\s+/g, ' ').trim();
const worthTranslating = (text: string) => /[A-Za-z]{2}/.test(text);

/** String literals an expression can evaluate to, through ?: && || and ??. */
function literals(node: ts.Node, found: string[]) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
        found.push(node.text);
    else if (ts.isConditionalExpression(node)) {
        literals(node.whenTrue, found);
        literals(node.whenFalse, found);
    } else if (ts.isBinaryExpression(node)) {
        literals(node.left, found);
        literals(node.right, found);
    } else if (ts.isParenthesizedExpression(node))
        literals(node.expression, found);
}

/** Fixed English texts the TV screens show: element text and labelled props. */
export function tvScreenTexts(): Map<string, string> {
    const texts = new Map<string, string>();
    const add = (text: string, file: string) => {
        const value = clean(text);
        if (worthTranslating(value) && !texts.has(value))
            texts.set(value, file);
    };
    for (const folder of folders)
        for (const name of readdirSync(folder)) {
            if (!name.endsWith('.tsx')) continue;
            const file = `${folder}/${name}`;
            const source = ts.createSourceFile(
                file,
                readFileSync(file, 'utf8'),
                ts.ScriptTarget.Latest,
                true,
                ts.ScriptKind.TSX
            );
            const visit = (node: ts.Node) => {
                if (ts.isJsxText(node)) add(node.text, file);
                else if (
                    ts.isJsxExpression(node) &&
                    node.expression &&
                    (ts.isJsxElement(node.parent) ||
                        ts.isJsxFragment(node.parent))
                ) {
                    const found: string[] = [];
                    literals(node.expression, found);
                    found.forEach((text) => add(text, file));
                } else if (
                    ts.isJsxAttribute(node) &&
                    textProps.has(node.name.getText()) &&
                    node.initializer
                ) {
                    const found: string[] = [];
                    literals(
                        ts.isJsxExpression(node.initializer)
                            ? (node.initializer.expression ?? node.initializer)
                            : node.initializer,
                        found
                    );
                    found.forEach((text) => add(text, file));
                }
                ts.forEachChild(node, visit);
            };
            visit(source);
        }
    return texts;
}
