interface DisplayNames {
    of(code: string): string | undefined;
}

/** `Intl.DisplayNames`, which the compiler's library version leaves out. */
const DisplayNamesCtor = (
    Intl as unknown as {
        DisplayNames?: new (
            locales: string[],
            options: { type: 'language' }
        ) => DisplayNames;
    }
).DisplayNames;

/**
 * Names of languages in the interface language ("de" → "German"), cased as
 * that language writes them inside a sentence. A code the platform does not
 * know is shown as written, in capitals.
 */
export function languageNames(locale: string): (code: string) => string {
    let names: DisplayNames | null = null;
    try {
        names = DisplayNamesCtor
            ? new DisplayNamesCtor([locale], { type: 'language' })
            : null;
    } catch {
        names = null;
    }
    return (code) => {
        try {
            const name = names?.of(code);
            if (name && name.toLowerCase() !== code.toLowerCase()) {
                return name;
            }
        } catch {
            // Not a language tag: fall through to the code itself.
        }
        return code.toUpperCase();
    };
}
