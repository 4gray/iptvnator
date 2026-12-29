/** Station artwork uses a 100 × 100 drawing area. All inputs are local artwork constants. */
export function disk(fill: string, r = 47, cx = 50, cy = 50) {
    return `<circle fill="#${fill}" r="${r}" cx="${cx}" cy="${cy}"/>`;
}

export function shape(fill: string, d: string) {
    return `<path fill="#${fill}" fill-rule="evenodd" d="${d}"/>`;
}

export function line(color: string, width: number, d: string) {
    return `<path fill="none" stroke="#${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" d="${d}"/>`;
}

export function word(
    label: string,
    color: string,
    y: number,
    size: number,
    width: number,
    style: 'sans' | 'serif' | 'italic' = 'sans'
) {
    const font = style === 'serif' ? 'Georgia,serif' : 'Arial,sans-serif';
    const italic = style === 'italic' ? ' font-style="italic"' : '';
    return `<text fill="#${color}" font-family="${font}" font-size="${size}" font-weight="900"${italic} x="50" y="${y}" text-anchor="middle" textLength="${width}" lengthAdjust="spacingAndGlyphs">${label}</text>`;
}
