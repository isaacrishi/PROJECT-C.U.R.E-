# Security & Privacy Policy — PROJECT C.U.R.E.
**I.R.A.I. Corp · Biomedical Intelligence & Computational Research Platform**

## 1. Security Architecture
- **Authentication & Sessions**: Salted `bcryptjs` password hashing and HMAC-SHA256 signed `HttpOnly` session cookies (`cure_session`) using a cryptographically random 256-bit local key stored with `0600` permissions (or injected via `SESSION_SECRET`).
- **Role-Based Access Control (RBAC) & Registration**: Enforced server-side across all project, dataset, simulation, and system routes (`administrator`, `principal_investigator`, `researcher`, `reviewer`, `read_only`). New self-registered accounts default strictly to `read_only` (ignoring any role supplied in registration payloads) and require explicit administrator approval (`PATCH /api/admin/users/:userId/role`) to receive elevated privileges. Default demo seed accounts are disabled unless `DEMO_MODE=true` is explicitly configured.
- **Active Storage & Backup Encryption**: Active storage (the live SQLite database and uploaded files on disk) relies on **OS/disk-level encryption** (e.g., macOS FileVault, Windows BitLocker, Linux LUKS) rather than application-level database encryption. Optional application-level AES-256-GCM authenticated encryption (`/server/security/crypto.ts`) applies only to exported database backup snapshots (`VACUUM INTO`) using `CURE_STORAGE_KEY` or an auto-generated `0600` local key.
- **PHI / PII Cloud Egress Redaction**: `/server/security/privacyGuard.ts` scans prompts prior to external cloud AI transmission and redacts SSNs, MRNs, dates of birth, explicit patient name fields, email addresses, phone numbers, and IPv4 addresses. Users processing sensitive internal cohorts can switch to **Local Ollama** (`ai_provider = ollama_local`) for zero cloud egress.
- **Electron Hardened Desktop Isolation**: The standalone macOS Electron shell enforces `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `127.0.0.1`-only local backend binding, and restricts external links to the system browser.

## 2. Cryptographic Provenance & Audit Logging
- Every uploaded dataset receives a SHA-256 digest stored in `dataset_versions`.
- Deterministic analytical engine executions record model version, dataset SHA-256, parameters, evidence level, and latency in `analysis_provenance`.
- Security-relevant events (authentication, settings updates, deletions, encrypted backups, claim audits) are persisted to `audit_logs`.

## 3. Secrets & Environment Hygiene
- API keys (`GEMINI_API_KEY`, `AI_CUSTOM_API_KEY`, `SESSION_SECRET`, `CURE_STORAGE_KEY`) are never hardcoded in source code or exposed to browser bundles.
- Use `.env` (excluded from version control) or macOS Keychain / CI secrets for deployment.

## 4. Regulatory Disclaimer
Security controls in PROJECT C.U.R.E. (authentication, RBAC, AES-256-GCM backups, PHI redaction, audit logs) are engineering safeguards for responsible biomedical research. They do **not** constitute HIPAA, GDPR, ISO 13485, or FDA medical device certification. Never upload un-redacted clinical patient records without institutional IRB / data-governance approval.
