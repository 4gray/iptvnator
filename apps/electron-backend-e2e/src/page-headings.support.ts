import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * Page structure checks shared by `page-headings.e2e.ts`: the axe rules for
 * the main heading, the heading outline and landmark names, plus an exact
 * count, because axe accepts a page with two main headings.
 */

const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const RULES = ['page-has-heading-one', 'heading-order', 'landmark-unique'];

export interface PageStructure {
    /** Text of every h1 assistive technology can reach. */
    mainHeadings: string[];
    /** `rule: target` per violating node. */
    violations: string[];
}

export async function readPageStructure(page: Page): Promise<PageStructure> {
    if (!(await page.evaluate(() => 'axe' in window))) {
        await page.evaluate(AXE_SOURCE);
    }
    return page.evaluate(async (rules) => {
        const axe = (window as unknown as { axe: typeof import('axe-core') })
            .axe;
        const results = await axe.run(document, {
            runOnly: { type: 'rule', values: rules },
            resultTypes: ['violations'],
        });
        return {
            mainHeadings: [...document.querySelectorAll('h1')]
                .filter(
                    (heading) =>
                        !heading.closest('[inert], [aria-hidden="true"]') &&
                        heading.checkVisibility({ visibilityProperty: true })
                )
                .map((heading) =>
                    (heading.textContent ?? '').replace(/\s+/g, ' ').trim()
                ),
            violations: results.violations.flatMap((rule) =>
                rule.nodes.map((node) => `${rule.id}: ${node.target.join(' ')}`)
            ),
        };
    }, RULES);
}

/**
 * The screen has exactly one non-empty h1 (matching `heading` when given) and
 * no violation of the structure rules. Soft, so one run lists every screen.
 */
export async function expectPageStructure(
    page: Page,
    screen: string,
    heading?: string | RegExp
): Promise<void> {
    let structure: PageStructure | undefined;
    const isClean = ({ mainHeadings, violations }: PageStructure) =>
        violations.length === 0 &&
        mainHeadings.length === 1 &&
        mainHeadings[0] !== '';
    // Lazy panels and async lists may still be arriving.
    try {
        await expect
            .poll(
                async () => {
                    structure = await readPageStructure(page);
                    return isClean(structure);
                },
                { timeout: 5_000 }
            )
            .toBe(true);
    } catch {
        // The soft expectations below report what is wrong.
    }

    const { mainHeadings = [], violations = [] } = structure ?? {};
    expect.soft(violations, `${screen}: axe violations`).toEqual([]);
    expect
        .soft(mainHeadings, `${screen}: exactly one h1`)
        .toEqual([
            heading === undefined
                ? expect.stringMatching(/\S/)
                : typeof heading === 'string'
                  ? heading
                  : expect.stringMatching(heading),
        ]);
}
