# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 1.x | Yes |

## Reporting a vulnerability

Do not open a public issue with exploit details, credentials, personal data or a working proof of concept.

Use GitHub's private vulnerability reporting flow:

1. Open the repository's **Security** tab.
2. Select **Advisories**.
3. Choose **Report a vulnerability** and include reproduction steps, affected versions and impact.

If private reporting is unavailable, share only a minimal description through a private channel with the repository maintainer and wait for acknowledgement before publishing details.

## Scope

The server controls a local Windows desktop through MCP tools. Reports involving unintended command execution, policy bypasses, secret exposure, unsafe package contents, dependency vulnerabilities or worker isolation are especially important.

Because the product can inspect the screen and send mouse/keyboard input, only connect it to trusted MCP clients. Use `WINCTL_READONLY=1` when write access is not required.

## Repository hygiene

Local configuration (`winctl.config.json`), environment files (`.env`), logs (`logs/`, `*.log`) and packaged archives are ignored by Git and must never be committed. Only `.env.example` and `winctl.config.example.json` are tracked, and they contain no secrets.

PowerShell scripts (`*.ps1`) must keep their UTF8 BOM so that Windows PowerShell 5.1 reads accented text correctly. `npm test` fails if one of them loses it.

## High-impact optional features

The filesystem tools are restricted to configured roots and protect credential directories by default. The `winctl_powershell` tool can execute arbitrary PowerShell commands and is disabled by default; only enable it with `WINCTL_ENABLE_POWERSHELL=1` in a trusted, controlled client session. Reports involving bypasses of these safeguards should include the configuration and tool arguments used, without sharing secrets or personal data.

## Package contents (.mcpb and .dxt)

The self-contained package is built by `npm run package` from `src/`, production dependencies installed with `npm ci --omit=dev --ignore-scripts`, `manifest.json`, `package.json`, `package-lock.json`, `LICENSE`, `README.md` and the icon. The build fails if `scripts/check_native.mjs` finds native code or install scripts, and `npm run verify:mcpb` fails if the archive contains binaries, `node_modules/.bin`, `.env`, `winctl.config.json` or logs. Compare the SHA-256 of a downloaded file with `sha256sums.txt` from the release.
