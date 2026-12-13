/**
 * What every default screen is drawn with: plain, and changed by the page through CSS variables set on the element or anywhere above it —
 * `--lk-font`, `--lk-text`, `--lk-muted`, `--lk-surface`, `--lk-border`, `--lk-accent`, `--lk-accent-text`, `--lk-danger`, `--lk-radius`,
 * `--lk-gap` — and, past them, through the parts each screen names (`::part(button)`, `::part(seat)`, …).
 */
export const SCREEN_STYLES = `
:host {
    display: block;
    font: var(--lk-font, 1rem/1.4 system-ui, sans-serif);
    color: var(--lk-text, #1d1d1f);
}
:host([hidden]) { display: none; }
.lk { display: flex; flex-direction: column; gap: var(--lk-gap, 0.75rem); }
.lk__row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--lk-gap, 0.75rem); }
.lk__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: calc(var(--lk-gap, 0.75rem) / 2); }
.lk__card {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--lk-gap, 0.75rem);
    padding: var(--lk-gap, 0.75rem);
    background: var(--lk-surface, #f5f5f7);
    border: 1px solid var(--lk-border, #d2d2d7);
    border-radius: var(--lk-radius, 0.5rem);
}
.lk__note { margin: 0; color: var(--lk-muted, #6e6e73); }
.lk__problem { margin: 0; color: var(--lk-danger, #c9302c); }
.lk__mark { font-size: 0.85em; color: var(--lk-muted, #6e6e73); }
.lk__mark--ready { color: var(--lk-accent, #0071e3); }
.lk__code { font: 600 1.6em/1.2 ui-monospace, monospace; letter-spacing: 0.08em; }
button, input {
    font: inherit;
    border-radius: var(--lk-radius, 0.5rem);
    padding: 0.45em 0.9em;
}
button {
    cursor: pointer;
    color: var(--lk-accent-text, #fff);
    background: var(--lk-accent, #0071e3);
    border: 1px solid var(--lk-accent, #0071e3);
}
button.lk__quiet {
    color: var(--lk-accent, #0071e3);
    background: transparent;
}
button:disabled { cursor: default; opacity: 0.5; }
input {
    color: inherit;
    background: var(--lk-surface, #fff);
    border: 1px solid var(--lk-border, #d2d2d7);
}
`;
