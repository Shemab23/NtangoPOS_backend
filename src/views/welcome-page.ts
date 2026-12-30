import { welcome } from "../lib/welcome";

export function renderWelcomePage(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="theme-color" content="#24513c" />
    <title>${welcome.brand}</title>
    <style>
      :root {
        color-scheme: light;
      }

      * {
        box-sizing: border-box;
      }

      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 24px;
        background: #f6f1e7;
        color: #1e2a23;
        font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
        text-align: center;
      }

      main {
        width: min(100%, 560px);
        display: grid;
        justify-items: center;
        gap: 14px;
      }

      .brand {
        margin: 0;
        color: #24513c;
        font-size: 0.78rem;
        font-weight: 700;
        letter-spacing: 0.16em;
        text-transform: uppercase;
      }

      .rule {
        width: 56px;
        height: 4px;
        border-radius: 2px;
        background: #e3a008;
      }

      h1 {
        margin: 0;
        font-size: clamp(2.2rem, 8vw, 3.75rem);
        line-height: 1.05;
        letter-spacing: -0.03em;
      }

      p {
        margin: 0;
      }

      .message {
        max-width: 38ch;
        color: #6b6459;
        font-size: 1.05rem;
        line-height: 1.6;
      }

      .status {
        margin-top: 6px;
        color: #24513c;
        font-family: ui-monospace, Consolas, monospace;
        font-size: 0.72rem;
        letter-spacing: 0.08em;
        text-transform: uppercase;
      }
    </style>
  </head>
  <body>
    <main>
      <p class="brand">${welcome.brand}</p>
      <h1>${welcome.title}</h1>
      <div class="rule" aria-hidden="true"></div>
      <p class="message">${welcome.message}</p>
      <p class="status">${welcome.status}</p>
    </main>
  </body>
</html>`;
}
