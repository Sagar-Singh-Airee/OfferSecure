# Requirements traceability

| Requirement / feature | Module | Endpoint | Test | Demo step |
| --- | --- | --- | --- | --- |
| R1 / trusted ingestion | `adapters/document_guard.py`, `services/documents.py` | `POST /offers` | `test_document_guard.py` | Upload an offer |
| R1 / duplicate detection | `domain/fingerprint.py`, `services/documents.py`, `services/verification.py` | `POST /offers/{id}/verify` | `test_fingerprint.py`, `test_risk_scoring.py`, `test_services.py` | Review risk explanation |
| R1 / issuer signature | `services/issuer.py` | `POST /issuer/offers`, `GET /verify/{id}` | `test_issuer.py`, `test_api_issuer_workflow.py` | Issue and re-scan offer |
| R2 / consent sharing | `services/consent.py`, `domain/state_machines.py` | `POST /shares`, `GET/DELETE /shares/{id}` | `test_state_machines.py` | Share and revoke |
| R3 / evidence reports | `services/fraud.py` | `POST /reports`, `GET /moderation/reports/{id}` | `test_services.py`, `test_fraud_lifecycle.py`, `test_api_blacklist_lifecycle.py` | File encrypted, evidence-hashed report and restricted moderator review |
| R3 / restricted blacklist | `services/fraud.py`, `domain/state_machines.py` | `GET /blacklist`, `/moderation/reports/*` | `test_state_machines.py`, `test_fraud_lifecycle.py`, `test_api_blacklist_lifecycle.py` | Moderator lifecycle |
| Audit | `services/audit.py` | `GET /audit/verify` | `test_audit.py` | Verify then tamper a test row |
| Auth / RBAC | `services/auth.py` | `/auth/*` | `test_api_security.py` | Candidate-only offer access |
| Abuse controls / production guardrails | `core/rate_limit.py`, `core/config.py` | auth, offer, share, report, moderation and verify routes | `test_rate_limit.py`, `test_production_config.py` | Retry safely after a rate-limit response |
| Responsive candidate journey | `frontend/src/main.tsx` | `/auth/*`, `/offers`, `/shares`, `/reports` | frontend build/lint | Desktop or mobile candidate workspace |
| AI assistive explanation | `adapters/ai.py` | `POST /offers/{id}/ai-explanation` | `test_ai_adapter.py` | Review an explanation of redacted signals |
| Cloud production boundary | `adapters/gcp.py`, `docs/GOOGLE_CLOUD.md` | configuration only | `test_gcp_config.py` | Deploy Cloud Run with KMS/GCS/Vertex settings |
| Firebase email/password sign-in | `adapters/firebase.py`, `services/auth.py`, `frontend/src/firebase.ts` | `POST /auth/firebase/exchange` | `test_firebase_config.py`, `test_firebase_sessions.py` | Sign in after Firebase configuration |

Every listed requirement has a mapped automated test. Remaining system-level acceptance gaps are recorded in the security, accessibility, and deployment notes rather than presented as complete.
