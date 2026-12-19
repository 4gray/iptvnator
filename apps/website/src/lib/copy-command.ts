const RESET_MS = 1600;

/**
 * Wires every button that carries a `data-command`. Both outcomes are said on
 * the button itself: clipboard access can be denied, and a silent button looks
 * like a successful one.
 */
export function bindCopyButtons(selector: string): void {
  document.querySelectorAll<HTMLButtonElement>(selector).forEach((button) => {
    if (button.dataset.bound) return;
    button.dataset.bound = 'true';
    const label = button.textContent?.trim() ?? 'Copy';
    const name = button.getAttribute('aria-label');
    button.addEventListener('click', async () => {
      let result = 'Copied';
      try {
        await navigator.clipboard.writeText(button.dataset.command ?? '');
      } catch {
        result = 'Select the text to copy';
      }
      button.textContent = result;
      button.setAttribute('aria-label', result);
      window.setTimeout(() => {
        button.textContent = label;
        if (name) button.setAttribute('aria-label', name);
        else button.removeAttribute('aria-label');
      }, RESET_MS);
    });
  });
}
